import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/cli.mjs';
import {
  accountId,
  create,
  holdAccount,
  leftoverSettings,
  leftoverText,
  pendingFile,
  pendingOf,
  recordPending,
  STALE_MS,
} from '../lib/setting-holds.mjs';

const HOLDER = join(REPO_ROOT, 'scripts', '__fixtures__', 'setting-holds', 'holder.mjs');
const USER = 'ana.garcia@example.test';
const account = accountId('http://shop.test/app', USER);
const where = { environment: 'shared', pack: 'shop' };

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'setting-holds-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

/** Start another process on the account; resolves with what it says first. */
async function holder(t, dir) {
  const child = spawn(process.execPath, [HOLDER, dir, account], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill('SIGKILL'));
  // One that ends without a word fails the test; waiting for its line would never end.
  const silent = once(child, 'close').then(([code]) => {
    throw new Error(`the holder ended with code ${code} and said nothing`);
  });
  const [line] = await Promise.race([once(child.stdout, 'data'), silent]);
  return { child, said: JSON.parse(String(line)) };
}

async function kill(child) {
  child.kill('SIGKILL');
  if (child.exitCode === null && child.signalCode === null) await once(child, 'exit');
}

const record = (hold, changes = {}) => ({
  ...where,
  role: 'user',
  setting: 'theme',
  by: 'TC-X-01',
  token: hold.token,
  ...changes,
});

test('an account has one name whatever the path, and another on another origin', () => {
  assert.equal(accountId('http://shop.test', ' Ana.Garcia@example.test'), account);
  assert.notEqual(accountId('http://shop.test:8080', USER), account);
  assert.notEqual(accountId('http://shop.test', 'other@example.test'), account);
});

test('of two processes on one account the second is refused with who holds it', async (t) => {
  const dir = folder(t);
  const first = await holder(t, dir);
  assert.deepEqual(first.said, { held: true });
  const second = await holder(t, dir);
  assert.match(
    second.said.refusal,
    new RegExp(
      `"case of ${first.child.pid}" \\(process ${first.child.pid}, since .*changing settings`,
    ),
  );
  assert.match(holdAccount(dir, account, 'here').refusal, /changing settings of this account now/);
  const other = holdAccount(dir, accountId('http://shop.test', 'other'), 'here');
  assert.equal(other.refusal, undefined, 'another account is free');
  other.release();
});

test('of many processes that start at once exactly one gets the account, stale lock or not', async (t) => {
  for (const stale of [false, true]) {
    const dir = folder(t);
    if (stale) await kill((await holder(t, dir)).child);
    const all = await Promise.all(Array.from({ length: 6 }, () => holder(t, dir)));
    assert.equal(all.filter((one) => one.said.held).length, 1, `stale: ${stale}`);
  }
});

test('a name being removed is asked for again; one that stays refused is an error', () => {
  const answers = (...codes) => {
    let calls = 0;
    const write = () => {
      const code = codes[Math.min(calls++, codes.length - 1)];
      if (code) throw Object.assign(new Error(code), { code });
    };
    return { write, calls: () => calls };
  };
  const removed = answers('EPERM', 'EPERM', null);
  assert.equal(create('x.lock', '', removed.write), true);
  assert.equal(removed.calls(), 3);
  assert.equal(create('x.lock', '', answers('EPERM', 'EEXIST').write), false);
  assert.throws(() => create('x.lock', '', answers('EPERM').write), { code: 'EPERM' });
  const full = answers('ENOSPC');
  assert.throws(() => create('x.lock', '', full.write), { code: 'ENOSPC' });
  assert.equal(full.calls(), 1);
});

test('a killed process frees the account at once and leaves the setting on record', async (t) => {
  const dir = folder(t);
  const { child } = await holder(t, dir);
  assert.deepEqual(leftoverSettings(dir, where), [], 'a run that is still going leaves nothing');
  await kill(child);

  const [left, ...more] = leftoverSettings(dir, where);
  assert.equal(more.length, 0);
  assert.match(
    leftoverText(left),
    new RegExp(
      `^"theme" of the user account, changed by "case of ${child.pid}" on .* and not put back`,
    ),
  );
  assert.ok(leftoverText(left).endsWith(`then delete ${left.file}`));
  assert.deepEqual(leftoverSettings(dir, { ...where, pack: 'other' }), []);
  assert.deepEqual(leftoverSettings(dir, { ...where, environment: 'other' }), []);

  const next = holdAccount(dir, account, 'next');
  assert.equal(next.refusal, undefined);
  assert.equal(leftoverSettings(dir, where).length, 1, 'holding the account does not hide it');
  assert.equal(pendingOf(dir, account, 'theme').token, left.token);
  next.release();
});

test('a lock whose time stopped is stale even when its process id is in use; a moving one is not', (t) => {
  const dir = folder(t);
  const first = holdAccount(dir, account, 'first');
  const file = join(dir, `${account}.lock`);
  const at = (ago) => utimesSync(file, new Date(Date.now() - ago), new Date(Date.now() - ago));
  at(STALE_MS - 10_000);
  assert.match(holdAccount(dir, account, 'second').refusal, /"first"/);
  at(STALE_MS + 10_000);
  const second = holdAccount(dir, account, 'second');
  assert.equal(second.refusal, undefined);
  first.release();
  assert.ok(existsSync(file), "the first one does not remove the second one's lock");
  second.release();
  assert.equal(existsSync(file), false);
});

test('a lock cut off while it was written holds until its time stops', (t) => {
  const dir = folder(t);
  const file = join(dir, `${account}.lock`);
  writeFileSync(file, '{"tok');
  assert.match(holdAccount(dir, account, 'next').refusal, /^another process is changing/);
  utimesSync(file, new Date(0), new Date(0));
  const next = holdAccount(dir, account, 'next');
  assert.equal(next.refusal, undefined);
  next.release();
});

test('a takeover cut off half way is refused with the file to delete', (t) => {
  const dir = folder(t);
  const file = join(dir, `${account}.lock`);
  writeFileSync(file, '{}');
  utimesSync(file, new Date(0), new Date(0));
  writeFileSync(`${file}.takeover`, '');
  const { refusal } = holdAccount(dir, account, 'next');
  assert.ok(refusal.endsWith(`delete ${file}.takeover`), refusal);
});

test('a setting put back leaves no record, and one that cannot be read is reported', (t) => {
  const dir = folder(t);
  assert.deepEqual(leftoverSettings(join(dir, 'missing'), where), []);
  const hold = holdAccount(dir, account, 'TC-X-01');
  const restored = recordPending(dir, account, record(hold, { run: 'run-7' }));
  recordPending(dir, account, record(hold, { setting: 'Theme!' }))();
  hold.release();
  assert.match(leftoverText(leftoverSettings(dir, where)[0]), /\(run run-7\)/);
  restored();
  assert.deepEqual(leftoverSettings(dir, where), []);
  writeFileSync(pendingFile(dir, account, 'theme'), 'x');
  assert.match(leftoverText(leftoverSettings(dir, where)[0]), /cannot be read .* delete the file/);
});

test('the files name no person', (t) => {
  const dir = folder(t);
  const hold = holdAccount(dir, account, 'TC-X-01');
  recordPending(dir, account, record(hold));
  const names = readdirSync(dir);
  assert.equal(names.length, 2);
  const all = names.join('\n') + names.map((name) => readFileSync(join(dir, name), 'utf8')).join();
  assert.doesNotMatch(all, /ana|garcia|example/i);
  hold.release();
});
