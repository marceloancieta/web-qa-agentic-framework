#!/usr/bin/env node
/**
 * Removes app packs, the reverse of scaffold-app, in two steps, so nothing is removed before
 * someone has seen the plan:
 *
 *   npm run remove:app -- --name <pack>       prints what removing one pack removes and changes
 *   npm run examples:remove                   the same for every example pack at once
 *   ... -- --write                            removes and changes it
 *
 * A pack goes with its folder, which holds its application, and its skill. Its entries leave
 * qa-config.example.json (and qa-config.json, when the machine has one), its variables
 * .env.example, its issues the local tracker, and each Markdown table row that links into the
 * removed folders goes (scripts/lib/pack-removal.mjs). The files that still name it are listed for
 * a person to edit, since a sentence about a pack is not safe to rewrite by rule.
 *
 * An example is a pack whose app.json says `"example": true`. The names of the removed examples are
 * kept in .web-qa.json: `framework:update` does not bring them back, and `npm run lint:removed`
 * finds a file that still names one.
 *
 * A pack the core's own code or tests read (they name `apps/<pack>` or the pack as a quoted
 * string) is refused: removing it would break the gates.
 *
 * Exit codes: 0 planned or removed; 1 refused (no such pack, or the core reads it); 2 usage error.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.mjs';
import { gitEnv } from './lib/git.mjs';
import { CONFIG_FILES, examplePacks, mentions, withoutPacks } from './lib/pack-removal.mjs';
import {
  DEVELOPMENT_RECORDS,
  isUnder,
  packPaths,
  readRecord,
  RECORD_FILE,
} from './lib/product.mjs';

const NAME = /^[a-z][a-z0-9-]*$/;
/** The core: code and tests that must keep working without any particular pack. */
const CORE = ['scripts/', 'helpers/', 'fixtures/', '.claude/hooks/', 'playwright.config.ts'];
const CODE_FILE = /\.(?:ts|mts|mjs|js|json|ya?ml)$/;

/** The repository under `root` as the tracked paths and their text. */
export function trackedRepository(root) {
  const run = spawnSync('git', ['ls-files', '-z'], { cwd: root, env: gitEnv(), encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`git ls-files failed: ${run.stderr}`);
  const paths = run.stdout.split('\0').filter((path) => path && existsSync(join(root, path)));
  return { paths, read: (path) => readFileSync(join(root, path), 'utf8') };
}

/** A line that is only a comment: an example in it is not code that reads the pack. */
const COMMENT_LINE = /^\s*(?:\/\/|\/?\*|#)/;

/** The core files whose code reads the pack: it names the pack's folder or quotes its name. */
export function coreReaders({ paths, read }, pack) {
  const reads = new RegExp(`apps/${pack}/|['"\`]${pack}['"\`]`);
  return paths.filter(
    (file) =>
      isUnder(file, CORE) &&
      !file.includes('__fixtures__/') &&
      CODE_FILE.test(file) &&
      read(file)
        .split('\n')
        .some((line) => !COMMENT_LINE.test(line) && reads.test(line)),
  );
}

/** The repository after a removal, for what is still named in it. */
function after({ paths, read }, { removed, edited }) {
  return {
    paths: paths.filter((path) => !removed.includes(path)),
    read: (path) => edited.get(path) ?? read(path),
  };
}

/** Run a removal of one pack, or of the examples: `{ code, lines }`. */
export function removeApp(root, { name, examples = false, write = false }) {
  if (!examples && !NAME.test(name ?? ''))
    return { code: 2, lines: ['--name must be a pack name, such as demo-store.'] };
  if (examples && name !== undefined)
    return { code: 2, lines: ['--examples removes every example; it takes no --name.'] };
  const repository = trackedRepository(root);
  const known = examplePacks(repository);
  if (!examples && !existsSync(join(root, 'apps', name)))
    return { code: 1, lines: [`apps/${name}/ does not exist.`] };
  if (examples && known.length === 0) return { code: 0, lines: ['there is no example pack.'] };
  const packs = examples ? known : [known.find((pack) => pack.name === name) ?? { name }];
  const readers = packs.flatMap((pack) =>
    coreReaders(repository, pack.name).map((file) => `  ${pack.name}: ${file}`),
  );
  if (readers.length)
    return {
      code: 1,
      lines: ['the core reads it, so removing it would break the gates:', ...readers],
    };

  // The configuration of this machine is not tracked, and it names the packs too.
  const local = CONFIG_FILES.filter(
    (file) => !repository.paths.includes(file) && existsSync(join(root, file)),
  );
  const whole = { ...repository, paths: [...repository.paths, ...local] };
  const plan = withoutPacks(whole, packs);
  const folders = packs
    .flatMap((pack) => packPaths(pack.name))
    .filter((folder) => existsSync(join(root, folder)));
  const removedExamples = packs.filter((pack) => known.includes(pack));
  const left = [...new Set(mentions(after(repository, plan), packs).map(({ path }) => path))];
  const lines = [
    ...folders.map((folder) => `remove ${folder}`),
    ...[...plan.edited.keys()].map((file) => `edit   ${file}`),
    ...(removedExamples.length ? [`record ${RECORD_FILE}: removed examples`] : []),
  ];
  const names = packs.map((pack) => pack.name).join(', ');
  const records = left.filter((file) => isUnder(file, DEVELOPMENT_RECORDS));
  const byHand = left.filter((file) => !records.includes(file));
  if (byHand.length)
    lines.push(`Still naming ${names}, to edit by hand:`, ...byHand.map((file) => `  ${file}`));
  if (records.length)
    lines.push(
      `Records of the framework that name ${names}; keep your own instead (docs/guides/adopting.md):`,
      ...records.map((file) => `  ${file}`),
    );
  if (!write)
    return { code: 0, lines: [...lines, 'Nothing changed; run again with --write to apply.'] };
  for (const folder of folders) rmSync(join(root, folder), { recursive: true, force: true });
  for (const [file, text] of plan.edited) writeFileSync(join(root, file), text);
  if (removedExamples.length) {
    const record = readRecord(root);
    const removed = [...(record.removed ?? []), ...removedExamples];
    writeFileSync(join(root, RECORD_FILE), `${JSON.stringify({ ...record, removed }, null, 2)}\n`);
  }
  return { code: 0, lines: [...lines, `Removed ${names}. Then run npm run gates.`] };
}

function main() {
  const { values } = parseArgs({
    options: {
      name: { type: 'string' },
      examples: { type: 'boolean', default: false },
      write: { type: 'boolean', default: false },
    },
  });
  const { code, lines } = removeApp(REPO_ROOT, values);
  for (const line of lines) (code === 0 ? console.log : console.error)(`remove-app: ${line}`);
  process.exitCode = code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(`remove-app: ${error.message}`);
    process.exitCode = error.code?.startsWith('ERR_PARSE_ARGS') ? 2 : 1;
  }
}
