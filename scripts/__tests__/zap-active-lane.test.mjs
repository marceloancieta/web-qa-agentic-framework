// The active ZAP lane: it attacks a disposable copy and nothing else, on a network without a way out;
// a finding is one rule in one place; a scan that attacked nothing, or was cut short, says so.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ciPlan, CHANGE_LANES, WEEKLY_LANES } from '../lib/ci-plan.mjs';
import { REPO_ROOT } from '../lib/cli.mjs';
import { composeServices, packNames } from '../lib/compose.mjs';
import { ATTACKS, isActiveRule, SCRIPT_RULE } from '../lib/zap-rules.mjs';
import {
  activeFiles,
  activePlan,
  findingsOf,
  loadRequests,
  parseArgs,
  planActiveScan,
  readRecord,
  runActiveScan,
  SEEDED,
  sentLines,
} from '../zap-active-lane.mjs';
import { composeArgs, loadKnownAlerts, runScan } from '../zap-lane.mjs';

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
/** A root with the pack `corner-shop` and the files given for it. */
function rootWith(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'zap-active-'));
  made.push(root);
  mkdirSync(join(root, 'apps', 'corner-shop'), { recursive: true });
  for (const [name, value] of Object.entries(files))
    writeFileSync(join(root, 'apps', 'corner-shop', name), JSON.stringify(value));
  return root;
}

const SERVICES = {
  'corner-shop': { image: 'shop@sha256:1', ports: ['127.0.0.1:3000:3000'] },
  'corner-shop-scan': { profiles: ['zap'], image: 'shop@sha256:1', expose: ['3000'] },
};
const REQUESTS = [
  { path: '/search?q=apple', status: 200 },
  { method: 'POST', path: '/login', body: { email: 'a@example.test' }, status: 401 },
  { method: 'POST', path: '/contact', body: 'text=hello', status: 200 },
];
const planFor = (
  args,
  { packs, root = rootWith({ 'zap-requests.json': REQUESTS }), env = {} } = {},
) =>
  planActiveScan(args, {
    environment: {
      source: 'qa-config.json',
      name: 'local',
      packs: packs ?? { 'corner-shop': { base_url: 'http://localhost:3000' } },
    },
    services: SERVICES,
    env,
    root,
  });
const PLAN = planFor(['--pack', 'corner-shop', '--minutes', '4']);

test('the arguments: a pack or the self-check, bounded minutes, and no target', () => {
  assert.deepEqual(parseArgs(['--pack', 'shop']), { pack: 'shop', minutes: 10 });
  assert.deepEqual(parseArgs(['--', '--self-check']), { selfCheck: true, minutes: 10 });
  assert.match(parseArgs([]).refusal, /--pack <pack>/);
  assert.match(parseArgs(['--pack', 'x', '--self-check']).refusal, /its own application/);
  for (const minutes of ['0', '61', '1.5', 'all', ''])
    assert.match(parseArgs(['--pack', 'x', '--minutes', minutes]).refusal, /from 1 to 60/, minutes);
  assert.match(parseArgs(['--pack', 'x', '--target', 'http://y']).refusal, /does not take/);
});

test('only the disposable copy is attacked, whatever a security scope allows', () => {
  assert.equal(PLAN.target, 'http://corner-shop-scan:3000');
  assert.equal(PLAN.project, 'web-qa-zap-active-corner-shop');
  const elsewhere = 'https://qa.shop.example';
  const scope = {
    hosts: [elsewhere],
    checks: ['authorization', 'untrusted-headers', 'session', 'exposure'],
    max_requests_per_minute: 600,
    authorization: 'SEC-142',
    expires: '2099-12-31',
  };
  const packs = { 'corner-shop': { base_url: elsewhere, security_scope: scope } };
  assert.match(planFor(['--pack', 'corner-shop'], { packs }).refusal, /is not on this machine/);
  const local = { 'corner-shop': { base_url: 'http://localhost:3000', security_scope: scope } };
  const plan = planFor(['--pack', 'corner-shop'], { packs: local });
  assert.ok(!JSON.stringify(activePlan(plan)).includes('qa.shop.example'));
  const env = { QA_CORNER_SHOP_BASE_URL: elsewhere };
  assert.match(planFor(['--pack', 'corner-shop'], { env }).refusal, /is not on this machine/);
});

test('every docker step takes the sealed network, and the witness starts beside the copy', () => {
  for (const step of ['up', 'scan', 'down'])
    assert.ok(composeArgs(PLAN, step).includes('docker/zap-active/sealed.yml'), step);
  assert.deepEqual(composeArgs(PLAN, 'up').slice(-2), ['corner-shop-scan', 'zap-witness']);
  assert.equal(composeArgs(PLAN, 'scan').at(-1), '/zap/wrk/corner-shop-active-plan.yaml');
  const sealed = parse(readFileSync(join(REPO_ROOT, 'docker/zap-active/sealed.yml'), 'utf8'));
  assert.deepEqual(sealed, { networks: { default: { internal: true } } });
  // A published port or a network of its own would open the seal again.
  const services = composeServices(REPO_ROOT);
  for (const name of ['zap', 'zap-witness', 'zap-seeded']) {
    assert.equal(services[name].ports, undefined, name);
    assert.equal(services[name].networks, undefined, name);
    assert.equal(services[name].image, services.zap.image, name);
    assert.deepEqual(services[name].profiles, ['zap'], name);
  }
});

test('the plan: the listed requests, only the rules that attack, and a limit for all and for each', () => {
  const { jobs } = activePlan(PLAN);
  const job = (type) => jobs.find((one) => one.type === type);
  assert.deepEqual(job('requestor').requests, [
    { url: 'http://corner-shop-scan:3000/search?q=apple', method: 'GET', responseCode: 200 },
    {
      url: 'http://corner-shop-scan:3000/login',
      method: 'POST',
      responseCode: 401,
      headers: ['Content-Type: application/json'],
      data: '{"email":"a@example.test"}',
    },
    {
      url: 'http://corner-shop-scan:3000/contact',
      method: 'POST',
      responseCode: 200,
      headers: ['Content-Type: application/x-www-form-urlencoded'],
      data: 'text=hello',
    },
  ]);
  const scan = job('activeScan');
  assert.equal(scan.parameters.maxScanDurationInMins, 4);
  assert.equal(scan.parameters.maxRuleDurationInMins, 1);
  assert.equal(scan.policyDefinition.defaultThreshold, 'off');
  assert.deepEqual(
    scan.policyDefinition.rules.map(({ id }) => String(id)),
    [...Object.keys(ATTACKS), SCRIPT_RULE],
  );
  const scripts = jobs.filter((one) => one.type === 'script' && one.parameters.action === 'add');
  for (const { parameters } of scripts)
    assert.ok(existsSync(join(REPO_ROOT, parameters.file.replace('/lane/', 'docker/zap-active/'))));
  // ZAP refuses an empty list of requests.
  assert.ok(!activePlan({ ...PLAN, requests: [] }).jobs.some(({ type }) => type === 'requestor'));
});

test('the requests of a pack stay on its application, and each says what it answers', () => {
  const load = (requests) =>
    loadRequests(join(rootWith({ 'r.json': requests }), 'apps/corner-shop/r.json'));
  assert.deepEqual(load(REQUESTS), REQUESTS);
  for (const path of [
    '//evil.example/a',
    '/\\evil.example',
    'https://evil.example/',
    'search',
    '/a b',
    7,
  ])
    assert.throws(() => load([{ path, status: 200 }]), /request 0 path is not/, String(path));
  assert.throws(
    () => load([{ path: '/', method: 'TRACE', body: 3 }, null]),
    /request 0 has an unknown method; request 0 body is not an object or text; request 0 has no status; request 1 path/,
  );
  assert.throws(() => load({}), /expected a list/);
  assert.deepEqual(loadRequests(join(tmpdir(), 'no-such-file.json')), []);
  const refused = planFor(['--pack', 'corner-shop'], {
    root: rootWith({ 'zap-requests.json': [{ path: '//evil.example', status: 200 }] }),
  });
  assert.match(refused.refusal, /path is not one of the application's own/);
});

const ORIGIN = 'http://corner-shop-scan:3000';
const line = (second, rule, origin = ORIGIN) => `${second * 1000} ${rule} GET ${origin}\n`;

test('the record counts the attacks per rule and says what a limit stopped', () => {
  const text = line(0, '-') + line(1, '6') + line(62, '6') + line(63, '40018');
  const record = readRecord(text, 4);
  assert.deepEqual(record, {
    attacks: { 6: 2, 40018: 1 },
    origins: [ORIGIN],
    cut: ['6'],
    stopped: false,
    limited: 0,
  });
  const lines = sentLines(record);
  assert.ok(lines.includes('  6 Path Traversal x2 (stopped at the limit of one rule)'));
  assert.ok(lines.includes('  90021 XPath Injection'), 'a rule that sent nothing is named');
  assert.equal(readRecord(line(1, '6') + line(240, '40018'), 4).stopped, true);
  assert.match(sentLines(readRecord(line(1, '6') + line(240, '6'), 4)).at(-1), /time limit/);
  assert.deepEqual(readRecord(line(0, '-'), 4).attacks, {});
  const refused = readRecord(line(1, '6') + line(1, '6').replace('GET', '429'), 4);
  assert.deepEqual([refused.attacks, refused.limited], [{ 6: 1 }, 1]);
  assert.equal(readRecord(line(0, '-'), 4).stopped, false);
});

const report = (...alerts) => ({
  site: [
    {
      alerts: alerts.map(([pluginid, uri, param, method = 'GET']) => ({
        pluginid,
        name: ATTACKS[pluginid] ?? 'passive',
        riskcode: '3',
        instances: [{ uri: `${ORIGIN}${uri}`, method, param }],
      })),
    },
  ],
});

test('a finding is one rule in one place, and the witness adds its own', () => {
  const found = findingsOf(
    report(
      ['40018', '/search?q=%27', 'q'],
      ['40018', '/search?q=%22', 'q'],
      ['40018', '/login', 'email', 'POST'],
      ['10038', '/', ''],
    ),
    '/POST/%2Fprofile%2Fimage/imageUrl\n/POST/%2Fprofile%2Fimage/imageUrl\n',
  );
  assert.deepEqual(
    found.map(({ plugin, at, count }) => [plugin, at, count]),
    [
      ['40018', 'GET /search q', 2],
      ['40018', 'POST /login email', 1],
      ['40046', 'POST /profile/image imageUrl', 2],
    ],
  );
});

const known = (at, plugin = '40018') => ({
  plugin,
  name: ATTACKS[plugin] ?? 'passive',
  ...(at ? { at } : {}),
  key: 'LOCAL-7',
  expires: '2099-01-01',
  reason: 'by design',
});

/** A machine where the scan leaves `report`, `log` and `witness`; it keeps what ran. */
function machine(root, { report: written, log, witness = null, status = {} }) {
  const files = new Map();
  const io = {
    root,
    steps: [],
    lines: [],
    files,
    out: { log: (text) => io.lines.push(text), error: (text) => io.lines.push(text) },
    prepare: () => undefined,
    remove: (file) => files.delete(file),
    docker: (args, options = {}) => {
      const step = ['up', 'down'].find((one) => args.includes(one)) ?? 'scan';
      io.steps.push(step);
      if (step === 'scan') {
        io.timeout = options.timeout;
        const dir = join(root, 'reports', 'zap');
        const pack = /([\w-]+)-active-plan\.yaml$/.exec(args.at(-1))[1];
        const names = activeFiles(pack);
        if (written) files.set(join(dir, names.json), written);
        if (log !== undefined) files.set(join(dir, names.requests), log);
        if (witness !== null) files.set(join(dir, names.witness), witness);
      }
      return { status: status[step] ?? 0 };
    },
    readJson: (file) => files.get(file) ?? null,
    readText: (file) => files.get(file) ?? null,
    writeJson: (file, value) => files.set(file, value),
    writeText: (file, text) => files.set(file, text),
  };
  return io;
}
const text = (io) => io.lines.join('\n');
const INJECTED = report(['40018', '/search?q=%27', 'q']);

test('a new finding fails, a known one passes only in its place, and the copy is removed', () => {
  const run = (entries, written = INJECTED) => {
    const io = machine(rootWith({ 'zap-known.json': entries }), {
      report: written,
      log: line(1, '40018'),
    });
    return { code: runActiveScan(PLAN, io), io };
  };
  const fresh = run([]);
  assert.equal(fresh.code, 1);
  assert.match(text(fresh.io), /40018 SQL Injection \[High\] x1 in GET \/search q/);
  assert.deepEqual(fresh.io.steps, ['up', 'scan', 'down']);
  assert.equal(fresh.io.timeout, 14 * 60_000);
  assert.equal(run([known('GET /search q')]).code, 0);
  assert.equal(run([known('POST /login email')]).code, 1);
  // The entries of the other lane are neither used nor reported as gone.
  const passive = run([known('GET /search q'), known(null, '10038')]);
  assert.equal(passive.code, 0);
  assert.doesNotMatch(text(passive.io), /10038/);
  const fixed = run([known('GET /search q')], report());
  assert.equal(fixed.code, 0);
  assert.match(text(fixed.io), /gone[^\n]*\n {4}40018 SQL Injection in GET \/search q \(LOCAL-7\)/);
});

test('the plan reaches ZAP with its words quoted: a bare off is a boolean to it', () => {
  const io = machine(rootWith(), { report: report(), log: line(1, '6') });
  runActiveScan(PLAN, io);
  const [, written] = [...io.files].find(([file]) => file.endsWith('-active-plan.yaml'));
  assert.match(written, /defaultThreshold: "off"/);
});

test('a request the application was tricked into making fails the lane', () => {
  const io = machine(rootWith(), {
    report: report(),
    log: line(1, SCRIPT_RULE),
    witness: '/GET/%2Fpreview/address\n',
  });
  assert.equal(runActiveScan(PLAN, io), 1);
  assert.match(text(io), /40046 Server Side Request Forgery \[High\] x1 in GET \/preview address/);
});

test('a scan that proves nothing fails: no attack, no record, no report, or another origin', () => {
  const fails = (result, pattern) => {
    const io = machine(rootWith(), result);
    assert.equal(runActiveScan(PLAN, io), 1);
    assert.match(text(io), pattern);
    assert.equal(io.steps.at(-1), 'down');
  };
  fails({ report: report(), log: line(1, '-') }, /attacked nothing/);
  fails({ report: report() }, /wrote no active-requests\.log/);
  fails({ log: line(1, '6') }, /wrote no corner-shop-active\.json/);
  fails(
    { report: report(), log: line(1, '6') + line(2, '6', 'http://evil') },
    /asked http:\/\/evil/,
  );
  fails({ report: report(), log: line(1, '6'), status: { scan: 1 } }, /the scan failed/);
  // Seen in a real scan: most requests met a rate limit, and the result looked clean.
  const limited = line(1, '6') + line(1, '6').replace('GET', '429');
  fails({ report: report(), log: limited }, /1 requests were answered 429/);
  // ZAP only warns about a listed request that answers another status.
  fails({ report: report(), log: line(1, '6'), status: { scan: 2 } }, /failed \(exit 2\)/);
});

test('the self-check passes only with the seeded defects, all of them and no other', () => {
  const plan = planFor(['--self-check']);
  assert.equal(plan.target, 'http://zap-seeded:8000');
  const places = SEEDED.map((one) => one.split(' '));
  const alerts = places
    .filter(([plugin]) => plugin !== '40046')
    .map(([plugin, , path, param]) => [plugin, path, param]);
  const [, method, path, param] = places.find(([plugin]) => plugin === '40046');
  const witness = `/${[method, path, param].map(encodeURIComponent).join('/')}\n`;
  const log = `1000 6 GET ${plan.target}\n`;
  const run = (result) => {
    const io = machine(rootWith(), { log, witness, ...result });
    return [runActiveScan(plan, io), text(io)];
  };
  assert.equal(run({ report: report(...alerts) })[0], 0);
  const blind = run({ report: report(...alerts), witness: null });
  assert.equal(blind[0], 1);
  assert.match(blind[1], /was not found: 40046 GET \/seeded\/preview address/);
  const loud = run({ report: report(...alerts, ['6', '/sound/page', 'file']) });
  assert.equal(loud[0], 1);
  assert.match(loud[1], /found where there is no defect: 6 GET \/sound\/page file/);
});

test('an entry of a rule that attacks says where, and the baseline lane leaves it alone', () => {
  const file = (entries) =>
    join(rootWith({ 'zap-known.json': entries }), 'apps/corner-shop/zap-known.json');
  assert.throws(
    () => loadKnownAlerts(file([known(null)])),
    /entry 0 is of a rule that attacks and has no at/,
  );
  assert.equal(loadKnownAlerts(file([known('GET /search q'), known(null, '10038')])).length, 2);
  assert.ok(isActiveRule('40046') && isActiveRule(6) && !isActiveRule('10038'));
  const root = rootWith({ 'zap-known.json': [known('GET /search q')] });
  const io = machine(root, {});
  const dir = join(root, 'reports', 'zap');
  io.docker = (args) => {
    if (args.includes('run')) {
      io.files.set(join(dir, 'corner-shop.json'), { site: [] });
      io.files.set(join(dir, 'corner-shop-messages.har'), {
        log: { entries: [{ request: { method: 'GET' } }] },
      });
    }
    return { status: 0 };
  };
  const plan = { ...PLAN, overrides: undefined, helpers: undefined, planFile: undefined };
  assert.equal(runScan(plan, io), 0);
  assert.doesNotMatch(text(io), /40018/);
});

test('the scan is weekly work: no change runs it', () => {
  assert.ok(WEEKLY_LANES.includes('zap-active') && !CHANGE_LANES.includes('zap-active'));
  const plan = ciPlan({ shop: { ci: { weekly: ['zap-active'] } }, site: {} });
  assert.deepEqual(plan.attack, [{ pack: 'shop' }]);
  assert.deepEqual(plan.zap, []);
  const { jobs } = parse(readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'));
  assert.match(
    jobs.attack.if,
    /^\$\{\{ \(github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch'\) && /,
  );
  assert.ok(!jobs.required.needs.includes('attack'));
  const jenkinsfile = readFileSync(join(REPO_ROOT, 'Jenkinsfile'), 'utf8');
  const stage = /stage\('Active scan'\) \{([\s\S]*?)\n {4}\}\n/.exec(jenkinsfile)[1];
  assert.match(stage, /when \{ expression \{ flakeBuild\(\) \} \}/);
  for (const text of [jobs.attack.steps.map(({ run }) => run).join('\n'), stage])
    assert.ok(text.indexOf('--self-check') < text.indexOf('--pack'), 'it proves itself first');
});

test('the requests of every pack are readable', () => {
  for (const pack of packNames(REPO_ROOT))
    assert.ok(
      Array.isArray(loadRequests(join(REPO_ROOT, 'apps', pack, 'zap-requests.json'))),
      pack,
    );
});
