// What a real run leaves behind: the evidence suite (evidence-suite/) fails in every way a case can,
// on a page of invented personal data, and everything the run wrote is read back - the traces, the
// failure context, the HTML, JSON, JUnit and blob reports and the Allure results, archives and
// embedded data included.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { expect, test } from '@playwright/test';
import AdmZip from 'adm-zip';
import { REPO_ROOT } from '../../helpers/config';
import { PAGE_EVIDENCE_ENV } from '../../helpers/page-evidence';
import { PAGE_TEXT } from './evidence-suite/page-text';

const CLI = join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
const CONFIG = join(__dirname, 'evidence-suite', 'playwright.config.ts');

const hex = (bytes: number): string => randomBytes(bytes).toString('hex');
const digits = (count: number): string =>
  Array.from({ length: count }, (_, at) => String(randomInt(at === 0 ? 1 : 0, 10))).join('');

/** Invented when the spec runs, so the repository holds none of them. */
function inventedValues() {
  const document = `${digits(8)}Q`;
  return {
    cookie: `c${hex(8)}`,
    local: `l${hex(8)}`,
    access: `a${hex(8)}`,
    // JSON inside JSON: a trace escapes the quote and the backslash twice.
    quoted: `q"${hex(6)}\\z`,
    tab: `s${hex(8)}`,
    email: `p${hex(4)}@mail.example`,
    document,
    documentShown: document.replace(/^(\d\d)(\d{3})(\d{3})/, '$1.$2.$3-'),
    phone: `+${digits(2)} ${digits(3)} ${digits(3)} ${digits(3)}`,
    account: `${digits(4)} ${digits(4)} ${digits(4)}`,
  };
}
type Values = ReturnType<typeof inventedValues>;

/** The environment of a run of its own, without what this run's Playwright set for itself. */
function suiteEnvironment(out: string, values: Values): NodeJS.ProcessEnv {
  const inherited = Object.entries(process.env).filter(
    ([name]) => !/^(?:PLAYWRIGHT_|PW_|TEST_|QA_)/.test(name) || name === 'PLAYWRIGHT_BROWSERS_PATH',
  );
  return {
    ...Object.fromEntries(inherited),
    EVIDENCE_OUT: out,
    EVIDENCE_VALUES: JSON.stringify(values),
    EVIDENCE_USER: 'member',
    EVIDENCE_WORD: `w${hex(8)}`,
  };
}

function playwright(args: string[], out: string, values: Values, env: NodeJS.ProcessEnv = {}) {
  const run = spawnSync(process.execPath, [CLI, 'test', '-c', CONFIG, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...suiteEnvironment(out, values), ...env },
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

/** Runs the suite as the editor extension does: through Playwright's test server. */
async function fromTheEditor(out: string, values: Values, grep: string) {
  const server = spawn(
    process.execPath,
    [CLI, 'test-server', '-c', CONFIG, '--host', '127.0.0.1'],
    { cwd: REPO_ROOT, env: suiteEnvironment(out, values) },
  );
  const closed = new Promise((done) => server.once('exit', done));
  try {
    const address = await new Promise<string>((found, failed) => {
      let printed = '';
      server.stdout.on('data', (chunk: Buffer) => {
        printed += chunk.toString();
        const url = /Listening on (ws:\S+)/.exec(printed)?.[1];
        if (url) found(url);
      });
      server.once('exit', () => failed(new Error(`the test server stopped: ${printed}`)));
    });
    const socket = new WebSocket(address);
    await new Promise((open, failed) => {
      socket.addEventListener('open', open);
      socket.addEventListener('error', failed);
    });
    const answers = new Map<number, (answer: { result?: { status?: string } }) => void>();
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(String(data)) as { id?: number; result?: { status?: string } };
      const answer = message.id === undefined ? undefined : answers.get(message.id);
      if (typeof answer === 'function') answer(message);
    });
    let id = 0;
    const call = (method: string, params: object) =>
      new Promise<string | undefined>((done) => {
        id += 1;
        answers.set(id, ({ result }) => done(result?.status));
        socket.send(JSON.stringify({ id, method, params }));
      });
    await call('initialize', { closeOnDisconnect: true });
    const setup = await call('runGlobalSetup', {});
    const tests = await call('runTests', { grep, trace: 'on', locations: [] });
    socket.close();
    return { setup, tests };
  } finally {
    server.kill();
    await closed;
  }
}

interface Piece {
  where: string;
  bytes: Buffer;
}

function* unpack({ where, bytes }: Piece): Generator<Piece> {
  if (bytes.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004') {
    for (const entry of new AdmZip(bytes).getEntries())
      yield* unpack({ where: `${where}!${entry.entryName}`, bytes: entry.getData() });
    return;
  }
  yield { where, bytes };
  const text = bytes.toString('utf8');
  for (const [, data] of text.matchAll(/data:application\/zip;base64,([A-Za-z0-9+/=]+)/g))
    yield* unpack({ where: `${where}#`, bytes: Buffer.from(data ?? '', 'base64') });
  // The attachments a JSON or blob report holds inside.
  for (const [, data] of text.matchAll(/"(?:body|base64)":\s*"([A-Za-z0-9+/=]+)"/g))
    yield { where: `${where}#body`, bytes: Buffer.from(data ?? '', 'base64') };
}

/** Everything a run wrote, archives and embedded data opened. */
function written(out: string): Piece[] {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });
  return files(out).flatMap((path) => [
    ...unpack({ where: relative(out, path).replace(/\\/g, '/'), bytes: readFileSync(path) }),
  ]);
}

const escaped = (text: string): string => JSON.stringify(text).slice(1, -1);
const COLOUR = new RegExp(`(?:${String.fromCharCode(27)}|\\\\u001b)\\[[0-9;]*m`, 'g');

/** Where the run holds `value`, in any form of writing it, colour codes and tags aside. */
function holding(pieces: Piece[], value: string): string[] {
  const forms = [value, escaped(value), escaped(escaped(value)), encodeURIComponent(value)];
  return pieces
    .filter(({ bytes }) => {
      const text = bytes.toString('utf8').replace(COLOUR, '');
      return forms.some((form) => text.includes(form));
    })
    .map(({ where }) => where);
}

const isMedia = ({ bytes }: Piece): boolean =>
  ['\u0089PNG', '\u00ff\u00d8\u00ff', '\u001aE\u00df\u00a3'].some((magic) =>
    bytes.toString('latin1', 0, 4).startsWith(magic),
  );

/** What an attachment shows in place of a value that identifies a person. */
const PSEUDONYM = /^anon:[0-9a-f]{12}$/;

interface StoredItem {
  name: string;
  value: string;
}

interface JsonReport {
  suites: {
    specs: {
      title: string;
      tests: { status: string; results: { status: string; attachments: { name: string }[] }[] }[];
    }[];
  }[];
}
const report = (out: string): JsonReport =>
  JSON.parse(readFileSync(join(out, 'report.json'), 'utf8')) as JsonReport;
const casesOf = (out: string) =>
  report(out).suites.flatMap((suite) =>
    suite.specs.map(({ title, tests }) => ({ title, result: tests[0]?.results[0] })),
  );
/** What the run attached to its cases, by name. */
const attached = (out: string): string[] => [
  ...new Set(casesOf(out).flatMap(({ result }) => result?.attachments.map((a) => a.name) ?? [])),
];

/** What the suite and the Allure integration attach themselves. */
const OWN = ['Allure Metadata (metadata)', 'state', 'note', 'unredacted'];

let out: string;
let values: Values;
test.beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'evidence-run-'));
  values = inventedValues();
});
test.afterEach(() => rmSync(out, { recursive: true, force: true }));

test('a run holds no value of the session it opened and none the pack hides', async () => {
  test.setTimeout(120_000);
  const run = playwright([], out, values);
  expect(run.status, run.output).toBe(1);
  expect(casesOf(out)).toHaveLength(8);
  const pieces = written(out);

  for (const [name, value] of Object.entries(values))
    expect.soft(holding(pieces, value), `${name} is still readable`).toEqual([]);
  const account = values.account.replaceAll(' ', '');
  expect(holding(pieces, account), 'the account as a number of a JSON answer').toEqual([]);
  const [first = '', bold = ''] = values.account.split(' ');
  const traces = pieces.filter(({ where }) => /trace\.trace$/.test(where));
  for (const { where, bytes } of traces)
    expect(bytes.toString('utf8').includes(`"${first} ",["B",{},"${bold}"]`), where).toBe(false);

  // The evidence is there and still reads: what looks like a hidden value but is not stays.
  // Playwright wrote the session of a context in its trace until 1.65; from 1.66 on it does not.
  const contexts = traces
    .flatMap(({ bytes }) => bytes.toString('utf8').split('\n'))
    .filter((line) => line.includes('"type":"context-options"'));
  expect(contexts.length).toBeGreaterThan(0);
  for (const line of contexts) expect(line).not.toContain('storageState');
  // The session a case attaches itself is hidden value by value.
  const states = pieces.flatMap(({ bytes }) => {
    const text = bytes.toString('utf8');
    return /^\s*\{\s*"saved":/.test(text)
      ? [JSON.parse(text) as { saved: { origins: { localStorage: StoredItem[] }[] } }]
      : [];
  });
  expect(states.length).toBeGreaterThan(0);
  for (const { saved } of states) {
    const kept = new Map(saved.origins[0]?.localStorage.map(({ name, value }) => [name, value]));
    expect([...kept.keys()].sort()).toEqual(['consent', 'profile', 'token']);
    expect(kept.get('token')).toBe('***');
    expect(JSON.parse(kept.get('profile') ?? '')).toEqual({
      email: expect.stringMatching(PSEUDONYM),
      theme: 'dark',
      auth: { access_token: '***', session_note: '***' },
    });
    expect(kept.get('consent'), 'a flag under an identity key').toMatch(PSEUDONYM);
  }
  expect(holding(pieces, '[\\"bid\\",\\"7\\"]'), 'a short value beside its key').toEqual([]);
  for (const readable of ['Your order is ready: true', 'the answer is true', 'order 1042'])
    expect(holding(pieces, readable), readable).not.toEqual([]);
  expect(holding(pieces, '***phone***')).not.toEqual([]);
  expect(holding(pieces, '***account***')).not.toEqual([]);
  // Every line of a trace is still JSON, so the trace viewer opens it.
  for (const { where, bytes } of pieces.filter((p) => /\.(?:trace|network)$/.test(p.where)))
    for (const line of bytes.toString('utf8').split('\n').filter(Boolean))
      expect(() => JSON.parse(line), where).not.toThrow();

  // These are the copies Playwright makes of a page. An update that adds one fails here: switch it
  // off in helpers/page-evidence.ts, then add it to the list.
  expect(attached(out).sort()).toEqual(
    [
      ...OWN,
      'page',
      'screenshot',
      'trace',
      'error-context',
      'account-expected.png',
      'account-actual.png',
    ].sort(),
  );
  expect(pieces.some(isMedia)).toBe(true);
  const copies = holding(pieces, PAGE_TEXT);
  expect(copies.some((where) => where.endsWith('error-context.md'))).toBe(true);
  expect(copies.some((where) => where.includes('trace.trace'))).toBe(true);
});

test('QA_PAGE_EVIDENCE=off keeps no copy of a page, in every way a case can fail', async () => {
  test.setTimeout(120_000);
  const run = playwright([], out, values, { [PAGE_EVIDENCE_ENV]: 'off', QA_TRACE: 'on' });
  expect(run.status, run.output).toBe(1);
  expect(attached(out).sort()).toEqual([...OWN, 'error-context'].sort());
  const pieces = written(out);
  expect(holding(pieces, PAGE_TEXT), 'a copy of the page').toEqual([]);
  expect(pieces.filter(isMedia).map(({ where }) => where)).toEqual([]);
  const kept = pieces.map(({ where }) => where).filter((where) => where.startsWith('results/'));
  expect(kept.filter((where) => !/\/(?:error-context\.md|\.last-run\.json)$/.test(where))).toEqual(
    [],
  );
  // The failures are still reported, and the visual check says why it did not run.
  const results = casesOf(out);
  expect(results.filter(({ result }) => result?.status === 'failed')).toHaveLength(6);
  expect(results.find(({ title }) => title.startsWith('a visual'))?.result?.status).toBe('skipped');
  for (const value of Object.values(values)) expect(holding(pieces, value)).toEqual([]);
});

test('with the page evidence off, an option that would record a page fails the case', async () => {
  test.setTimeout(60_000);
  const run = playwright(['--trace', 'on', '-g', 'a wrong value'], out, values, {
    [PAGE_EVIDENCE_ENV]: 'off',
  });
  expect(run.status).toBe(1);
  expect(run.output).toContain('QA_PAGE_EVIDENCE=off keeps no copy of a page');
  expect(holding(written(out), PAGE_TEXT)).toEqual([]);
});

test('the options of Playwright that may keep a copy of a page are the ones the setting turns off', () => {
  const types = readFileSync(
    join(REPO_ROOT, 'node_modules', 'playwright', 'types', 'test.d.ts'),
    'utf8',
  );
  const body = /export interface PlaywrightWorkerOptions \{\n([\s\S]*?)\n\}/.exec(types)?.[1] ?? '';
  const options = [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1]);
  // A new option fails here: decide whether it records the page (helpers/page-evidence.ts).
  expect(options.sort()).toEqual(
    [
      'browserName',
      'channel',
      'connectOptions',
      'defaultBrowserType',
      'headless',
      'launchOptions',
      'reuseContext',
      'screenshot',
      'trace',
      'video',
    ].sort(),
  );
});

test('a run that would drop the redaction stops before any case, however it is asked', () => {
  test.setTimeout(120_000);
  const asked: [string[], NodeJS.ProcessEnv][] = [
    [['--reporter=json'], {}],
    [['--reporter', 'null'], {}],
    [['--add-reporter', 'json'], {}],
    [[], { PW_TEST_REPORTER: 'json' }],
  ];
  for (const [args, env] of asked) {
    const run = playwright(args, out, values, env);
    const how = JSON.stringify([args, env]);
    expect(run.status, how).toBe(1);
    expect(run.output, how).toContain('QA_JSON_REPORT');
    expect(run.output, how).not.toContain('Another page');
    for (const value of Object.values(values)) {
      expect(run.output, how).not.toContain(value);
      expect(existsSync(out) ? holding(written(out), value) : [], how).toEqual([]);
    }
  }
});

test('a run whose evidence cannot be redacted fails, though every case passed, and loses the file', () => {
  const out = mkdtempSync(join(tmpdir(), 'qa-evidence-'));
  const run = playwright(['-g', 'nothing can read'], out, inventedValues(), {
    EVIDENCE_UNREADABLE: '1',
  });
  expect(run.output).toContain('1 passed');
  expect(run.output).toMatch(/could not be redacted[\s\S]+\(removed\)/);
  expect(run.status).toBe(1);
  const kept = readdirSync(out, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter(
      (file) => readFileSync(file).subarray(0, 14).toString() === 'PK\u0003\u0004 is no arch',
    );
  expect(kept).toEqual([]);
});

test('a run from the editor starts, and what it writes is redacted', async () => {
  test.setTimeout(60_000);
  const { setup, tests } = await fromTheEditor(out, values, 'a wrong value');
  expect(setup).toBe('passed');
  expect(tests, 'the case fails on purpose').toBe('failed');
  const pieces = written(out);
  expect(pieces.some(({ where }) => where.endsWith('trace.trace'))).toBe(true);
  for (const [name, value] of Object.entries(values))
    expect(holding(pieces, value), `${name} is still readable`).toEqual([]);
});

test('listing keeps working with another reporter', () => {
  test.setTimeout(60_000);
  const run = playwright(['--list', '--reporter=line'], out, values);
  expect(run.status, run.output).toBe(0);
  expect(run.output).toContain('an armed known gap');
});
