// CORE-21: the optional model summary, against a fake client. No test sends a request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  allowedFields,
  batches,
  CATEGORY_MEANING,
  checkedAnswer,
  DEFAULT_MODEL,
  MAX_FIELD_CHARS,
  remainingSecrets,
  summaryProvider,
} from '../lib/summary-provider.mjs';
import * as providerModule from '../lib/summary-provider.mjs';
import { CATEGORIES } from '../triage.mjs';
import { CORPUS, measureSummary, readJson } from '../triage-corpus.mjs';
import { FILES, redactionPolicy, runSummary, summaryMarkdown } from '../triage-summary.mjs';

// Assembled here, so that no credential-shaped literal is in the file.
const KEY = ['summary', 'key', 'value', '0001'].join('-');
const JWT = ['eyJ' + 'a'.repeat(12), 'eyJ' + 'b'.repeat(12), 'c'.repeat(12)].join('.');
const MAIL = ['ana', 'shop.test'].join('@');
const ON = { QA_SUMMARY_PROVIDER: 'anthropic', QA_SUMMARY_API_KEY: KEY };

const entry = (extra = {}) => ({
  case: 'TC-CART-01',
  title: 'TC-CART-01 the total is shown @regression',
  pack: 'shop',
  project: 'shop-desktop-chromium',
  status: 'unexpected',
  category: 'defect-candidate',
  rule: 'assertion-failed',
  why: 'expect(locator).toHaveText(',
  row: { registry: 'apps/shop/registry/cart.md:12', status: 'automated' },
  error: { message: 'Error: expect(locator).toHaveText(expected) failed', at: 'a.spec.ts:3' },
  attempts: 1,
  evidence: [{ name: 'trace', path: 'test-results/trace.zip' }],
  ...extra,
});

const reading = (body, category = 'defect-candidate') => {
  const cases = JSON.parse(body.messages[0].content);
  return {
    overview: 'The total is probably missing.',
    groups: [{ refs: cases.map((c) => c.ref), cause: 'One cause', next_step: 'Open the trace' }],
    readings: cases.map((c) => ({ ref: c.ref, category })),
  };
};

/** A client that records each request and answers with `answer(body)`. */
function fakeClient(answer = reading) {
  const sent = [];
  const create = async (body) => {
    sent.push(body);
    const value = answer(body, sent.length);
    return value.stop_reason
      ? value
      : { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(value) }] };
  };
  return { sent, client: { beta: { messages: { create } } } };
}

/** A root with a configuration, one pack and a triage of `entries`. */
function setup(entries = [entry()]) {
  const root = mkdtempSync(join(tmpdir(), 'triage-summary-'));
  mkdirSync(join(root, 'apps', 'shop'), { recursive: true });
  mkdirSync(join(root, 'reports'));
  writeFileSync(
    join(root, 'apps', 'shop', 'app.json'),
    JSON.stringify({
      secret_keys: ['bid'],
      identity_fields: ['postcode'],
      evidence_patterns: [{ name: 'member', pattern: 'M-\\d{6}' }],
    }),
  );
  writeFileSync(
    join(root, 'qa-config.json'),
    JSON.stringify({ app: { actors: { admin: { password_env: 'SHOP_ADMIN_PASSWORD' } } } }),
  );
  const file = join(root, 'reports', 'triage.json');
  writeFileSync(file, JSON.stringify({ entries }));
  const out = (name) => join(root, 'reports', name);
  return { root, file, out };
}

test('off by default, and nothing else turns it on: no request, no file, exit 0', async () => {
  for (const [env, reason] of [
    [{}, /QA_SUMMARY_PROVIDER is not set/],
    [{ ANTHROPIC_API_KEY: KEY }, /QA_SUMMARY_PROVIDER is not set/],
    [{ ...ON, QA_SUMMARY_PROVIDER: 'off' }, /QA_SUMMARY_PROVIDER is not set/],
    [{ QA_SUMMARY_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: KEY }, /QA_SUMMARY_API_KEY is not set/],
    [{ ...ON, QA_SUMMARY_PROVIDER: 'other' }, /names no known provider/],
    [{ ...ON, QA_SUMMARY_MAX_CALLS: '0' }, /positive whole numbers/],
    [{ ...ON, QA_SUMMARY_MAX_CHARS: 'many' }, /positive whole numbers/],
  ]) {
    const { root, file, out } = setup();
    const { sent, client } = fakeClient();
    const result = await runSummary({ file, env, root, client });
    assert.equal(result.code, 0);
    assert.match(result.line, reason);
    assert.match(result.line, /triage\.md is the answer/);
    assert.equal(sent.length, 0);
    for (const name of Object.values(FILES)) assert.ok(!existsSync(out(name)), name);
  }
});

test('only the allowed fields leave, and not the category the rules gave', async () => {
  const { root, file, out } = setup();
  const { sent, client } = fakeClient();
  await runSummary({ file, env: ON, root, client });
  assert.equal(sent.length, 1);
  const [item] = JSON.parse(sent[0].messages[0].content);
  assert.deepEqual(Object.keys(item), [
    'ref',
    'case',
    'title',
    'pack',
    'project',
    'status',
    'attempts',
    'observed',
    'error',
    'at',
  ]);
  assert.doesNotMatch(sent[0].messages[0].content, /defect-candidate|assertion-failed|trace|\.md/);
  assert.equal(sent[0].model, DEFAULT_MODEL);
  const [request] = readJson(out(FILES.requests));
  assert.equal(request.state, 'answered');
  assert.deepEqual(request.body, sent[0]);
  assert.ok(!readFileSync(out(FILES.requests), 'utf8').includes(KEY));
});

test('query strings and the folders of the machine are removed, and a field is cut', () => {
  const root = 'C:\\work\\repo';
  const home = 'C:\\Users\\someone';
  const fields = allowedFields(
    entry({
      why: 'the error is in C:/work/repo/fixtures/a.ts',
      error: {
        message:
          'page.goto: Timeout at http://shop.test/#/search?q=lamp&bid=7 (C:\\Users\\someone\\x)',
        at: 'a.ts:1',
      },
      title: 'x'.repeat(MAX_FIELD_CHARS + 50),
    }),
    1,
    { root, home },
  );
  assert.equal(fields.observed, 'the error is in ./fixtures/a.ts');
  assert.equal(fields.error, 'page.goto: Timeout at http://shop.test/#/search (~\\x)');
  assert.equal(fields.title.length, MAX_FIELD_CHARS);
});

test('a secret the configuration names is masked before anything leaves', async () => {
  const secret = ['correct', 'horse'].join('-');
  const { root, file } = setup([entry({ title: `TC-CART-01 signs in with ${secret}` })]);
  const env = { ...ON, SHOP_ADMIN_PASSWORD: secret };
  assert.deepEqual(redactionPolicy(root, env), {
    secretKeys: ['bid'],
    identityFields: ['postcode'],
    knownSecrets: [secret],
    patterns: [{ name: 'member', pattern: 'M-\\d{6}' }],
  });
  const { sent, client } = fakeClient();
  await runSummary({ file, env, root, client });
  assert.equal(JSON.parse(sent[0].messages[0].content)[0].title, 'TC-CART-01 signs in with ***');
});

test('what a pack hides from its evidence is masked before anything leaves', async () => {
  const { root, file } = setup([entry({ title: 'TC-CART-01 greets M-482133 in 1200 ms' })]);
  const { sent, client } = fakeClient();
  await runSummary({ file, env: ON, root, client });
  const { title } = JSON.parse(sent[0].messages[0].content)[0];
  assert.equal(title, 'TC-CART-01 greets ***member*** in 1200 ms');
});

test('the scan refuses the whole run when a credential, a token or an email remains', async () => {
  for (const [value, what] of [
    [`Error: token ${JWT}`, /a credential or a token in the error of case 2/],
    [`Error: password: "hunter-two"`, /a credential or a token/],
    [`Error: no account for ${MAIL}`, /an email in the error of case 2/],
    ['Error: http://ana:pw@localhost/ refused', /an account in an address/],
  ]) {
    const { root, file, out } = setup([entry(), entry({ error: { message: value, at: null } })]);
    const { sent, client } = fakeClient();
    const result = await runSummary({ file, env: ON, root, client });
    assert.equal(result.code, 0);
    assert.match(result.line, what);
    assert.ok(!result.line.includes(value.slice(7)), 'the value is never printed');
    assert.equal(sent.length, 0);
    assert.ok(!existsSync(out(FILES.requests)));
  }
  assert.deepEqual(remainingSecrets([allowedFields(entry(), 1)]), [], 'an ordinary case passes');
});

test('a dry run writes the requests and sends none, with the summary off and no key', async () => {
  const { root, file, out } = setup();
  const { sent, client } = fakeClient();
  const result = await runSummary({ file, env: {}, root, client, dryRun: true });
  assert.equal(result.code, 0);
  assert.match(result.line, /dry run: 1 request\(s\)/);
  assert.equal(sent.length, 0);
  assert.equal(readJson(out(FILES.requests))[0].state, 'not sent');
  assert.ok(!existsSync(out(FILES.markdown)));
});

test('the budget holds: cases per request, requests per run, and what was left out is named', async () => {
  const cases = [1, 2, 3, 4, 5].map((ref) => ({ ref, title: 'x'.repeat(40) }));
  const size = JSON.stringify(cases[0]).length + 1;
  const { sent, left } = batches(cases, { maxCalls: 2, maxChars: size * 2 });
  assert.deepEqual(
    sent.map((batch) => batch.map((c) => c.ref)),
    [
      [1, 2],
      [3, 4],
    ],
  );
  assert.deepEqual(
    left.map((c) => c.ref),
    [5],
  );
  assert.equal(batches(cases, { maxCalls: 2, maxChars: size - 1 }).left.length, 5);

  const { root, file, out } = setup([entry(), entry({ case: 'TC-CART-02' })]);
  const fake = fakeClient();
  const env = { ...ON, QA_SUMMARY_MAX_CALLS: '1', QA_SUMMARY_MAX_CHARS: '400' };
  const result = await runSummary({ file, env, root, client: fake.client });
  assert.equal(fake.sent.length, 1);
  assert.match(result.line, /^1 of 2 case\(s\) sent/);
  assert.match(readFileSync(out(FILES.markdown), 'utf8'), /Not sent, over the budget: TC-CART-02/);
});

test('unreachable, refused or malformed: exit 0, the triage untouched, the request on record', async () => {
  const answers = [
    () => {
      throw new Error(`connect ECONNREFUSED with ${JWT}`);
    },
    () => ({ stop_reason: 'refusal', content: [] }),
    () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{' }] }),
    () => ({ stop_reason: 'schema_enforcement_failed', content: [] }),
    // Cut short, yet valid JSON: only the stop reason tells.
    (body) => ({
      stop_reason: 'max_tokens',
      content: [{ type: 'text', text: JSON.stringify(reading(body)) }],
    }),
    () => ({ stop_reason: 'end_turn', content: [] }),
    () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'not json' }] }),
    () => ({ groups: [], readings: [] }),
  ];
  for (const answer of answers) {
    const { root, file, out } = setup();
    const before = readFileSync(file, 'utf8');
    const result = await runSummary({ file, env: ON, root, client: fakeClient(answer).client });
    assert.equal(result.code, 0);
    assert.match(result.line, /^no summary: .*triage\.md is the answer/);
    assert.ok(!result.line.includes(JWT));
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.equal(readJson(out(FILES.requests))[0].state, 'failed');
    assert.ok(!existsSync(out(FILES.markdown)));
  }
});

test('the request is on disk before it leaves, and a later failure keeps the earlier answer', async () => {
  const { root, file, out } = setup([entry(), entry({ case: 'TC-CART-02' })]);
  const states = [];
  const { client } = fakeClient((body, call) => {
    states.push(readJson(out(FILES.requests)).map((r) => r.state));
    if (call === 2) throw new Error('overloaded');
    return reading(body);
  });
  const env = { ...ON, QA_SUMMARY_MAX_CHARS: '400' };
  const result = await runSummary({ file, env, root, client });
  assert.deepEqual(states, [
    ['sent', 'not sent'],
    ['answered', 'sent'],
  ]);
  assert.match(result.line, /incomplete \(overloaded\)/);
  assert.match(readFileSync(out(FILES.markdown), 'utf8'), /Incomplete: overloaded/);
});

test('an answer about a case that was not sent, or in an unknown category, is dropped', () => {
  const answer = checkedAnswer(
    {
      overview: 'o',
      groups: [
        { refs: [1, 9, 1], cause: 'c', next_step: 'n' },
        { refs: [9], cause: 'c', next_step: 'n' },
      ],
      readings: [
        { ref: 1, category: 'visual' },
        { ref: 9, category: 'visual' },
        { ref: 1, category: 'passed' },
        { ref: 1, category: 'toString' },
      ],
    },
    [{ ref: 1 }],
  );
  assert.deepEqual(answer.groups, [{ refs: [1], cause: 'c', next_step: 'n' }]);
  assert.deepEqual(answer.readings, [{ ref: 1, category: 'visual' }]);
});

test('the summary names where it differs from the rules, and its text cannot format the page', async () => {
  const { root, file, out } = setup();
  const { client } = fakeClient((body) => ({
    ...reading(body, 'test-error'),
    overview: 'See [this](http://x.test)\n# Title | <img>',
  }));
  await runSummary({ file, env: ON, root, client });
  const summary = readJson(out(FILES.json));
  assert.equal(summary.advisory, true);
  assert.deepEqual(summary.readings, [
    {
      case: 'TC-CART-01 (shop-desktop-chromium)',
      rules: 'defect-candidate',
      model: 'test-error',
    },
  ]);
  const markdown = summaryMarkdown(summary);
  assert.match(
    markdown,
    /\| TC-CART-01 \(shop-desktop-chromium\) \| defect-candidate \| test-error \|/,
  );
  assert.ok(markdown.includes('See \\[this\\](http://x.test) \\# Title \\| \\<img\\>'));
});

test('an earlier summary is removed, and a missing or broken triage has its own exit code', async () => {
  const { root, file, out } = setup();
  writeFileSync(out(FILES.markdown), 'old');
  await runSummary({ file, env: {}, root });
  assert.ok(!existsSync(out(FILES.markdown)));
  assert.equal((await runSummary({ file: out('none.json'), env: {}, root })).code, 1);
  writeFileSync(file, '{}');
  assert.equal((await runSummary({ file, env: {}, root })).code, 2);
  writeFileSync(file, '{"entries":[]}');
  assert.match((await runSummary({ file, env: ON, root })).line, /nothing to summarize/);
});

test('the categories the model is told are the triage categories', () => {
  assert.deepEqual(Object.keys(CATEGORY_MEANING), CATEGORIES);
});

test('one entry point: no adapter is exported, and no gate or result reads the summary', () => {
  const exported = Object.keys(providerModule).filter((name) => /adapter|guarded/i.test(name));
  assert.deepEqual(exported, []);
  const read = (path) => readFileSync(join(import.meta.dirname, '..', path), 'utf8');
  for (const script of ['triage.mjs', 'quality-gate.mjs', 'ci-merge.mjs', 'tm/run.mjs']) {
    assert.doesNotMatch(read(script), /summary-provider|triage-summary/, script);
  }
  // The SDK is a dynamic import, so everything else runs with it missing.
  assert.doesNotMatch(read('lib/summary-provider.mjs'), /^import .*@anthropic-ai/m);
});

/** A module that makes the SDK missing for the process that imports it first. */
const WITHOUT_SDK = `import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@anthropic-ai/')) throw new Error('the SDK is missing');
    return next(specifier, context);
  },
});
`;

// FUT-18: what decides a run never needs the summary. The one process here that has the summary on
// has no SDK, so nothing is sent.
test('the triage and the quality gate say the same with the SDK missing and the provider down', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'summary-missing-'));
  const hook = join(dir, 'without-sdk.mjs');
  writeFileSync(hook, WITHOUT_SDK);
  const run = (script, args, { sdk = true, env = {} } = {}) => {
    const file = join(import.meta.dirname, '..', script);
    const load = sdk ? [] : ['--import', pathToFileURL(hook).href];
    const { status, stdout, stderr } = spawnSync(process.execPath, [...load, file, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
    return { status, stdout, stderr };
  };
  const report = join(CORPUS, 'report.json');
  const triageFile = join(dir, 'triage.json');
  const gateFile = join(dir, 'gate.md');
  const judge = (options) => ({
    triage: run('triage.mjs', ['--report', report, '--out', dir], options),
    gate: run('quality-gate.mjs', ['--report', report, '--summary', gateFile], options),
    files: [triageFile, gateFile].map((file) => readFileSync(file, 'utf8')),
  });
  const before = judge();
  assert.equal(before.triage.status, 0, before.triage.stderr);
  assert.match(before.files[1], /FAIL/);
  assert.deepEqual(judge({ sdk: false }), before);

  const summary = run('triage-summary.mjs', ['--triage', triageFile], { sdk: false, env: ON });
  assert.equal(summary.status, 0, summary.stderr);
  assert.match(summary.stdout, /no summary: the SDK is missing/);
  assert.deepEqual(judge({ sdk: false }), before);

  const { client } = fakeClient(() => {
    throw new Error('overloaded');
  });
  const down = await runSummary({ file: triageFile, env: ON, client });
  assert.equal(down.code, 0);
  assert.match(down.line, /no summary: overloaded/);
  assert.deepEqual(judge(), before);
});

test('the corpus measures the summary by category, without the titles that give the answer away', async () => {
  const report = readJson(join(CORPUS, 'report.json'));
  const expected = readJson(join(CORPUS, 'expected.json'));
  const { sent, client } = fakeClient((body) => reading(body, 'environment'));
  const provider = summaryProvider({ env: ON, client });
  const result = await measureSummary(report, expected, provider);
  const environment = Object.values(expected).filter((e) => e.startsWith('environment/')).length;
  assert.equal(result.status, 'answered');
  assert.equal(result.right, environment);
  assert.equal(result.rulesRight, result.total);
  assert.equal(result.rate, Math.round((environment / result.total) * 1000) / 10);
  for (const item of JSON.parse(sent[0].messages[0].content)) assert.equal(item.title, item.case);

  const off = await measureSummary(report, expected, summaryProvider({ env: {} }));
  assert.equal(off.status, 'off');
  assert.equal(off.right, 0);
});
