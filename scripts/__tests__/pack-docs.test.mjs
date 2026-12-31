// What the documents about each pack say, against the pack (DOC-06): a pack, a spec folder or a known
// defect added without its line in the documents is reported here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { citations } from '../cited-status.mjs';
import { REPO_ROOT } from '../lib/cli.mjs';
import { packNames } from '../lib/compose.mjs';

const read = (file) => readFileSync(join(REPO_ROOT, file), 'utf8');
const folders = (path) =>
  readdirSync(join(REPO_ROOT, path), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
const packs = packNames(REPO_ROOT).filter((pack) =>
  existsSync(join(REPO_ROOT, 'apps', pack, 'app.json')),
);

/** The names of `names` that `text` does not hold as whole words: LOCAL-1 is not in LOCAL-17. */
const missingFrom = (text, names) =>
  names.filter((name) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(text));

test('a name is missing unless the text holds it whole', () => {
  assert.deepEqual(missingFrom('LOCAL-17, `specs/cart/`', ['LOCAL-1', 'LOCAL-17']), ['LOCAL-1']);
  assert.deepEqual(missingFrom('`specs/cart/`', ['specs/cart/', 'specs/car/']), ['specs/car/']);
});

test('the README links every pack', () => {
  const links = packs.map((pack) => `apps/${pack}/README.md`);
  assert.deepEqual(missingFrom(read('README.md'), links), []);
});

test('the README of a pack names every folder of its specs', () => {
  for (const pack of packs) {
    if (!existsSync(join(REPO_ROOT, 'apps', pack, 'specs'))) continue;
    const specs = folders(`apps/${pack}/specs`).map((folder) => `specs/${folder}/`);
    assert.deepEqual(missingFrom(read(`apps/${pack}/README.md`), specs), [], pack);
  }
});

test('the skill of a pack names every tracker key its specs, baselines and documents cite', () => {
  const { tracker } = JSON.parse(read('qa-config.example.json'));
  const cited = citations(REPO_ROOT, tracker.key_pattern);
  for (const pack of packs) {
    const keys = cited.filter(({ file }) => file.startsWith(`apps/${pack}/`)).map(({ key }) => key);
    const skill = read(`.claude/skills/${pack}-ui/SKILL.md`);
    assert.deepEqual(missingFrom(skill, [...new Set(keys)]), [], pack);
  }
});
