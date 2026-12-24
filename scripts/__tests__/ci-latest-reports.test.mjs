// The reports the weekly triage summary reads (FUT-18): the latest run of `main`, or the reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DOWNLOAD_MS, fetchLatest } from '../ci-latest-reports.mjs';
import { ghClient } from '../ci-previous-vitals.mjs';

const repository = 'owner/shop';
const ciRun = (number, changes = {}) => ({
  id: 1000 + number,
  run_number: number,
  event: 'push',
  head_branch: 'main',
  head_repository: { full_name: repository },
  ...changes,
});
const outFolder = () => join(mkdtempSync(join(tmpdir(), 'latest-')), 'latest-main');

/** A `gh` with these runs, whose download writes `report`. */
function fakeGh(runs, report = 'playwright.json') {
  const downloads = [];
  const gh = (args) => {
    if (args[0] === 'api') return JSON.stringify({ workflow_runs: runs });
    downloads.push(args[2]);
    const folder = join(args.at(-1), 'reports');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, report), '{}');
    return '';
  };
  return { gh, downloads };
}

test("the latest of this repository's own runs on main is fetched, failed or not", () => {
  const { gh, downloads } = fakeGh([
    ciRun(7),
    ciRun(9, { conclusion: 'failure' }),
    ciRun(10, { event: 'schedule' }),
    ciRun(11, { event: 'pull_request' }),
    ciRun(12, { head_repository: { full_name: 'someone/shop' } }),
  ]);
  const out = outFolder();
  mkdirSync(out);
  writeFileSync(join(out, 'triage-summary.md'), 'of an earlier run');
  assert.equal(fetchLatest({ repository, out, gh }).id, 1009);
  assert.deepEqual(downloads, ['1009']);
  assert.ok(!existsSync(join(out, 'triage-summary.md')), 'nothing of an earlier run is left');
});

test('no run, no report in the artifact and no repository each give their reason', () => {
  const fetchWith = (fake, repo = repository) =>
    fetchLatest({ repository: repo, out: outFolder(), gh: fake.gh });
  assert.throws(() => fetchWith(fakeGh([])), /no finished run on main/);
  assert.throws(() => fetchWith(fakeGh([ciRun(9)], 'other.json')), /run 1009 hold no reports/);
  assert.throws(() => fetchWith(fakeGh([ciRun(9)]), ''), /GITHUB_REPOSITORY is not set/);
});

test('a download gets the time a whole run needs', () => {
  let timeout;
  const run = (command, args, options) => {
    timeout = options.timeout;
    return { status: 0, stdout: '' };
  };
  ghClient({ run, now: () => 0, searchMs: DOWNLOAD_MS, callMs: DOWNLOAD_MS })(['run']);
  assert.equal(timeout, DOWNLOAD_MS);
});
