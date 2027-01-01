#!/usr/bin/env node
/**
 * Checks qa-config against schemas/qa-config.schema.json and then the rules that span several
 * fields, which a JSON Schema cannot state. Every problem is listed at once, so a typo is reported
 * here instead of surfacing later as an unrelated runtime error. A valid file can still get a
 * warning, which does not change the exit code. Without a file it also checks the
 * `evidence_patterns` of every pack's app.json (scripts/lib/evidence-pattern-check.mjs).
 *
 *   node scripts/config-check.mjs            qa-config.json when present, else the example
 *   node scripts/config-check.mjs <file>...  the files given
 *   node scripts/config-check.mjs --all      the example, plus qa-config.json when present (gates)
 *
 * Exit codes: 0 every file is valid; 1 a file has problems or cannot be read.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { REPO_ROOT } from './lib/cli.mjs';
import { ciProblems } from './lib/ci-plan.mjs';
import { composeServices } from './lib/compose.mjs';
import { defaultProjects, deviceProjects } from './lib/devices.mjs';
import { manifestPatternErrors } from './lib/evidence-pattern-check.mjs';
import { localeProblems } from './lib/locales.mjs';
import { gateChecks } from './lib/qa-config.mjs';
import { projectGaps } from './lib/run-matrix.mjs';
import { packWriteErrors, packWrites } from './lib/pack-writes.mjs';
import { isProduction, productionWriteProblem } from './lib/production.mjs';
import { scopeShapeProblems } from './lib/security-scope.mjs';
import { writeMode } from './lib/write-policy.mjs';

export const SCHEMA_PATH = join(REPO_ROOT, 'schemas', 'qa-config.schema.json');

let devices;
/** The device catalog, read once and only when a pairwise environment needs it. */
const catalog = () => (devices ??= deviceProjects(REPO_ROOT));

const ajv = new Ajv2020({ allErrors: true, strict: true, useDefaults: false });
addFormats(ajv);
const validate = ajv.compile(JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')));

/** A REVIEW band must sit on the safe side of FAIL, or it could never be reached. */
function qualityGateErrors(gate) {
  const errors = [];
  for (const name of ['pass_rate', 'mutation']) {
    const band = gate[name];
    if (band?.review_below_pct !== undefined && band.review_below_pct < band.fail_below_pct) {
      errors.push(
        `quality_gate.${name}.review_below_pct (${band.review_below_pct}) is below fail_below_pct (${band.fail_below_pct}), so REVIEW can never happen`,
      );
    }
  }
  for (const [impact, review] of Object.entries(gate.accessibility?.review_above ?? {})) {
    const fail = gate.accessibility.fail_above?.[impact];
    if (fail !== undefined && review > fail) {
      errors.push(
        `quality_gate.accessibility.review_above.${impact} (${review}) is above fail_above.${impact} (${fail})`,
      );
    }
  }
  const visual = gate.visual;
  if (visual?.review_above !== undefined && visual.review_above > visual.fail_above) {
    errors.push(
      `quality_gate.visual.review_above (${visual.review_above}) is above fail_above (${visual.fail_above})`,
    );
  }
  return errors;
}

function packErrors(at, pack) {
  const errors = [];
  const writes = writeMode(pack.allow_writes);
  // A destructive case changes what a declared list cannot name, and its recovery restarts the
  // application under whoever else uses it.
  if (pack.recovery && writes !== 'all') {
    errors.push(
      `${at}.recovery is set but allow_writes is ${JSON.stringify(pack.allow_writes ?? false)}: destructive cases run only where it is true`,
    );
  }
  const actors = Object.entries(pack.actors ?? {});
  for (const [name, actor] of actors) {
    if (actor?.account === 'provisioned' && writes === 'none') {
      errors.push(
        `${at}.actors.${name} creates its account, which needs allow_writes (use an existing account here)`,
      );
    }
  }
  if (pack.default_actor && !actors.some(([name]) => name === pack.default_actor)) {
    errors.push(
      `${at}.default_actor "${pack.default_actor}" is not one of its actors: ${actors.map(([name]) => name).join(', ')}`,
    );
  }
  return errors;
}

/** Writes in production need an exception, and an exception anywhere else protects nothing. */
function productionErrors(at, production, pack, today) {
  const exception = pack.production_exception;
  if (exception && !production)
    return [
      `${at}.production_exception is set but the environment is not production: mark it \`production: true\` or remove the exception`,
    ];
  const problem = productionWriteProblem(
    { production, writes: writeMode(pack.allow_writes), exception },
    today,
  );
  return problem ? [`${at}: ${problem}`] : [];
}

/** A scope the active security checks would refuse whatever the day (ADR 0022). */
function scopeErrors(at, production, pack) {
  if (!pack.security_scope) return [];
  if (production)
    return [
      `${at}.security_scope is set but the environment is production, where active security checks never run: remove it`,
    ];
  return scopeShapeProblems(pack.security_scope).map((problem) => `${at}: ${problem}`);
}

/** The rules that span fields, as messages; `root` holds the packs in `apps/`. */
export function semanticErrors(config, root = REPO_ROOT) {
  const errors = [];
  const app = config.app ?? {};
  const environments = app.environments ?? {};
  const services = composeServices(root);
  if (app.environments && !(app.default_environment in environments)) {
    errors.push(
      `app.default_environment "${app.default_environment}" is not one of: ${Object.keys(environments).join(', ')}`,
    );
  }
  for (const [name, environment] of Object.entries(environments)) {
    for (const [pack, entry] of Object.entries(environment?.packs ?? {})) {
      const at = `app.environments.${name}.packs.${pack}`;
      errors.push(...packErrors(at, entry ?? {}));
      errors.push(...ciProblems(at, pack, entry ?? {}, { services }));
      errors.push(...packWriteErrors(at, pack, entry ?? {}, packWrites(root, pack)));
      errors.push(...productionErrors(at, isProduction(name, environment), entry ?? {}));
      errors.push(...scopeErrors(at, isProduction(name, environment), entry ?? {}));
    }
    // A pairwise environment stands for the whole catalog: its projects realize every browser ×
    // form factor pair, and `npm run pairwise` spreads the roles over them.
    if (environment?.pairwise) {
      const projects = environment.projects ?? defaultProjects(REPO_ROOT);
      for (const gap of projectGaps(projects, catalog()))
        errors.push(`app.environments.${name} is pairwise, but no project covers ${gap}`);
    }
    // Locale projects run on the environment's devices, with a canonical locale and a real zone.
    const devices = environment?.projects ?? defaultProjects(REPO_ROOT);
    for (const problem of localeProblems(environment?.locales, devices))
      errors.push(`app.environments.${name}.${problem}`);
  }
  const pattern = config.tracker?.key_pattern;
  if (typeof pattern === 'string') {
    try {
      new RegExp(pattern);
    } catch (error) {
      errors.push(`tracker.key_pattern is not a valid regex: ${error.message}`);
    }
  }
  if (config.policies?.commit?.require_tracker_key && !pattern) {
    errors.push('policies.commit.require_tracker_key is true but tracker.key_pattern is not set');
  }
  if (config.quality_gate) errors.push(...qualityGateErrors(config.quality_gate));
  // A pack in several environments reports the problems of its app.json once.
  return [...new Set(errors)];
}

/** Schema problems followed by cross-field problems of a parsed configuration. */
export function configErrors(config, root = REPO_ROOT) {
  const schemaErrors = validate(config)
    ? []
    : validate.errors.map((error) => {
        const extra = error.params?.additionalProperty;
        return `${error.instancePath || '(root)'} ${error.message}${extra ? `: "${extra}"` : ''}`;
      });
  // Cross-field rules assume the shapes the schema checks; they run only on a valid shape.
  return schemaErrors.length > 0 ? schemaErrors : semanticErrors(config, root);
}

/** What a valid configuration leaves out that a command will miss later, as messages. */
export function configWarnings(config, today = new Date().toISOString().slice(0, 10)) {
  const warnings = [];
  for (const [name, environment] of Object.entries(config.app?.environments ?? {}))
    for (const [pack, entry] of Object.entries(environment?.packs ?? {})) {
      const expires = entry?.security_scope?.expires;
      if (expires && expires < today)
        warnings.push(
          `app.environments.${name}.packs.${pack}.security_scope expired on ${expires}, so its active security checks are refused`,
        );
    }
  if (gateChecks(config).length === 0)
    warnings.push('quality_gate has no thresholds, so npm run quality:gate refuses to judge a run');
  return warnings;
}

function checkFile(file) {
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return { errors: [`cannot be read: ${error.message}`], warnings: [] };
  }
  return { errors: configErrors(config), warnings: configWarnings(config) };
}

/** The files a run checks, from its arguments. */
export function filesToCheck(args, root = REPO_ROOT) {
  const local = existsSync(join(root, 'qa-config.json'));
  if (args[0] === '--all') return ['qa-config.example.json', ...(local ? ['qa-config.json'] : [])];
  if (args.length > 0) return args;
  return [local ? 'qa-config.json' : 'qa-config.example.json'];
}

function main() {
  let failed = false;
  // The packs' evidence patterns are checked with any run on the repository's own configuration.
  const given = process.argv.slice(2).filter((arg) => arg !== '--all');
  const patterns = given.length > 0 ? [] : manifestPatternErrors(REPO_ROOT);
  if (patterns.length > 0) {
    failed = true;
    console.error(`config-check: ${patterns.length} problem(s) in the packs' evidence patterns:`);
    for (const error of patterns) console.error(`  - ${error}`);
  }
  for (const file of filesToCheck(process.argv.slice(2))) {
    const { errors, warnings } = checkFile(file);
    for (const warning of warnings) console.warn(`config-check: warning: ${file}: ${warning}.`);
    if (errors.length === 0) {
      console.log(`config-check: ${file} is valid.`);
      continue;
    }
    failed = true;
    console.error(`config-check: ${file} has ${errors.length} problem(s):`);
    for (const error of errors) console.error(`  - ${error}`);
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
