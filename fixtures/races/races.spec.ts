import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from '../../helpers/config';
import { redact } from '../../helpers/redact';
import { findStartupRaces } from '../../helpers/startup-races';
import type { createTest } from '../index';
import { racesPlan } from './plan';

const plan = racesPlan();
// The pack's own fixtures: its actors sign in the way its cases do.
const { test } = createRequire(__filename)(join(REPO_ROOT, 'apps', plan.pack, 'fixtures.ts')) as {
  test: ReturnType<typeof createTest>;
};

test.use({ pageHealth: { off: 'the sweep reads the guard of each visit itself' } });

test('start-up races of a route', async ({ actor, qa, redaction }) => {
  const { role, route, delayMs, limitMs, file } = plan;
  const result = await findStartupRaces({
    open: async () => (await actor(role)).page,
    route,
    baseUrl: qa.baseUrl,
    delayMs,
    limitMs,
  });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify(redact({ ...plan, file: undefined, environment: qa.environment, ...result }, redaction), null, 2)}\n`,
  );
});
