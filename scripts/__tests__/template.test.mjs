// The repository as a template (FUT-13): what is product, taking a later release into a copy that
// shares no history with the framework, and removing an example pack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { frameworkUpdate, isLater, isUpdated, releaseOf } from '../framework-update.mjs';
import { REPO_ROOT } from '../lib/cli.mjs';
import { gitEnv } from '../lib/git.mjs';
import {
  DEVELOPMENT_RECORDS,
  FRAMEWORK_REPOSITORY,
  isAdopterOwned,
  isUnder,
  ownManifest,
  readRecord,
  withoutFrameworkParts,
} from '../lib/product.mjs';
import {
  configWithout,
  envWithout,
  examplePacks,
  issuesWithout,
  markdownWithout,
  mentions,
  namesOf,
  withoutPacks,
} from '../lib/pack-removal.mjs';
import { coreReaders, removeApp, trackedRepository } from '../remove-app.mjs';

function git(dir, ...args) {
  const run = spawnSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
    { cwd: dir, env: gitEnv(), encoding: 'utf8' },
  );
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout;
}

/** Write `files` ({ path: text }, null removes) under `dir`. */
function write(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    const full = join(dir, path);
    if (text === null) rmSync(full, { force: true });
    else {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
  }
}

/** A new repository holding `files`, committed. */
function repoWith(files, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  git(dir, 'init', '-q', '--initial-branch=main');
  // The tests compare bytes, so line endings stay as written even where git's global
  // core.autocrlf (Windows) would turn them into CRLF in the working tree.
  git(dir, 'config', 'core.autocrlf', 'false');
  write(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'initial');
  return dir;
}

const commitAll = (dir, message) => {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', message);
};

test('product, development records and adopter-owned paths are told apart', () => {
  for (const path of ['docs/backlog.md', 'CHANGELOG.md', 'docs/adr/0001-x.md', 'CONTRIBUTING.md'])
    assert.ok(isUnder(path, DEVELOPMENT_RECORDS), path);
  for (const path of ['docs/backlogs.md', 'docs/adrx.md', 'AGENTS.md', 'docs/guides/adopting.md'])
    assert.ok(!isUnder(path, DEVELOPMENT_RECORDS), path);
  assert.ok(isAdopterOwned('apps/shop/app.json'));
  assert.ok(isAdopterOwned('.claude/skills/shop-ui/SKILL.md'));
  assert.ok(!isAdopterOwned('.claude/skills/qa-run/SKILL.md'));
  assert.ok(!isAdopterOwned('apps.md'));
  assert.ok(isUpdated('scripts/lib/tags.mjs'));
  assert.ok(!isUpdated('docs/backlog.md'));
  assert.ok(!isUpdated('apps/shop/specs/a.spec.ts'));
  // The source of the package stays with the framework; a package of the project's own does not.
  assert.ok(!isUpdated('packages/create-web-qa/index.mjs'));
  assert.ok(!isUpdated('README.md') && isUpdated('docs/README.md'));
  assert.ok(!isUpdated('.github/workflows/publish.yml') && isUpdated('.github/workflows/ci.yml'));
  assert.ok(isUpdated('packages/create-web-qa-tools/index.mjs'));
});

test('releases are v<x.y.z> tags compared by number', () => {
  assert.deepEqual(releaseOf('v0.10.2'), [0, 10, 2]);
  assert.equal(releaseOf('0.1.0'), null);
  assert.equal(releaseOf('v0.1'), null);
  assert.ok(isLater('v0.10.0', 'v0.9.9'));
  assert.ok(isLater('v1.0.0', 'v0.99.0'));
  assert.ok(!isLater('v0.2.0', 'v0.2.0'));
  assert.ok(!isLater('v0.1.9', 'v0.2.0'));
});

/**
 * The framework at v0.1.0 and v0.2.0, and a copy made from v0.1.0 with GitHub's "Use this
 * template": the same files in a history of its own, then changed by the project.
 */
function upstreamAndCopy() {
  const v1 = {
    'scripts/lib/a.mjs': 'export const a = 1;\n',
    'scripts/lib/b.mjs': 'line one\nline two\nline three\n',
    'scripts/old.mjs': 'export const old = true;\n',
    'docs/backlog.md': '# Backlog v1\n',
    'apps/shop/app.json': '{ "name": "shop" }\n',
  };
  const upstream = repoWith(v1, 'framework-');
  git(upstream, 'tag', 'v0.1.0');
  write(upstream, {
    'scripts/lib/a.mjs': 'export const a = 2;\n',
    'scripts/lib/b.mjs': 'line one\nline two\nline three, improved\n',
    'scripts/lib/c.mjs': 'export const c = 3;\n',
    'scripts/old.mjs': null,
    'docs/backlog.md': '# Backlog v2\n',
    'docs/adr/0002-new.md': '# A decision\n',
    'apps/shop/app.json': '{ "name": "shop", "version": "2" }\n',
  });
  commitAll(upstream, 'v0.2.0');
  git(upstream, 'tag', 'v0.2.0');
  const copy = repoWith(v1, 'copy-');
  write(copy, {
    'scripts/lib/b.mjs': 'line one, ours\nline two\nline three\n',
    'apps/shop/app.json': '{ "name": "our-shop" }\n',
  });
  commitAll(copy, 'our changes');
  return { upstream, copy };
}

test('an update plans the product changes between two releases and writes nothing', () => {
  const { upstream, copy } = upstreamAndCopy();
  const { code, lines } = frameworkUpdate(copy, {
    to: 'v0.2.0',
    from: 'v0.1.0',
    repository: upstream,
  });
  assert.equal(code, 0, lines.join('\n'));
  assert.deepEqual(lines.slice(0, 5), [
    'v0.1.0 -> v0.2.0: 4 product file(s) change',
    '  M scripts/lib/a.mjs',
    '  M scripts/lib/b.mjs',
    '  A scripts/lib/c.mjs',
    '  D scripts/old.mjs',
  ]);
  assert.equal(readFileSync(join(copy, 'scripts/lib/a.mjs'), 'utf8'), 'export const a = 1;\n');
  assert.equal(git(copy, 'status', '--porcelain'), '');
});

test('an update applies the product changes, keeps the project changes and records the release', () => {
  const { upstream, copy } = upstreamAndCopy();
  const { code, lines } = frameworkUpdate(copy, {
    to: 'v0.2.0',
    from: 'v0.1.0',
    repository: upstream,
    write: true,
  });
  assert.equal(code, 0, lines.join('\n'));
  const read = (path) => readFileSync(join(copy, path), 'utf8');
  assert.equal(read('scripts/lib/a.mjs'), 'export const a = 2;\n');
  // A three-way merge: the framework's change and the project's own, on other lines, both stay.
  assert.equal(read('scripts/lib/b.mjs'), 'line one, ours\nline two\nline three, improved\n');
  assert.equal(read('scripts/lib/c.mjs'), 'export const c = 3;\n');
  assert.ok(!existsSync(join(copy, 'scripts/old.mjs')));
  // Development records and the packs are never taken.
  assert.equal(read('docs/backlog.md'), '# Backlog v1\n');
  assert.ok(!existsSync(join(copy, 'docs/adr/0002-new.md')));
  assert.equal(read('apps/shop/app.json'), '{ "name": "our-shop" }\n');
  assert.deepEqual(readRecord(copy), { repository: upstream, release: 'v0.2.0' });
  assert.match(lines.at(-1), /Applied; the changes are staged\. Then run npm run gates\./);
  // The next update starts from the recorded release.
  commitAll(copy, 'framework v0.2.0');
  const again = frameworkUpdate(copy, { to: 'v0.2.0' });
  assert.equal(again.code, 1);
  assert.match(again.lines[0], /v0\.2\.0 is not later than v0\.2\.0/);
});

/**
 * The framework at v0.4.0 and v0.5.0, and the project `npm create web-qa@0.4.0` made: without the
 * package's source and the records, under its own name, with its documents linked to the records the
 * way that release wrote them (a link inside a link, FUT-22).
 */
function upstreamAndGenerated() {
  const manifest = (version, extra = {}) =>
    `${JSON.stringify({ name: 'framework', version, ...extra }, null, 2)}\n`;
  const lock = (version, a, name = 'framework') =>
    `${JSON.stringify({ name, version, packages: { '': { name, version }, 'node_modules/a': { version: a } } }, null, 2)}\n`;
  const guide = '# Guide\n\nSee [`docs/backlog.md`](backlog.md) and [adr](adr/0001-a.md).\n';
  const upstream = repoWith(
    {
      'package.json': manifest('0.4.0'),
      'package-lock.json': lock('0.4.0', '1.0.0'),
      'packages/create-web-qa/package.json': manifest('0.4.0'),
      'scripts/__tests__/create-package.test.mjs': 'import "../../packages/create-web-qa/i.mjs";\n',
      'docs/guide.md': guide,
      'docs/backlog.md': '# Backlog\n',
    },
    'framework-',
  );
  git(upstream, 'tag', 'v0.4.0');
  write(upstream, {
    'package.json': manifest('0.5.0', { scripts: { gates: 'new' } }),
    'package-lock.json': lock('0.5.0', '1.1.0'),
    'packages/create-web-qa/package.json': manifest('0.5.0'),
    'packages/create-web-qa/__tests__/create-package.test.mjs': 'import "../i.mjs";\n',
    'scripts/__tests__/create-package.test.mjs': null,
    'docs/guide.md': `${guide}\nNew, with [a decision](adr/0002-b.md).\n`,
  });
  commitAll(upstream, 'v0.5.0');
  git(upstream, 'tag', 'v0.5.0');
  const at = (path) => `${FRAMEWORK_REPOSITORY}/blob/v0.4.0/${path}`;
  const project = repoWith(
    {
      'package.json': manifest('0.0.0').replace('framework', 'shop-qa'),
      'package-lock.json': lock('0.0.0', '1.0.0', 'shop-qa'),
      'scripts/__tests__/create-package.test.mjs': 'import "../../packages/create-web-qa/i.mjs";\n',
      'docs/guide.md': `# Guide\n\nSee [[docs/backlog.md](${at('docs/backlog.md')})](${at('docs/backlog.md')}) and [adr](${at('docs/adr/0001-a.md')}).\n`,
      '.web-qa.json': `${JSON.stringify({ repository: upstream, release: 'v0.4.0' })}\n`,
    },
    'generated-',
  );
  return { project };
}

test('a generated project takes a release without a conflict over its name, links or the package', () => {
  const { project } = upstreamAndGenerated();
  const { code, lines } = frameworkUpdate(project, { to: 'v0.5.0', write: true });
  assert.equal(code, 0, lines.join('\n'));
  assert.deepEqual(lines.slice(1, -1), [
    '  M docs/guide.md',
    '  M package-lock.json',
    '  M package.json',
    '  D scripts/__tests__/create-package.test.mjs',
  ]);
  const read = (path) => readFileSync(join(project, path), 'utf8');
  assert.deepEqual(JSON.parse(read('package.json')), {
    name: 'shop-qa',
    version: '0.0.0',
    scripts: { gates: 'new' },
  });
  const lock = JSON.parse(read('package-lock.json'));
  assert.deepEqual(lock.packages, {
    '': { name: 'shop-qa', version: '0.0.0' },
    'node_modules/a': { version: '1.1.0' },
  });
  // The suite of a package the project does not have is gone, and nothing of the package came.
  assert.ok(!existsSync(join(project, 'scripts/__tests__/create-package.test.mjs')));
  assert.ok(!existsSync(join(project, 'packages')));
  const at = (path) => `${FRAMEWORK_REPOSITORY}/blob/v0.5.0/${path}`;
  assert.equal(
    read('docs/guide.md'),
    `# Guide\n\nSee [\`docs/backlog.md\`](${at('docs/backlog.md')}) and [adr](${at('docs/adr/0001-a.md')}).\n` +
      `\nNew, with [a decision](${at('docs/adr/0002-b.md')}).\n`,
  );
});

test('a change to the same lines is left as a conflict to resolve', () => {
  const { upstream, copy } = upstreamAndCopy();
  write(copy, { 'scripts/lib/a.mjs': 'export const a = 100;\n' });
  commitAll(copy, 'our a');
  const { code, lines } = frameworkUpdate(copy, {
    to: 'v0.2.0',
    from: 'v0.1.0',
    repository: upstream,
    write: true,
  });
  assert.equal(code, 1);
  assert.ok(lines.includes('  scripts/lib/a.mjs'), lines.join('\n'));
  assert.match(readFileSync(join(copy, 'scripts/lib/a.mjs'), 'utf8'), /^<<<<<<< /m);
});

test('an update is refused without a release to start from, on a dirty tree or for an unknown tag', () => {
  const { upstream, copy } = upstreamAndCopy();
  assert.equal(frameworkUpdate(copy, { to: '0.2.0', from: 'v0.1.0' }).code, 2);
  assert.match(frameworkUpdate(copy, { to: 'v0.2.0' }).lines[0], /no release to update from/);
  write(copy, { 'scripts/lib/a.mjs': 'dirty\n' });
  assert.match(
    frameworkUpdate(copy, { to: 'v0.2.0', from: 'v0.1.0', repository: upstream }).lines[0],
    /uncommitted changes/,
  );
  git(copy, 'checkout', '--', '.');
  assert.throws(
    () => frameworkUpdate(copy, { to: 'v0.3.0', from: 'v0.1.0', repository: upstream }),
    /cannot fetch v0\.1\.0 and v0\.3\.0/,
  );
});

/** The framework at v0.5.0 and v0.6.0 with example packs, each change of the release naming one. */
function upstreamWithExamples() {
  const config = (packs, extra) =>
    `${JSON.stringify({ project: { name: 'framework' }, app: { environments: { ci: { packs } } }, ...extra }, null, 2)}\n`;
  const manifest = (version, scripts) =>
    `${JSON.stringify({ name: 'framework', version, author: 'Someone', description: 'It', scripts }, null, 2)}\n`;
  const pack = (name) => ({
    [`apps/${name}/app.json`]: `${JSON.stringify({ name, title: `The ${name}`, example: true })}\n`,
  });
  const ci = (step) =>
    `jobs:\n  gates: ${step}\n  # framework-only:begin\n  new-project: ${step}\n  # framework-only:end\n`;
  const upstream = repoWith(
    {
      ...pack('blog'),
      'package.json': manifest('0.5.0', { gates: 'x', 'create:pack': 'y' }),
      'qa-config.example.json': config({ blog: {} }),
      '.env.example': 'QA_ENV=local\n\nBLOG_USER=\n',
      'CLAUDE.md': '| Skill |\n|---|\n| [blog](.claude/skills/blog-ui/SKILL.md) |\n',
      'ci.yml': ci('one'),
      'README.md': '# Framework\n',
    },
    'framework-',
  );
  git(upstream, 'tag', 'v0.5.0');
  write(upstream, {
    ...pack('blog'),
    ...pack('wiki'),
    'package.json': manifest('0.6.0', { gates: 'x2', 'create:pack': 'y2' }),
    'qa-config.example.json': config({ blog: { ci: {} }, wiki: {} }, { reporting: {} }),
    '.env.example': 'QA_ENV=local\n\nBLOG_USER=\nBLOG_PASSWORD=\n\nQA_NEW=\n',
    'CLAUDE.md':
      '| Skill |\n|---|\n| [blog](.claude/skills/blog-ui/SKILL.md) |\n| [wiki](.claude/skills/wiki-ui/SKILL.md) |\n\nNew.\n',
    'ci.yml': ci('two'),
    'README.md': '# Framework, better\n',
  });
  commitAll(upstream, 'v0.6.0');
  git(upstream, 'tag', 'v0.6.0');
  return upstream;
}

test('an update brings back neither the examples nor what serves the framework alone', () => {
  const upstream = upstreamWithExamples();
  const blog = { name: 'blog', title: 'The blog' };
  // On record, or only gone from apps/, as after the remove:app of v0.4.0 or a removal by hand.
  for (const removed of [[blog], undefined]) {
    const project = repoWith(
      {
        'package.json': `${JSON.stringify({ name: 'mine', version: '1.2.3', scripts: { gates: 'x' } }, null, 2)}\n`,
        'qa-config.example.json': `{\n  "project": {\n    "name": "mine"\n  },\n  "app": {\n    "environments": {\n      "ci": {\n        "packs": {}\n      }\n    }\n  }\n}\n`,
        '.env.example': 'QA_ENV=local\n',
        'CLAUDE.md': '| Skill |\n|---|\n',
        'ci.yml': 'jobs:\n  gates: one\n',
        'README.md': '# Mine\n',
        'docs/a.md': `[adr](${FRAMEWORK_REPOSITORY}/blob/v0.5.0/docs/adr/README.md)\n`,
        '.web-qa.json': `${JSON.stringify({ repository: upstream, release: 'v0.5.0', removed })}\n`,
      },
      'without-',
    );
    const { code, lines } = frameworkUpdate(project, { to: 'v0.6.0', write: true });
    assert.equal(code, 0, lines.join('\n'));
    const read = (path) => readFileSync(join(project, path), 'utf8');
    assert.deepEqual(JSON.parse(read('package.json')), {
      name: 'mine',
      version: '1.2.3',
      scripts: { gates: 'x2' },
    });
    const config = JSON.parse(read('qa-config.example.json'));
    assert.equal(config.project.name, 'mine');
    assert.deepEqual(config.app.environments.ci.packs, {});
    assert.deepEqual(config.reporting, {}, 'the rest of the release is taken');
    assert.equal(read('.env.example'), 'QA_ENV=local\n\nQA_NEW=\n');
    assert.equal(read('CLAUDE.md'), '| Skill |\n|---|\n\nNew.\n');
    assert.equal(read('ci.yml'), 'jobs:\n  gates: two\n');
    assert.equal(read('README.md'), '# Mine\n');
    assert.ok(!existsSync(join(project, 'apps')));
    // An example the release adds is left out too, and checked for from now on.
    assert.deepEqual(
      readRecord(project).removed.map(({ name }) => name),
      ['blog', 'wiki'],
    );
  }
});

test('a pack is read by the core when code or a test names its folder or quotes its name', () => {
  const root = repoWith(
    {
      'apps/shop/app.json': '{}\n',
      'apps/blog/app.json': '{}\n',
      'scripts/__tests__/x.test.mjs': "const pack = 'shop';\n",
      'scripts/lib/y.mjs': '// QA_BLOG_BASE_URL for the pack "blog"\nexport const y = 1;\n',
      'scripts/__fixtures__/z/apps/blog/a.md': "'blog'\n",
      'docs/guide.md': 'see apps/blog/README.md\n',
    },
    'readers-',
  );
  const repository = trackedRepository(root);
  assert.deepEqual(coreReaders(repository, 'shop'), ['scripts/__tests__/x.test.mjs']);
  // A comment, a fixture and the docs do not make the core depend on a pack.
  assert.deepEqual(coreReaders(repository, 'blog'), []);
});

// FUT-23: the examples can go because nothing outside them names one, in what a project receives.
test('without the examples, no file of the product names one, and the core reads none', () => {
  const { paths, read } = trackedRepository(REPO_ROOT);
  const product = { paths: paths.filter((path) => isUpdated(path) || isAdopterOwned(path)), read };
  const examples = examplePacks(product);
  for (const { name } of examples) assert.deepEqual(coreReaders(product, name), [], name);
  const { removed, edited } = withoutPacks(product, examples);
  const left = {
    paths: product.paths.filter((path) => !removed.includes(path)),
    read: (path) => edited.get(path) ?? read(path),
  };
  assert.deepEqual(mentions(left, examples), []);
});

test('a pack is found by its name in any form and by its title, never inside another word', () => {
  const names = namesOf([{ name: 'my-blog', title: 'The Daily Blog' }, { name: 'tree' }]);
  for (const text of [
    'my-blog',
    'MY_BLOG_USER',
    'QA_MY_BLOG_BASE_URL',
    'My Blog',
    'the daily  blog',
    'tree-scan',
    'TREE_X',
  ])
    assert.match(text, names);
  for (const text of ['street', 'trees', 'my-blogs', 'a daily blog'])
    assert.doesNotMatch(text, names);
  const repository = {
    paths: ['LICENSE', 'a.md', 'docs/tree/b.md', '.web-qa.json', 'c.bin'],
    read: (path) => ({ 'a.md': 'one\nthe tree\n', 'c.bin': 'tree\0' })[path] ?? 'tree\n',
  };
  assert.deepEqual(
    mentions(repository, [{ name: 'tree' }]).map(({ path, line }) => `${path}:${line}`),
    ['a.md:2', 'docs/tree/b.md:0'],
  );
  assert.deepEqual(mentions(repository, []), []);
});

test('the variables of a pack go with their comment, and a paragraph that holds others stays', () => {
  const text = [
    '# The environment.\nQA_ENV=local',
    '# The blog.\nMY_BLOG_USER=\n# MY_BLOG_PASSWORD=',
    '# QA_MY_BLOG_BASE_URL=',
    '# Shared.\nMY_BLOG_KEY=\nOTHER_KEY=',
    '# Ours.\nMY_BLOGGER_USER=\n',
  ].join('\n\n');
  assert.equal(
    envWithout(text, ['my-blog']),
    [
      '# The environment.\nQA_ENV=local',
      '# Shared.\nMY_BLOG_KEY=\nOTHER_KEY=',
      '# Ours.\nMY_BLOGGER_USER=\n',
    ].join('\n\n'),
  );
  assert.equal(envWithout(text, ['none']), text);
});

test("a removed pack's issues go, by name or because only it cites them; the project's stay", () => {
  const tracker = {
    next: 9,
    issues: {
      'L-1': { title: 'The blog is slow' },
      'L-2': { title: 'A field has no label' },
      'L-3': { title: 'Cited by both' },
      'L-4': { title: 'Ours, cited by nobody yet' },
    },
  };
  const names = namesOf([{ name: 'blog' }]);
  const cited = { citedByRemoved: new Set(['L-2', 'L-3']), citedByKept: new Set(['L-3']) };
  const left = issuesWithout(tracker, { names, ...cited });
  assert.deepEqual(Object.keys(left.issues), ['L-3', 'L-4']);
  assert.equal(left.next, 9, 'a key is never used twice');
  const none = issuesWithout(
    { next: 3, issues: { 'L-1': { title: 'blog' } } },
    { names, citedByRemoved: new Set(), citedByKept: new Set() },
  );
  assert.deepEqual(none, { next: 1, issues: {} });
});

test('a new project has neither the marked parts nor who wrote the framework', () => {
  const text =
    'a\n  # framework-only:begin\n  b\n  # framework-only:end\nc\n<!-- framework-only:begin -->\n\nd\n\n<!-- framework-only:end -->\ne\n';
  assert.equal(withoutFrameworkParts(text), 'a\nc\ne\n');
  const between = 'a\n\n# framework-only:begin\nb\n# framework-only:end\n\nc\n';
  assert.equal(withoutFrameworkParts(between), 'a\n\nc\n');
  assert.deepEqual(
    ownManifest(
      {
        name: 'f',
        version: '1.0.0',
        author: 'A',
        description: 'D',
        license: 'L',
        scripts: { gates: 'g', 'create:pack': 'p' },
      },
      { name: 'mine', version: '0.0.0' },
    ),
    { name: 'mine', version: '0.0.0', license: 'L', scripts: { gates: 'g' } },
  );
});

test('the pack leaves qa-config and its table rows', () => {
  // Written by hand: what stays keeps its layout, lists on one line included.
  const config = `{
  "app": {
    "environments": {
      "local": {
        "projects": ["desktop", "phone"],
        "packs": {
          "shop": { "ci": { "lanes": ["a11y"] } },
          "blog": { "title": "a \\"}\\" b", "shop": [1, 2] }
        }
      },
      "ci": {
        "packs": {
          "blog": {}
        }
      }
    }
  },
  "blog": { "packs": {} }
}
`;
  assert.equal(
    configWithout(config, ['blog']),
    config.replace(/,\n {10}"blog": .*/, '').replace(/\{\n {10}"blog": \{\}\n {8}\}/, '{}'),
  );
  assert.equal(
    configWithout(config, ['shop']),
    config.replace(/ {10}"shop": .*\n/, ''),
    'a member called like the pack elsewhere stays',
  );
  assert.equal(configWithout(config, ['none']), config);
  assert.throws(() => configWithout('{ "app": ', ['blog']), SyntaxError);
  const markdown =
    '| Pack | Is |\n|---|---|\n| [shop](apps/shop/README.md) | a |\n| [blog](apps/blog/README.md) | b |\nThe blog in apps/blog/ prose stays.\n';
  assert.equal(
    markdownWithout(markdown, ['apps/blog/', '.claude/skills/blog-ui/']),
    '| Pack | Is |\n|---|---|\n| [shop](apps/shop/README.md) | a |\nThe blog in apps/blog/ prose stays.\n',
  );
  assert.equal(markdownWithout(markdown, ['apps/none/']), markdown);
});

test('removing a pack plans first, then removes it, edits its entries and lists the rest', () => {
  const root = repoWith(
    {
      'apps/shop/app.json': '{}\n',
      'apps/blog/app.json': '{}\n',
      '.claude/skills/blog-ui/SKILL.md': '# Blog\n',
      'qa-config.example.json': `${JSON.stringify({ app: { environments: { local: { packs: { shop: {}, blog: {} } } } } }, null, 2)}\n`,
      'README.md':
        '| Pack |\n|---|\n| [shop](apps/shop/README.md) |\n| [blog](apps/blog/README.md) |\n',
      '.env.example': 'QA_ENV=local\n\nBLOG_PASSWORD=\n',
      'docs/guide.md': 'The blog.\n',
      'docs/adr/0001-a.md': 'About the blog.\n',
    },
    'remove-',
  );
  const plan = removeApp(root, { name: 'blog' });
  assert.equal(plan.code, 0);
  assert.deepEqual(plan.lines, [
    'remove apps/blog/',
    'remove .claude/skills/blog-ui/',
    'edit   qa-config.example.json',
    'edit   .env.example',
    'edit   README.md',
    'Still naming blog, to edit by hand:',
    '  docs/guide.md',
    'Records of the framework that name blog; keep your own instead (docs/guides/adopting.md):',
    '  docs/adr/0001-a.md',
    'Nothing changed; run again with --write to apply.',
  ]);
  assert.ok(existsSync(join(root, 'apps/blog')));
  const done = removeApp(root, { name: 'blog', write: true });
  assert.equal(done.code, 0);
  assert.ok(!existsSync(join(root, 'apps/blog')));
  assert.ok(!existsSync(join(root, '.claude/skills/blog-ui')));
  assert.ok(existsSync(join(root, 'apps/shop/app.json')));
  assert.doesNotMatch(readFileSync(join(root, 'README.md'), 'utf8'), /blog/);
  assert.deepEqual(
    JSON.parse(readFileSync(join(root, 'qa-config.example.json'), 'utf8')).app.environments.local
      .packs,
    { shop: {} },
  );
  assert.equal(removeApp(root, { name: 'blog' }).code, 1);
  assert.equal(removeApp(root, { name: 'Blog!' }).code, 2);
});

test('the examples go together, and their names stay on record', () => {
  const pack = (name, example) => `${JSON.stringify({ name, title: `The ${name}`, ...example })}\n`;
  const root = repoWith(
    {
      'apps/shop/app.json': pack('shop'),
      'apps/blog/app.json': pack('blog', { example: true }),
      'apps/wiki/app.json': pack('wiki', { example: true }),
      '.web-qa.json': '{"release":"v0.5.0"}\n',
    },
    'examples-',
  );
  assert.equal(removeApp(root, { examples: true, name: 'blog' }).code, 2);
  const { code } = removeApp(root, { examples: true, write: true });
  assert.equal(code, 0);
  assert.ok(existsSync(join(root, 'apps/shop')));
  assert.ok(!existsSync(join(root, 'apps/blog')) && !existsSync(join(root, 'apps/wiki')));
  assert.deepEqual(readRecord(root), {
    release: 'v0.5.0',
    removed: [
      { name: 'blog', title: 'The blog' },
      { name: 'wiki', title: 'The wiki' },
    ],
  });
  const again = removeApp(root, { examples: true, write: true });
  assert.deepEqual(again, { code: 0, lines: ['there is no example pack.'] });
  // A pack of the project's own leaves no record: its name is the project's to use.
  removeApp(root, { name: 'shop', write: true });
  assert.equal(readRecord(root).removed.length, 2);
});
