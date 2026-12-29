import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/cli.mjs';
import { configErrors } from '../config-check.mjs';
import { isProduction, productionWriteNote, productionWriteProblem } from '../lib/production.mjs';
import { activeEnvironment } from '../lib/qa-config.mjs';
import { evaluate, summary } from '../quality-gate.mjs';

const exception = { reason: 'one test account', allowed_by: 'the owner', expires: '2027-03-31' };
const TODAY = '2027-03-31';

test('production is a name that starts with prod, or any environment marked so', () => {
  for (const name of ['prod', 'production', 'PROD-eu', 'prod_readonly'])
    assert.equal(isProduction(name), true, name);
  for (const name of ['local', 'ci', 'preprod', 'staging', 'reproduce'])
    assert.equal(isProduction(name), false, name);
  assert.equal(isProduction('live', { production: true }), true);
  assert.equal(isProduction('prod', { production: false }), true, 'the name is never argued away');
});

test('writing in production needs a complete exception that has not expired, for declared writes', () => {
  const ask = (changes, today = TODAY) =>
    productionWriteProblem({ production: true, writes: 'declared', exception, ...changes }, today);
  assert.equal(ask({}), null, 'the last day still holds');
  assert.match(ask({}, '2027-04-01'), /expired on 2027-03-31/);
  assert.match(ask({ exception: undefined }), /has no production_exception/);
  assert.match(ask({ exception: { ...exception, reason: ' ' } }), /has no reason/);
  assert.match(ask({ exception: { expires: '2027-03-31' } }), /has no reason, allowed_by/);
  assert.match(ask({ writes: 'all' }), /allow_writes is true, which no exception covers/);
  for (const expires of ['next year', '31/03/2027', '2027-02-31', '2027-13-01'])
    assert.match(ask({ exception: { ...exception, expires } }), /not a date/, expires);
  assert.equal(ask({ writes: 'none', exception: undefined }), null, 'reading needs none');
  assert.equal(ask({ production: false, writes: 'all', exception: undefined }), null);
});

function rootWith(t, config) {
  const root = mkdtempSync(join(tmpdir(), 'production-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'apps', 'demo'), { recursive: true });
  const write = { method: 'PUT', path: '/setting', reason: 'the case puts it back' };
  writeFileSync(
    join(root, 'apps', 'demo', 'app.json'),
    JSON.stringify({ writes: { declared: [write] } }),
  );
  if (config) writeFileSync(join(root, 'qa-config.json'), JSON.stringify(config));
  return root;
}

test('config:check refuses writes in production without an exception that holds', (t) => {
  const root = rootWith(t);
  const errorsOf = (name, entry, environment = {}) => {
    const config = JSON.parse(readFileSync(join(REPO_ROOT, 'qa-config.example.json'), 'utf8'));
    const user = { account: 'existing', username_env: 'DEMO_USER', password_env: 'DEMO_PASS' };
    const pack = { base_url: 'http://demo.test', actors: { user }, ...entry };
    config.app.environments[name] = { ...environment, packs: { demo: pack } };
    return configErrors(config, root).filter((error) => error.includes(name));
  };
  const lasting = { ...exception, expires: '2999-12-31' };
  const allowed = { allow_writes: 'declared', production_exception: lasting };

  assert.deepEqual(errorsOf('production', { allow_writes: false }), []);
  assert.deepEqual(errorsOf('production', allowed), []);
  assert.deepEqual(errorsOf('live', allowed, { production: true }), []);
  assert.deepEqual(errorsOf('staging', { allow_writes: true }), []);

  for (const [name, environment] of [
    ['production', {}],
    ['live', { production: true }],
  ]) {
    assert.match(
      errorsOf(name, { allow_writes: true }, environment).join('\n'),
      /has no production_exception/,
    );
    assert.match(
      errorsOf(name, { ...allowed, allow_writes: true }, environment).join('\n'),
      /which no exception covers/,
    );
    const expired = { ...allowed, production_exception: { ...lasting, expires: '2020-01-31' } };
    assert.match(errorsOf(name, expired, environment).join('\n'), /expired on 2020-01-31/);
  }
  assert.match(errorsOf('staging', allowed).join('\n'), /the environment is not production/);
  assert.ok(errorsOf('live', { allow_writes: false }, { production: false }).length > 0);
  const unexplained = { allowed_by: lasting.allowed_by, expires: lasting.expires };
  assert.ok(errorsOf('production', { ...allowed, production_exception: unexplained }).length > 0);
});

test('the tools see an environment marked as production', (t) => {
  const packs = { demo: {} };
  const root = rootWith(t, {
    app: { environments: { live: { production: true, packs }, ci: { packs } } },
  });
  assert.equal(activeEnvironment(root, { QA_ENV: 'live' }).production, true);
  assert.equal(activeEnvironment(root, { QA_ENV: 'ci' }).production, false);
});

test('the gate says once that a run used an exception, and says nothing of one that did not', () => {
  const description = productionWriteNote({
    environment: 'live',
    pack: 'demo',
    production: true,
    writes: 'declared',
    exception,
  });
  assert.match(description, /demo ran in live.*allowed by the owner until 2027-03-31: one test/);
  const report = (annotations) => ({
    suites: [
      {
        title: 'a.spec.ts',
        specs: ['one', 'two'].map((title) => ({
          title,
          tests: [{ status: 'expected', annotations, results: [] }],
        })),
      },
    ],
  });
  const used = evaluate(report([{ type: 'production-writes', description }]), {});
  assert.deepEqual(used.notes, [description]);
  assert.ok(summary(used).includes(`**Production exception used:** ${description}`));
  const other = evaluate(report([{ type: 'issue', description: 'LOCAL-1' }]), {});
  assert.deepEqual(other.notes, []);
  assert.doesNotMatch(summary(other), /exception/);
  assert.equal(
    productionWriteNote({ production: true, writes: 'none', exception }),
    null,
    'a run that may not write uses none',
  );
});
