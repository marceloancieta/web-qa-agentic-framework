import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/cli.mjs';
import { configErrors, filesToCheck } from '../config-check.mjs';
import { ENV_VAR_NAME } from '../lib/env-names.mjs';

const example = () => JSON.parse(readFileSync(join(REPO_ROOT, 'qa-config.example.json'), 'utf8'));

/**
 * The example with one more pack in the local environment. Its own packs ask for no lane in CI:
 * what a lane needs is in their folders, which a made-up root does not have.
 */
function withPack(name, entry) {
  const config = example();
  for (const pack of Object.values(config.app.environments.ci.packs)) delete pack.ci;
  config.app.environments.local.packs[name] = entry;
  return config;
}

test('the tracked example is valid', () => {
  assert.deepEqual(configErrors(example()), []);
});

test('the envVar pattern of the schema and the one messages use are the same', () => {
  const schema = JSON.parse(
    readFileSync(join(REPO_ROOT, 'schemas', 'qa-config.schema.json'), 'utf8'),
  );
  assert.equal(schema.$defs.envVar.pattern, ENV_VAR_NAME.source);
});

test('schema problems name the path and the unknown key', () => {
  const config = example();
  config.app.environments.local.projects = ['desktop-chrome'];
  config.app.environments.local.packs['juice-shop'].baseurl = 'http://x.test';
  const errors = configErrors(config).join('\n');
  assert.match(
    errors,
    /\/app\/environments\/local\/projects\/0 must be equal to one of the allowed values/,
  );
  assert.match(errors, /must NOT have additional properties: "baseurl"/);
});

test('an actor whose account is neither provisioned nor existing is refused', () => {
  const errors = configErrors(
    withPack('demo', { base_url: 'http://demo.test', actors: { a: { account: 'shared' } } }),
  );
  assert.ok(
    errors.some((error) => error.includes('/actors/a')),
    errors.join('\n'),
  );
});

test('an existing account names its variables, never values', () => {
  const entry = {
    base_url: 'http://demo.test',
    actors: { a: { account: 'existing', username_env: 'DEMO_USER', password_env: 'hunter2' } },
  };
  assert.ok(configErrors(withPack('demo', entry)).length > 0);
});

test('an actor says how it gets its session, and mixes no two ways', () => {
  const errorsOf = (actor) =>
    configErrors(withPack('demo', { base_url: 'http://demo.test', actors: { a: actor } }));
  const form = { account: 'existing', username_env: 'DEMO_USER', password_env: 'DEMO_PASS' };
  for (const actor of [
    form,
    { ...form, session: 'form' },
    { session: 'saved' },
    { session: 'simulated' },
  ])
    assert.deepEqual(errorsOf(actor), [], JSON.stringify(actor));
  for (const actor of [
    { session: 'form' },
    { session: 'copied' },
    { ...form, session: 'saved' },
    {},
  ])
    assert.ok(errorsOf(actor).length > 0, JSON.stringify(actor));
});

test('anonymous is built in and cannot be redefined', () => {
  const entry = { base_url: 'http://demo.test', actors: { anonymous: { account: 'provisioned' } } };
  assert.ok(configErrors(withPack('demo', entry)).length > 0);
});

test('quality_gate.web_vitals needs its share and every smallest change, and may be left out', () => {
  const errorsWith = (webVitals) => {
    const config = example();
    if (webVitals === undefined) delete config.quality_gate.web_vitals;
    else config.quality_gate.web_vitals = webVitals;
    return configErrors(config);
  };
  const min_change = { lcp_ms: 0, cls: 0, inp_ms: 0 };
  assert.deepEqual(errorsWith(undefined), []);
  assert.deepEqual(errorsWith({ review_above_pct: 150, min_change }), []);
  assert.ok(errorsWith({ review_above_pct: 0, min_change }).length > 0);
  assert.ok(errorsWith({ review_above_pct: 100 }).length > 0);
  assert.ok(errorsWith({ review_above_pct: 100, min_change: { lcp_ms: 400 } }).length > 0);
  assert.ok(errorsWith({ review_above_pct: 100, min_change, fail_above_pct: 200 }).length > 0);
});

test('cross-field rules: recovery and provisioned accounts need writes', () => {
  const entry = {
    base_url: 'http://demo.test',
    recovery: { command: 'docker compose restart demo' },
    actors: { buyer: { account: 'provisioned' } },
  };
  const errors = configErrors(withPack('demo', entry)).join('\n');
  assert.match(errors, /packs\.demo\.recovery is set but allow_writes is false/);
  assert.match(errors, /packs\.demo\.actors\.buyer creates its account, which needs allow_writes/);
});

/** A repository root whose pack `demo` declares `writes` in its app.json. */
function rootWithWrites(t, writes) {
  const root = mkdtempSync(join(tmpdir(), 'pack-writes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'apps', 'demo'), { recursive: true });
  writeFileSync(join(root, 'apps', 'demo', 'app.json'), JSON.stringify({ name: 'demo', writes }));
  return root;
}
const buyer = { account: 'existing', username_env: 'DEMO_USER', password_env: 'DEMO_PASS' };
const save = { method: 'PUT', path: '/api/theme', reason: 'the case puts it back' };

test('allow_writes "declared" needs a list in the pack, and creates accounts but recovers nothing', (t) => {
  const entry = { base_url: 'http://demo.test', allow_writes: 'declared', actors: { buyer } };
  assert.match(
    configErrors(withPack('demo', entry), rootWithWrites(t, { always: [save] })).join('\n'),
    /packs\.demo\.allow_writes is "declared", but apps\/demo\/app\.json declares no write/,
  );
  const root = rootWithWrites(t, { declared: [save] });
  assert.deepEqual(configErrors(withPack('demo', entry), root), []);
  const provisioned = { ...entry, actors: { buyer: { account: 'provisioned' } } };
  assert.deepEqual(configErrors(withPack('demo', provisioned), root), []);
  const recovered = { ...entry, recovery: { command: 'docker compose restart demo' } };
  assert.match(
    configErrors(withPack('demo', recovered), root).join('\n'),
    /recovery is set but allow_writes is "declared"/,
  );
  assert.ok(configErrors(withPack('demo', { ...entry, allow_writes: 'all' }), root).length > 0);
});

test('a declared list that matches every path is refused, once however many environments use it', (t) => {
  const root = rootWithWrites(t, { always: [{ ...save, path: '/*' }] });
  const entry = { base_url: 'http://demo.test', allow_writes: false, actors: { buyer } };
  const config = withPack('demo', entry);
  config.app.environments.ci.packs.demo = entry;
  assert.deepEqual(configErrors(config, root), [
    'apps/demo/app.json: writes.always[0].path "/*" matches every path of its length; name at least one segment',
  ]);
});

test('cross-field rules: the default actor must be one of the actors', () => {
  const entry = {
    base_url: 'http://demo.test',
    default_actor: 'admin',
    actors: {
      buyer: { account: 'existing', username_env: 'DEMO_USER', password_env: 'DEMO_PASS' },
    },
  };
  assert.match(
    configErrors(withPack('demo', entry)).join('\n'),
    /default_actor "admin" is not one of its actors: buyer/,
  );
});

test('cross-field rules: the default environment, the key pattern and the gate bands', () => {
  const config = example();
  config.app.default_environment = 'staging';
  config.tracker.key_pattern = 'LOCAL-(';
  config.policies.commit.require_tracker_key = true;
  config.quality_gate.pass_rate = { fail_below_pct: 90, review_below_pct: 80 };
  config.quality_gate.accessibility = { fail_above: { serious: 0 }, review_above: { serious: 2 } };
  config.quality_gate.visual = { fail_above: 1, review_above: 3 };
  config.quality_gate.mutation = { fail_below_pct: 60, review_below_pct: 59.9 };
  const errors = configErrors(config).join('\n');
  assert.match(errors, /mutation\.review_below_pct \(59\.9\) is below fail_below_pct \(60\)/);
  assert.match(errors, /default_environment "staging" is not one of: local, ci/);
  assert.match(errors, /key_pattern is not a valid regex/);
  assert.match(errors, /pass_rate\.review_below_pct \(80\) is below fail_below_pct \(90\)/);
  assert.match(
    errors,
    /accessibility\.review_above\.serious \(2\) is above fail_above\.serious \(0\)/,
  );
  assert.match(errors, /visual\.review_above \(3\) is above fail_above \(1\)/);
});

test('locale projects: canonical locale, real time zone, a device of the environment, no repeat', () => {
  const config = example();
  config.app.environments.local.locales = [
    { locale: 'es-ES', timezone: 'Europe/Madrid' },
    { locale: 'ar-SA', timezone: 'Asia/Riyadh', device: 'mobile-chrome' },
  ];
  assert.deepEqual(configErrors(config), []);
  config.app.environments.local.locales = [
    { locale: 'es_es', timezone: 'Europe/Madrid' },
    { locale: 'es-es', timezone: 'Europe/Madrid' },
    { locale: 'de-DE', timezone: 'Mars/Olympus' },
    { locale: 'fr-FR', timezone: 'Europe/Paris', device: 'desktop-webkit' },
    { locale: 'de-DE', timezone: 'Europe/Berlin', device: 'desktop-chromium' },
  ];
  const errors = configErrors(config).join('\n');
  assert.match(errors, /locales\[0\]\.locale "es_es" is not a BCP 47 language tag/);
  assert.match(errors, /locales\[1\]\.locale "es-es" is not in its canonical form "es-ES"/);
  assert.match(errors, /locales\[2\]\.timezone "Mars\/Olympus" is not an IANA time zone/);
  assert.match(
    errors,
    /locales\[3\]\.device "desktop-webkit" is not one of the environment's projects: desktop-chromium, mobile-chrome/,
  );
  assert.match(errors, /locales\[4\] repeats de-DE on desktop-chromium/);
  config.app.environments.local.locales = [{ locale: 'es-ES' }];
  assert.match(
    configErrors(config).join('\n'),
    /locales\/0 must have required property 'timezone'/,
  );
});

test('a key rule without a key pattern is refused', () => {
  const config = example();
  config.tracker.key_pattern = null;
  config.policies.commit.require_tracker_key = true;
  assert.match(
    configErrors(config).join('\n'),
    /require_tracker_key is true but tracker\.key_pattern is not set/,
  );
});

test('the files checked: --all adds the local file only when it exists', () => {
  assert.deepEqual(filesToCheck(['--all'], join(REPO_ROOT, 'docs')), ['qa-config.example.json']);
  assert.deepEqual(filesToCheck(['a.json', 'b.json']), ['a.json', 'b.json']);
  assert.deepEqual(filesToCheck([], join(REPO_ROOT, 'docs')), ['qa-config.example.json']);
});
