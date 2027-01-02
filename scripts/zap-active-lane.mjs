#!/usr/bin/env node
/**
 * The active ZAP lane: attacks (injection, traversal, server-side requests) on a disposable copy of
 * one pack's application (ADR 0011).
 *
 *   npm run lanes:zap-active -- --pack <pack> [--minutes <n>]   attack for at most <n> minutes (10)
 *   npm run lanes:zap-active -- --self-check                    attack an application with defects
 *
 * It runs on demand and in the weekly work of a pipeline (`ci.weekly` of the pack), never on a
 * change. The target, its refusals, the known alerts and the removal are those of `lanes:zap`
 * (scripts/zap-lane.mjs): only the pack's `<pack>-scan` service, in a compose project of its own. No
 * option and no `security_scope` opens another target (ADR 0022). The project's network is sealed
 * (docker/zap-active/sealed.yml), so nothing an attack makes the application send leaves it.
 *
 * What is attacked: each parameter of the pages ZAP's spider finds, forms included, and of the
 * requests the pack lists in `apps/<pack>/zap-requests.json`, which a page written in JavaScript
 * needs: `{ "method", "path", "body", "status" }`, a GET without `method`, `body` an object (sent as
 * JSON) or a form's text, and the `status` the request answers before any attack. The scan signs in
 * as nobody.
 *
 * Findings are per rule, method, path and parameter. An entry of `zap-known.json` for a rule that
 * attacks names that place in `at` ("GET /search q"), so it never excuses another one. A request the
 * application was tricked into making is seen by the witness (docker/zap-active/witness.py), whose
 * address one of the attacks carries.
 *
 * The lane says how many requests each rule sent, which sent none, and what a limit cut short. Files
 * in reports/zap/: `<pack>-active.json` and `.html` (ZAP's reports) and `<pack>-active-comparison.json`.
 *
 * Exit codes: 0 no new finding; 1 a new finding, a listed request that answers another status, a scan
 * that attacked nothing, was turned away by a rate limit or did not finish, or a copy that was not removed; 2 refused.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './lib/cli.mjs';
import { composeProject, composeServices } from './lib/compose.mjs';
import { loadLocalEnv } from './lib/env.mjs';
import { activeEnvironment } from './lib/qa-config.mjs';
import { ATTACKS, isActiveRule, SCRIPT_RULE, SERVER_SIDE_REQUEST } from './lib/zap-rules.mjs';
import {
  CONTAINER_DIR,
  compareAlerts,
  machineIo,
  planScan,
  runScan,
  summaryLines,
} from './zap-lane.mjs';

export const USAGE =
  'usage: npm run lanes:zap-active -- --pack <pack> [--minutes <n>] | --self-check';
const LABEL = 'zap-active-lane';
const MINUTES = { default: 10, most: 60 };
/** What a scan takes besides its attacks: ZAP's start, the spider, the reports. */
const AROUND_MINUTES = 10;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/** The application of `--self-check` and what the scan has to find in it, and nothing else. */
export const SEEDED_SERVICE = 'zap-seeded';
export const SEEDED = [
  '40018 GET /seeded/search name',
  `${SERVER_SIDE_REQUEST} GET /seeded/preview address`,
  '6 GET /seeded/page file',
];

/** The lane's arguments: `{ pack, minutes }`, `{ selfCheck, minutes }`, or `{ refusal }`. */
export function parseArgs(args) {
  const rest = args[0] === '--' ? args.slice(1) : args;
  let pack = null;
  let minutes = MINUTES.default;
  let selfCheck = false;
  for (let i = 0; i < rest.length; i += 1) {
    const [option, inline] = rest[i].split('=', 2);
    const value = () => inline ?? rest[++i] ?? '';
    if (option === '--pack') pack = value();
    else if (rest[i] === '--self-check') selfCheck = true;
    else if (option === '--minutes') {
      const raw = value();
      minutes = Number(raw);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > MINUTES.most)
        return {
          refusal: `--minutes must be a whole number from 1 to ${MINUTES.most}, got "${raw}".`,
        };
    } else return { refusal: `the active ZAP lane does not take "${rest[i]}".` };
  }
  if (selfCheck && pack) return { refusal: '--self-check scans its own application, not a pack.' };
  if (selfCheck) return { selfCheck, minutes };
  if (!pack) return { refusal: 'name the pack to scan with --pack <pack>.' };
  return { pack, minutes };
}

/** The requests a pack lists, checked one by one. A missing file is an empty list. */
export function loadRequests(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const requests = JSON.parse(text);
  if (!Array.isArray(requests)) throw new Error(`${file}: expected a list of requests.`);
  const problems = requests.flatMap((request, index) => {
    const { method = 'GET', path, body, status } = request ?? {};
    // "//host" and "/\host" are addresses of another host.
    const local = typeof path === 'string' && /^\/(?![/\\])\S*$/.test(path);
    const sendable = typeof body === 'string' || (body !== null && typeof body === 'object');
    return [
      ...(METHODS.includes(method) ? [] : [`request ${index} has an unknown method`]),
      ...(local ? [] : [`request ${index} path is not one of the application's own`]),
      ...(body === undefined || sendable ? [] : [`request ${index} body is not an object or text`]),
      ...(Number.isInteger(status) ? [] : [`request ${index} has no status`]),
    ];
  });
  if (problems.length > 0) throw new Error(`${file}: ${problems.join('; ')}.`);
  return requests;
}

/** The plan of a scan, or `{ refusal }`. */
export function planActiveScan(args, { environment, services, project = 'web-qa', env, root }) {
  const parsed = parseArgs(args);
  if (parsed.refusal) return parsed;
  const common = {
    minutes: parsed.minutes,
    helpers: ['zap-witness'],
    overrides: ['docker/zap-active/sealed.yml'],
  };
  if (parsed.selfCheck)
    return {
      ...common,
      pack: 'self-check',
      selfCheck: true,
      project: `${project}-zap-active-self-check`,
      service: SEEDED_SERVICE,
      target: `http://${SEEDED_SERVICE}:8000`,
      planFile: activeFiles('self-check').plan,
      requests: [],
    };
  const plan = planScan(['--pack', parsed.pack], { environment, services, project, env });
  if (plan.refusal) return plan;
  let requests;
  try {
    requests = loadRequests(join(root ?? REPO_ROOT, 'apps', plan.pack, 'zap-requests.json'));
  } catch (error) {
    return { refusal: error.message };
  }
  return {
    ...plan,
    ...common,
    project: `${project}-zap-active-${plan.pack}`,
    planFile: activeFiles(plan.pack).plan,
    requests,
  };
}

/** The files of a scan in reports/zap. The containers write the two logs under fixed names. */
export function activeFiles(pack) {
  return {
    plan: `${pack}-active-plan.yaml`,
    json: `${pack}-active.json`,
    html: `${pack}-active.html`,
    requests: 'active-requests.log',
    witness: 'active-witness.log',
    comparison: `${pack}-active-comparison.json`,
  };
}

/** The most minutes one rule may take, so a slow one leaves time for the others. */
export const ruleMinutes = (minutes) => Math.max(1, Math.ceil(minutes / 4));

/** ZAP's Automation Framework plan of the attack. */
export function activePlan(plan) {
  const files = activeFiles(plan.pack);
  const script = (type, name, file) =>
    ['add', 'enable'].map((action) => ({
      type: 'script',
      parameters: {
        action,
        type,
        name,
        ...(action === 'add' ? { engine: 'ECMAScript : Graal.js', file: `/lane/${file}` } : {}),
      },
    }));
  const report = (template, reportFile) => ({
    type: 'report',
    parameters: {
      template,
      reportDir: `${CONTAINER_DIR}/`,
      reportFile,
      reportTitle: `ZAP active scan of ${plan.pack}`,
    },
  });
  const requests = plan.requests.map(({ method = 'GET', path, body, status }) => ({
    url: `${plan.target}${path}`,
    method,
    responseCode: status,
    ...(body === undefined
      ? {}
      : {
          headers: [
            typeof body === 'string'
              ? 'Content-Type: application/x-www-form-urlencoded'
              : 'Content-Type: application/json',
          ],
          data: typeof body === 'string' ? body : JSON.stringify(body),
        }),
  }));
  return {
    env: {
      contexts: [{ name: plan.pack, urls: [`${plan.target}/`] }],
      parameters: { failOnError: true, failOnWarning: false, progressToStdout: true },
    },
    jobs: [
      ...script('httpsender', 'record', 'record.js'),
      ...script('active', 'server-side-request', 'server-side-request.js'),
      ...(requests.length ? [{ type: 'requestor', requests }] : []),
      {
        type: 'spider',
        parameters: { context: plan.pack, url: `${plan.target}/`, maxDuration: 1 },
      },
      {
        type: 'activeScan',
        parameters: {
          context: plan.pack,
          maxScanDurationInMins: plan.minutes,
          maxRuleDurationInMins: ruleMinutes(plan.minutes),
          injectPluginIdInHeader: true,
        },
        policyDefinition: {
          defaultThreshold: 'off',
          rules: [...Object.keys(ATTACKS), SCRIPT_RULE].map((id) => ({
            id: Number(id),
            threshold: 'medium',
          })),
        },
      },
      report('traditional-json', files.json),
      report('traditional-html', files.html),
    ],
  };
}

/** What the record of a scan says: the requests per rule, the origins, and what a limit stopped. */
export function readRecord(text, minutes) {
  const rules = new Map();
  const origins = new Set();
  let limited = 0;
  let first = Infinity;
  let last = -Infinity;
  for (const line of text.split('\n').filter(Boolean)) {
    const [time, rule, what, origin] = line.split(' ');
    if (what === '429') {
      limited += 1;
      continue;
    }
    origins.add(origin);
    if (rule === '-') continue;
    const at = Number(time);
    const seen = rules.get(rule) ?? { count: 0, first: at, last: at };
    rules.set(rule, { count: seen.count + 1, first: seen.first, last: Math.max(seen.last, at) });
    first = Math.min(first, at);
    last = Math.max(last, at);
  }
  // A limit is checked between requests, so the last one leaves just before it.
  const reached = (from, to, limit) => to - from >= limit * 60_000 - 5_000;
  return {
    attacks: Object.fromEntries([...rules].map(([rule, { count }]) => [rule, count])),
    origins: [...origins].sort(),
    cut: [...rules]
      .filter(([, seen]) => reached(seen.first, seen.last, ruleMinutes(minutes)))
      .map(([rule]) => rule),
    stopped: reached(first, last, minutes),
    limited,
  };
}

/** The findings of ZAP's report and of the witness, one per rule and place. */
export function findingsOf(report, witness = '') {
  const found = new Map();
  const add = (plugin, name, risk, at, uri) => {
    const key = `${plugin} ${at}`;
    const one = found.get(key) ?? { plugin, name, risk, at, count: 0, uris: [] };
    one.count += 1;
    if (uri && !one.uris.includes(uri)) one.uris.push(uri);
    found.set(key, one);
  };
  for (const site of report?.site ?? [])
    for (const alert of site.alerts ?? []) {
      // The passive rules also read what the attack fetched; lanes:zap judges those.
      if (!isActiveRule(alert.pluginid)) continue;
      for (const { uri, method, param } of alert.instances ?? [])
        add(
          String(alert.pluginid),
          alert.name ?? alert.alert ?? '',
          Number(alert.riskcode ?? 0),
          `${method} ${new URL(uri).pathname} ${param}`.trim(),
          uri,
        );
    }
  for (const line of witness.split('\n').filter(Boolean)) {
    const [method, path, param] = line.slice(1).split('/').map(decodeURIComponent);
    add(SERVER_SIDE_REQUEST, 'Server Side Request Forgery', 3, `${method} ${path} ${param}`, path);
  }
  return [...found.values()];
}

/** The lines on what the scan sent, before its findings. */
export function sentLines(record) {
  const name = (rule) => (rule === SCRIPT_RULE ? 'Server Side Request (witness)' : ATTACKS[rule]);
  const rules = [...Object.keys(ATTACKS), SCRIPT_RULE];
  const silent = rules.filter((rule) => !record.attacks[rule]);
  return [
    'attacks sent:',
    ...rules
      .filter((rule) => record.attacks[rule])
      .map(
        (rule) =>
          `  ${rule} ${name(rule)} x${record.attacks[rule]}` +
          (record.cut.includes(rule) ? ' (stopped at the limit of one rule)' : ''),
      ),
    'sent nothing (nothing they attack was found, or the time ran out):',
    ...(silent.length ? silent.map((rule) => `  ${rule} ${name(rule)}`) : ['  none']),
    ...(record.stopped
      ? ['the scan stopped at its time limit: give it more with --minutes to attack the rest.']
      : []),
  ];
}

/** Judge a finished scan. Returns the exit code. */
function judge(plan, io, dir, entries, knownFile) {
  const files = activeFiles(plan.pack);
  const report = io.readJson(join(dir, files.json));
  const log = io.readText(join(dir, files.requests));
  if (!report || log === null) {
    const missing = [!report && files.json, log === null && files.requests].filter(Boolean);
    io.out.error(`${LABEL}: the scan wrote no ${missing.join(', ')}; it did not finish.`);
    return 1;
  }
  const record = readRecord(log, plan.minutes);
  if (Object.keys(record.attacks).length === 0) {
    io.out.error(
      `${LABEL}: the scan attacked nothing: the spider found no parameter. List requests in ` +
        `apps/${plan.pack}/zap-requests.json.`,
    );
    return 1;
  }
  const elsewhere = record.origins.filter((origin) => origin !== plan.target);
  if (elsewhere.length > 0) {
    io.out.error(`${LABEL}: the scan asked ${elsewhere.join(', ')} besides ${plan.target}.`);
    return 1;
  }
  if (record.limited > 0) {
    io.out.error(
      `${LABEL}: ${record.limited} requests were answered 429: the application turned them away ` +
        `unread. Raise its limits in ${plan.service} of its compose file.`,
    );
    return 1;
  }
  const findings = findingsOf(report, io.readText(join(dir, files.witness)) ?? '');
  io.out.log('');
  for (const line of sentLines(record)) io.out.log(`  ${line}`);
  if (plan.selfCheck) return judgeSeeded(findings, io);
  const known = entries.filter((entry) => isActiveRule(entry.plugin));
  const comparison = { ...record, ...compareAlerts(findings, known) };
  io.writeJson(join(dir, files.comparison), comparison);
  io.out.log(`${LABEL}: ${plan.pack} against ${knownFile}`);
  for (const line of summaryLines(comparison, knownFile)) io.out.log(`  ${line}`);
  return comparison.new.length > 0 ? 1 : 0;
}

/** Whether the scan found the seeded defects and nothing in the pages without them. */
function judgeSeeded(findings, io) {
  const found = findings.map(({ plugin, at }) => `${plugin} ${at}`);
  const missed = SEEDED.filter((one) => !found.includes(one));
  const wrong = found.filter((one) => !SEEDED.includes(one));
  for (const one of missed) io.out.error(`${LABEL}: a seeded defect was not found: ${one}`);
  for (const one of wrong) io.out.error(`${LABEL}: found where there is no defect: ${one}`);
  if (missed.length + wrong.length > 0) return 1;
  io.out.log(`${LABEL}: the ${SEEDED.length} seeded defects were found, and nothing else.`);
  return 0;
}

/** What this lane does its own way in the run it shares with lanes:zap. */
const ACTIVE = {
  label: LABEL,
  files: activeFiles,
  jobs: activePlan,
  says: (plan) => `attacking ${plan.target} for at most ${plan.minutes} minute(s)`,
  // A warning is a listed request that answers another status, or a rule the image does not have.
  exits: [0],
  timeout: (plan) => (plan.minutes + AROUND_MINUTES) * 60_000,
  judge,
};

/** Run a planned scan and return the lane's exit code; `io` is that of `runScan`. */
export const runActiveScan = (plan, io) => runScan(plan, io, ACTIVE);

function main() {
  loadLocalEnv();
  const plan = planActiveScan(process.argv.slice(2), {
    environment: activeEnvironment(REPO_ROOT),
    services: composeServices(REPO_ROOT),
    project: composeProject(REPO_ROOT),
  });
  if (plan.refusal) {
    console.error(`${LABEL}: refused: ${plan.refusal}`);
    console.error(USAGE);
    process.exit(2);
  }
  // Ctrl+C stops the scan, not the removal of the disposable application after it.
  process.on('SIGINT', () => console.error(`${LABEL}: interrupted; removing the scan project.`));
  process.exit(runActiveScan(plan, machineIo()));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
