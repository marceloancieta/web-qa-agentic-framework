import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import AdmZip from 'adm-zip';
import config from '../../playwright.config';
import { MASK } from '../redact';
import { redactArtifacts } from '../redact-artifacts';
import {
  forgetRunSecrets,
  rememberPatterns,
  rememberSecret,
  RUN_SECRETS_ROOT,
  runnerRunDir,
  runPatterns,
  runSecrets,
  workerRunDir,
} from '../run-secrets';

// Built while the test runs, as a real run's secrets are.
const SECRET = ['Qa', 'artifact', String(4000 + 21), 'secret'].join('-');
const TOKEN = ['eyJ', 'fake', 'token', String(77)].join('.');

function zipOf(entries: Record<string, Buffer | string>): Buffer {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(entries)) {
    zip.addFile(name, Buffer.from(content));
  }
  return zip.toBuffer();
}

function entryText(zip: Buffer, name: string): string {
  const entry = new AdmZip(zip).getEntries().find((e) => e.entryName === name);
  return entry?.getData().toString('utf8') ?? '';
}

test('every known secret is masked in text files, archives and an embedded report; nothing else changes', () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-redact-'));
  mkdirSync(join(root, 'case'), { recursive: true });
  const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]);
  const trace = zipOf({
    'test.trace': `{"title":"Fill \\"${SECRET}\\""}\n{"value":"${TOKEN}"}`,
    'resources/5f2a9c': `password=${encodeURIComponent(SECRET)}&remember=on`,
    'resources/shot.png': binary,
  });
  const report = zipOf({ 'report.json': `{"steps":["Fill \\"${SECRET}\\""]}` });
  const files: Record<string, Buffer | string> = {
    'case/error-context.md': `- textbox "Password": ${SECRET}`,
    'case/trace.zip': trace,
    'case/clean.md': 'nothing secret here',
    'case/shot.png': binary,
    'result.json': JSON.stringify({ steps: [{ name: `Fill "${SECRET}"` }] }),
    'index.html': `<script>window.data = "data:application/zip;base64,${report.toString('base64')}";</script>`,
  };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);

  const { redacted } = redactArtifacts([root, join(root, 'missing')], {
    secrets: [SECRET, TOKEN, 'abc'],
  });

  const read = (name: string) => readFileSync(join(root, name));
  expect(read('case/error-context.md').toString()).toBe(`- textbox "Password": ${MASK}`);
  expect(read('result.json').toString()).not.toContain(SECRET);
  const newTrace = read('case/trace.zip');
  expect(entryText(newTrace, 'test.trace')).not.toContain(SECRET);
  expect(entryText(newTrace, 'test.trace')).not.toContain(TOKEN);
  expect(entryText(newTrace, 'resources/5f2a9c')).toBe(`password=${MASK}&remember=on`);
  expect(
    new AdmZip(newTrace)
      .getEntries()
      .find((e) => e.entryName === 'resources/shot.png')
      ?.getData(),
  ).toEqual(binary);
  const embedded = /base64,([A-Za-z0-9+/=]+)/.exec(read('index.html').toString())?.[1] ?? '';
  expect(entryText(Buffer.from(embedded, 'base64'), 'report.json')).not.toContain(SECRET);
  expect(read('case/clean.md').toString()).toBe('nothing secret here');
  expect(read('case/shot.png')).toEqual(binary);
  expect(redacted.some((where) => where.endsWith('clean.md'))).toBe(false);
  // A value too short to be a secret ("abc") masks nothing.
  expect(read('case/clean.md').toString()).not.toContain(MASK);
});

/** What is left of one file after the redaction. */
function after(name: string, content: string, hidden: Parameters<typeof redactArtifacts>[1]) {
  const root = mkdtempSync(join(tmpdir(), 'qa-redact-'));
  mkdirSync(join(root, 'data'));
  writeFileSync(join(root, name), content);
  expect(redactArtifacts([root], hidden).failed).toEqual([]);
  return readFileSync(join(root, name), 'utf8');
}

test('an ordinary value is hidden beside its key at any depth of JSON, and stays elsewhere', () => {
  const keyed = [
    { key: 'consent', value: 'true' },
    { key: 'bid', value: '7' },
  ];
  const inner = JSON.stringify({ consent: true, bid: 7, ready: true });
  const line = {
    title: 'the switch is true after 7 clicks',
    state: [
      { name: 'consent', value: 'true' },
      { name: 'ready', value: 'true' },
      { name: 'profile', value: inner },
    ],
    script: JSON.stringify([
      ['bid', '7'],
      ['tab', '7'],
    ]),
    cookie: 'consent=true; ready=true; noconsent=true',
    body: JSON.stringify({ saved: inner }),
  };
  const out = JSON.parse(after('a.trace', JSON.stringify(line), { keyed })) as typeof line;
  const hiddenInner = { consent: null, bid: null, ready: true };
  expect(out.title).toBe(line.title);
  expect(out.state.slice(0, 2)).toEqual([
    { name: 'consent', value: MASK },
    { name: 'ready', value: 'true' },
  ]);
  expect(JSON.parse(out.state[2]?.value ?? '')).toEqual(hiddenInner);
  expect(JSON.parse(out.script)).toEqual([
    ['bid', MASK],
    ['tab', '7'],
  ]);
  expect(out.cookie).toBe(`consent=${MASK}; ready=true; noconsent=true`);
  const saved = JSON.parse(out.body) as { saved: string };
  expect(JSON.parse(saved.saved)).toEqual(hiddenInner);
});

test('patterns hide what a page wrote, and leave code and the names of the format alone', () => {
  const patterns = [{ name: 'member', pattern: '\\b\\d{8}\\b' }];
  const line = JSON.stringify({
    callId: 'call@48213377',
    startTime: 48213377,
    text: 'for 48213377',
  });
  expect(after('a.trace', line, { patterns })).toBe(
    line.replace('for 48213377', 'for ***member***'),
  );
  expect(after('data/a.json', '{"id":48213377,"items":3}', { patterns })).toBe(
    '{"id":0,"items":3}',
  );
  expect(after('a.ts', 'const id = 48213377;', { patterns })).toBe('const id = 48213377;');
  // A secret the run knows is hidden in code too: a spec may have been written with it.
  expect(after('a.ts', `const word = '${SECRET}';`, { secrets: [SECRET] })).not.toContain(SECRET);
});

test('a value split by the colours of a diff or by inline elements is still found', () => {
  const colour = String.fromCharCode(27);
  const split = `${SECRET.slice(0, 5)}${colour}[7m${SECRET.slice(5, 7)}${colour}[27m${SECRET.slice(7)}`;
  const error = JSON.stringify({ message: `Received: "${split}" at once` });
  const message = (
    JSON.parse(after('a.json', error, { secrets: [SECRET] })) as typeof JSON & {
      message: string;
    }
  ).message;
  expect(message).toBe(`Received: "${MASK}${colour}[7m${colour}[27m" at once`);

  const html = (...cells: unknown[]) =>
    JSON.stringify({ type: 'frame-snapshot', snapshot: { html: ['P', {}, ...cells] } });
  const [first, second] = [SECRET.slice(0, 6), SECRET.slice(6)];
  expect(after('a.trace', html(first, ['B', {}, second]), { secrets: [SECRET] })).toBe(
    html(MASK, ['B', {}, '']),
  );
  // Two blocks are two texts.
  const blocks = html(['DIV', {}, first], ['DIV', {}, second]);
  expect(after('a.trace', blocks, { secrets: [SECRET] })).toBe(blocks);
});

test('of two secrets that begin alike the longer one is hidden whole', () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-redact-'));
  const longer = `${SECRET}-longer`;
  writeFileSync(join(root, 'a.md'), `${longer} ${SECRET} ${SECRET.slice(0, 8)}`);
  redactArtifacts([root], { secrets: [SECRET, longer] });
  expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe(`${MASK} ${MASK} ${SECRET.slice(0, 8)}`);
});

test('the time does not grow with the secrets: a suite signs in hundreds of times', () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-redact-'));
  const secrets = Array.from({ length: 2_000 }, () => randomBytes(100).toString('hex'));
  const noise = randomBytes(1_000_000).toString('hex');
  writeFileSync(join(root, 'a.md'), `${noise} ${secrets.at(-1)}`);
  const start = Date.now();
  redactArtifacts([root], { secrets });
  // Under a second here; an expression that names every secret takes minutes.
  expect(Date.now() - start).toBeLessThan(15_000);
  expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe(`${noise} ${MASK}`);
});

test('a file that cannot be redacted is removed and reported, and the others are still redacted', () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-redact-'));
  writeFileSync(join(root, 'a.zip'), Buffer.from('PK\u0003\u0004 is no archive'));
  writeFileSync(join(root, 'b.md'), `typed ${SECRET}`);
  const { failed, redacted } = redactArtifacts([root], { secrets: [SECRET] });
  expect(failed).toHaveLength(1);
  expect(failed[0]).toMatch(/a\.zip: .+ \(removed\)$/);
  expect(existsSync(join(root, 'a.zip'))).toBe(false);
  expect(redacted).toEqual([join(root, 'b.md')]);
});

test('a secret carries the other forms its pack writes it in; short ones are left alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-run-secrets-'));
  const plain = '48213377Q';
  rememberSecret(plain, {
    dir,
    forms: (value) => [value.toLowerCase(), '48.213.377-Q', '377', value],
  });
  expect(runSecrets(dir)).toEqual([plain, '48213377q', '48.213.377-Q']);
});

test('the patterns of the packs that ran reach the redaction once each', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-run-secrets-'));
  const patterns = [{ name: 'member', pattern: '\\d{8}', flags: 'i' }];
  rememberPatterns(patterns, dir);
  rememberPatterns(patterns, dir);
  rememberSecret(SECRET, { dir });
  expect(runPatterns(dir)).toEqual(patterns);
  expect(runSecrets(dir)).toEqual([SECRET]);
});

test('the run remembers each secret once, and forgets them all', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'qa-run-secrets-')), 'run-secrets');
  rememberSecret(SECRET, { dir });
  rememberSecret(SECRET, { dir });
  rememberSecret(TOKEN, { dir });
  rememberSecret('short', { dir });
  expect(runSecrets(dir).sort()).toEqual([SECRET, TOKEN].sort());
  forgetRunSecrets(dir);
  expect(runSecrets(dir)).toEqual([]);
});

test('runs that overlap keep their own secrets: one run forgetting leaves the other alone', () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-run-secrets-'));
  const [first, second] = [join(root, '1001'), join(root, '1002')];
  rememberSecret(SECRET, { dir: first });
  rememberSecret(TOKEN, { dir: second });
  forgetRunSecrets(first);
  expect(runSecrets(first)).toEqual([]);
  expect(runSecrets(second)).toEqual([TOKEN]);
  // A worker files under its test runner, the parent process the reporter runs in.
  expect(workerRunDir()).toBe(join(RUN_SECRETS_ROOT, String(process.ppid)));
  expect(runnerRunDir()).toBe(join(RUN_SECRETS_ROOT, String(process.pid)));
});

test('the redaction reporter runs last, after every reporter that writes an artifact', () => {
  const reporters = Array.isArray(config.reporter) ? config.reporter : [];
  expect(reporters.at(-1)?.[0]).toBe('./helpers/redact-reporter.ts');
});
