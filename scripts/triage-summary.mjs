#!/usr/bin/env node
/**
 * `npm run triage:summary`: an optional, advisory model summary of a triage (CORE-21, ADR 0016).
 * It reads the triage.json `npm run triage` wrote and changes nothing in it: the categories of the
 * rules stay the answer, and no result, gate or definition reads the summary. Off by default; the
 * variables that turn it on are in scripts/lib/summary-provider.mjs.
 *
 *   node scripts/triage-summary.mjs [--triage <triage.json>] [--dry-run]
 *
 * Beside the triage it writes:
 *   triage-summary-requests.json   the requests, each as it left the machine and what became of it;
 *                                  with --dry-run, the ones that would leave, none sent
 *   triage-summary.json, .md       the summary, only when the model answered
 * The files of an earlier summary are removed first, so none is taken for this run's.
 *
 * Exit codes: 0 summarized, off, refused, unreachable or a dry run: the triage stands either way;
 * 1 no triage; 2 usage error, or a triage that cannot be read.
 */

import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.mjs';
import { loadLocalEnv } from './lib/env.mjs';
import { readConfig } from './lib/qa-config.mjs';
import { summaryProvider } from './lib/summary-provider.mjs';

export const TOOL = 'triage-summary';
export const FILES = {
  requests: 'triage-summary-requests.json',
  json: 'triage-summary.json',
  markdown: 'triage-summary.md',
};

/** The names in every `*_env` setting of a configuration: the variables that carry an account or a key. */
function secretVariables(node) {
  if (node === null || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) =>
    key.endsWith('_env') && typeof value === 'string' ? [value] : secretVariables(value),
  );
}

/** What redaction knows here: the packs' key names, and the values the configuration's variables hold. */
export function redactionPolicy(root = REPO_ROOT, env = process.env) {
  const apps = join(root, 'apps');
  const manifests = (existsSync(apps) ? readdirSync(apps) : [])
    .map((pack) => join(apps, pack, 'app.json'))
    .filter((file) => existsSync(file))
    .map((file) => JSON.parse(readFileSync(file, 'utf8')));
  return {
    secretKeys: manifests.flatMap((manifest) => manifest.secret_keys ?? []),
    identityFields: manifests.flatMap((manifest) => manifest.identity_fields ?? []),
    patterns: manifests.flatMap((manifest) => manifest.evidence_patterns ?? []),
    knownSecrets: secretVariables(readConfig(root).config)
      .map((name) => env[name]?.trim())
      .filter(Boolean),
  };
}

/** The model's words as one line of plain Markdown text: no markup, link or image of its own. */
const plain = (text) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<>|#!~]/g, '\\$&');

const nameOf = (entry) => `${entry.case ?? entry.title} (${entry.project})`;

/** The summary as data: the model's groups and readings joined with the entries they are about. */
export function joinSummary(entries, { answers, left }, { provider, model }) {
  const at = (ref) => entries[ref - 1];
  const readings = new Map(
    answers.flatMap((answer) => answer.readings.map((r) => [r.ref, r.category])),
  );
  return {
    advisory: true,
    provider,
    model,
    overview: answers.map((answer) => answer.overview),
    groups: answers.flatMap((answer) =>
      answer.groups.map((group) => ({ ...group, cases: group.refs.map((ref) => nameOf(at(ref))) })),
    ),
    readings: entries.map((entry, index) => ({
      case: nameOf(entry),
      rules: entry.category,
      model: readings.get(index + 1) ?? null,
    })),
    not_sent: left.map((ref) => nameOf(at(ref))),
  };
}

export function summaryMarkdown(summary, reason = null) {
  const lines = [
    '# Triage summary (advisory)',
    '',
    `Written by ${summary.model} from the facts in triage-summary-requests.json. The categories in`,
    'triage.md are the answer; this decides no result, gate or definition.',
  ];
  if (reason) lines.push('', `Incomplete: ${plain(reason)}.`);
  for (const overview of summary.overview) lines.push('', plain(overview));
  if (summary.groups.length) {
    lines.push('', '## Probable causes', '', '| Cases | Probable cause | Check next |');
    lines.push('|---|---|---|');
    for (const group of summary.groups) {
      const cases = group.cases.map(plain).join(', ');
      lines.push(`| ${cases} | ${plain(group.cause)} | ${plain(group.next_step)} |`);
    }
  }
  const differ = summary.readings.filter((r) => r.model && r.model !== r.rules);
  if (differ.length) {
    lines.push(
      '',
      '## Read otherwise than the rules',
      '',
      '| Case | Rules | Model |',
      '|---|---|---|',
    );
    for (const r of differ) lines.push(`| ${plain(r.case)} | ${r.rules} | ${r.model} |`);
  }
  if (summary.not_sent.length) {
    lines.push('', `Not sent, over the budget: ${summary.not_sent.map(plain).join(', ')}.`);
  }
  return `${lines.join('\n')}\n`;
}

/** Summarize the triage at `file`: `{ code, line }`. `client` is injected by the tests. */
export async function runSummary({
  file,
  env = process.env,
  root = REPO_ROOT,
  dryRun = false,
  client,
}) {
  const out = dirname(file);
  if (!existsSync(file))
    return { code: 1, line: `no triage at ${file}; run npm run triage first.` };
  let entries;
  try {
    ({ entries } = JSON.parse(readFileSync(file, 'utf8')));
    if (!Array.isArray(entries)) throw new Error('it holds no entries');
  } catch (error) {
    return { code: 2, line: `cannot read the triage (${error.message}).` };
  }
  for (const name of Object.values(FILES)) rmSync(join(out, name), { force: true });
  if (entries.length === 0) return { code: 0, line: 'nothing to summarize: the triage is empty.' };

  const write = (name, value) =>
    writeFileSync(join(out, name), `${JSON.stringify(value, null, 2)}\n`);
  const provider = summaryProvider({
    env,
    root,
    dryRun,
    client,
    policy: redactionPolicy(root, env),
  });
  const result = await provider.summarize(entries, {
    record: (requests) => write(FILES.requests, requests),
  });
  const stands = 'triage.md is the answer';
  if (result.status === 'off') return { code: 0, line: `off: ${result.reason}; ${stands}.` };
  if (result.status === 'refused') {
    return { code: 0, line: `nothing sent: ${result.reason}; ${stands}.` };
  }
  if (result.status === 'dry-run') {
    return {
      code: 0,
      line: `dry run: ${result.requests.length} request(s) for ${provider.model} written to ${FILES.requests}, none sent.`,
    };
  }
  if (result.answers.length === 0) {
    return {
      code: 0,
      line: `no summary: ${result.reason ?? 'no case fits the budget'}; ${stands}.`,
    };
  }
  const summary = joinSummary(entries, result, { provider: provider.name, model: provider.model });
  write(FILES.json, summary);
  writeFileSync(join(out, FILES.markdown), summaryMarkdown(summary, result.reason));
  const incomplete = result.reason ? `, incomplete (${result.reason})` : '';
  return {
    code: 0,
    line: `${entries.length - result.left.length} of ${entries.length} case(s) sent to ${provider.model}${incomplete}; ${FILES.markdown} written, advisory only.`,
  };
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: { triage: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } },
    }));
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exitCode = 2;
    return;
  }
  loadLocalEnv();
  const { code, line } = await runSummary({
    file: resolve(values.triage ?? join(REPO_ROOT, 'reports', 'triage.json')),
    dryRun: values['dry-run'],
  });
  (code === 0 ? console.log : console.error)(`${TOOL}: ${line}`);
  process.exitCode = code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(`${TOOL}: ${error.message}`);
    process.exitCode = 2;
  });
}
