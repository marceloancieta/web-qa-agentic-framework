import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import prettier from 'prettier';
import { configErrors } from '../config-check.mjs';
import { REPO_ROOT } from '../lib/cli.mjs';
import { lintDocs } from '../lint-docs.mjs';
import { lintFile as lintHarness } from '../lint-harness.mjs';
import { lintFile } from '../lint-layers.mjs';
import {
  configEntry,
  packSkill,
  planOptions,
  scaffoldFiles,
  withPackEntry,
  writeScaffold,
} from '../scaffold-app.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'scaffold-app.mjs');
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const plan = planOptions({
  name: 'book-store',
  'base-url': 'http://localhost:8080/',
  'test-id-attribute': 'data-test',
  'login-path': '/login',
});

test('the plan: checked options, a title from the name, the base URL without a trailing slash', () => {
  assert.equal(plan.title, 'Book Store');
  assert.equal(plan.baseUrl, 'http://localhost:8080');
  assert.equal(plan.version, '0.0.0');
  for (const [values, problem] of [
    [{ name: 'Book', 'base-url': 'http://x.test' }, /--name/],
    [{ name: 'book', 'base-url': 'localhost:8080' }, /--base-url/],
    [{ name: 'book', 'base-url': 'http://x.test', version: 'v 1' }, /--version/],
    [
      { name: 'book', 'base-url': 'http://x.test', 'test-id-attribute': '[data-test]' },
      /--test-id/,
    ],
    [{ name: 'book', 'base-url': 'http://x.test', 'login-path': 'login' }, /--login-path/],
  ]) {
    assert.throws(() => planOptions(values), problem);
  }
});

test('the skeleton keeps to the layers and its manifest carries the options', () => {
  const files = Object.fromEntries(scaffoldFiles(plan));
  for (const [path, content] of Object.entries(files)) {
    if (path.endsWith('.ts')) assert.deepEqual(lintFile(content, path), [], path);
  }
  const manifest = JSON.parse(files['apps/book-store/app.json']);
  assert.equal(manifest.name, 'book-store');
  assert.equal(manifest.testIdAttribute, 'data-test');
  assert.equal(manifest.login_path, '/login');
  assert.deepEqual(JSON.parse(files['apps/book-store/a11y-known.json']), []);
  assert.match(files['apps/book-store/fixtures.ts'], /cannot sign "\$\{role\}" in yet/);
});

test('the skeleton sweeps its own app maps', () => {
  const files = Object.fromEntries(scaffoldFiles(plan));
  const sweep = files['apps/book-store/specs/a11y/sweep.spec.ts'];
  assert.match(sweep, /sweepPlan\('book-store'\)/);
  assert.match(sweep, /tag: \['@regression', '@a11y-sweep'\]/);
  assert.match(sweep, /await thirdParties\.expectNoneNew\(page\)/);
  assert.match(sweep, /await a11y\.expectNoNewViolations\(page, \{ exclude: plan\.exclude \}\)/);
  assert.deepEqual(lintHarness(sweep, 'apps/book-store/specs/a11y/sweep.spec.ts'), []);
});

test('the skeleton checks its security headers from the first run', () => {
  const files = Object.fromEntries(scaffoldFiles(plan));
  const path = 'apps/book-store/specs/security/headers.spec.ts';
  const headers = files[path];
  assert.match(headers, /headerTargets\('book-store'\)/);
  assert.match(headers, /tag: \['@regression', '@security'\]/);
  assert.match(headers, /await securityHeaders\.expectNoNewGaps\(page\)/);
  assert.deepEqual(lintHarness(headers, path), []);
  assert.deepEqual(JSON.parse(files['apps/book-store/headers-known.json']), []);
  assert.deepEqual(JSON.parse(files['apps/book-store/structure-known.json']), []);
  assert.deepEqual(JSON.parse(files['apps/book-store/third-parties-known.json']), []);
});

test('the pack skill is the template example with the pack filled in', () => {
  const skill = Object.fromEntries(scaffoldFiles(plan))['.claude/skills/book-store-ui/SKILL.md'];
  assert.match(skill, /^---\nname: book-store-ui\ndescription: Facts about Book Store /);
  assert.match(skill, /^# Book Store$/m);
  assert.match(skill, /`apps\/book-store\/docs\/app-notes\.md`/);
  assert.doesNotMatch(skill, /<pack>|<application title>|```/i);
  assert.throws(() => packSkill(plan, '# A template\n\nNo example.\n'), /no ```markdown example/);
});

test('a new pack passes lint-docs with no app map, with only a map of a role, and with both', () => {
  const root = mkdtempSync(join(tmpdir(), 'scaffold-docs-'));
  writeScaffold(plan, root);
  assert.deepEqual(lintDocs(root), [], 'no map yet');
  writeFileSync(join(root, 'apps/book-store/docs/app-map.customer.json'), '{}\n');
  assert.deepEqual(lintDocs(root), [], 'only a map signed in');
  writeFileSync(join(root, 'apps/book-store/docs/app-map.json'), '{}\n');
  assert.deepEqual(lintDocs(root), [], 'the anonymous map too');
  // The skill is still read: a file it names that nothing will write is reported.
  const skill = join(root, '.claude/skills/book-store-ui/SKILL.md');
  writeFileSync(skill, `${readFileSync(skill, 'utf8')}\nSee \`apps/book-store/docs/notes.md\`.\n`);
  assert.deepEqual(
    lintDocs(root).map(({ rule, file }) => `${rule} ${file}`),
    ['broken-reference .claude/skills/book-store-ui/SKILL.md'],
  );
});

test('the qa-config entry names variables, never values, and starts read-only', () => {
  const entry = configEntry(plan)['book-store'];
  assert.equal(entry.allow_writes, false);
  assert.deepEqual(entry.actors.user, {
    account: 'existing',
    username_env: 'BOOK_STORE_USER',
    password_env: 'BOOK_STORE_PASSWORD',
  });
});

test('the entry joins the default environment of the tracked configuration, the rest untouched', () => {
  const config = (packs) =>
    `{\n  "app": {\n    "default_environment": "local",\n    "environments": {\n      "ci": { "packs": {} },\n      "local": {\n        "packs": ${packs}\n      }\n    }\n  }\n}\n`;
  const shop = '"shop": { "base_url": "http://s.test", "actors": {} }';
  for (const [packs, names] of [
    ['{}', ['book-store']],
    [`{\n          ${shop}\n        }`, ['shop', 'book-store']],
  ]) {
    const before = config(packs);
    const after = withPackEntry(before, plan);
    const { environments } = JSON.parse(after).app;
    assert.deepEqual(Object.keys(environments.local.packs), names);
    assert.deepEqual(environments.local.packs['book-store'], configEntry(plan)['book-store']);
    assert.deepEqual(environments.ci.packs, {});
    const kept = before
      .split('\n')
      .filter((line) => !line.includes('"packs": {}') || line.includes('ci'));
    for (const line of kept) assert.ok(after.includes(line), line);
  }
  const taken = config('{ "book-store": { "base_url": "http://mine.test", "actors": {} } }');
  assert.equal(withPackEntry(taken, plan), null, 'an entry is never overwritten');
  assert.equal(withPackEntry('{ broken', plan), null);
  assert.equal(withPackEntry('{}', plan), null);
});

test('writing adds the entry, formatted as the gates ask, and says so', async () => {
  const root = mkdtempSync(join(tmpdir(), 'scaffold-'));
  const file = join(root, 'qa-config.example.json');
  writeFileSync(file, readFileSync(join(REPO_ROOT, 'qa-config.example.json')));
  assert.equal(writeScaffold(plan, root).at(-1), 'qa-config.example.json');
  const text = readFileSync(file, 'utf8');
  assert.deepEqual(configErrors(JSON.parse(text), REPO_ROOT), []);
  const options = await prettier.resolveConfig(join(REPO_ROOT, 'qa-config.example.json'));
  assert.ok(await prettier.check(text, { ...options, parser: 'json' }));
});

test('writing creates every file once and never overwrites a pack', () => {
  const root = mkdtempSync(join(tmpdir(), 'scaffold-'));
  const written = writeScaffold(plan, root);
  assert.equal(written.length, scaffoldFiles(plan).length);
  assert.ok(written.every((path) => existsSync(join(root, path))));
  assert.match(readFileSync(join(root, 'apps/book-store/README.md'), 'utf8'), /# Book Store pack/);
  assert.throws(() => writeScaffold(plan, root), /already exists; a pack is never overwritten/);
});

test('an existing pack skill is never overwritten either', () => {
  const root = mkdtempSync(join(tmpdir(), 'scaffold-'));
  const skill = join(root, '.claude/skills/book-store-ui/SKILL.md');
  mkdirSync(dirname(skill), { recursive: true });
  writeFileSync(skill, 'kept\n');
  assert.throws(
    () => writeScaffold(plan, root),
    /\.claude\/skills\/book-store-ui\/SKILL\.md already exists/,
  );
  assert.equal(readFileSync(skill, 'utf8'), 'kept\n');
  assert.equal(existsSync(join(root, 'apps/book-store')), false);
});

test('the CLI plans without writing, and refuses bad options with exit 2', () => {
  // A project may have a pack of this very name, so its folder is compared, not expected missing.
  const folder = join(import.meta.dirname, '..', '..', 'apps', 'book-store');
  const before = existsSync(folder);
  const planned = run('--name', 'book-store', '--base-url', 'http://localhost:8080');
  assert.equal(planned.status, 0);
  assert.match(planned.stdout, /nothing written; add --write/);
  assert.match(planned.stdout, /apps\/book-store\/specs\/smoke\/home\.spec\.ts/);
  assert.equal(existsSync(folder), before);
  assert.equal(run('--name', 'Bad').status, 2);
});
