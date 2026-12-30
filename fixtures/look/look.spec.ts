import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test, type BrowserContextOptions } from '@playwright/test';
import type { ActorProvider, SignedIn } from '../../helpers/actors';
import { loadAppPack } from '../../helpers/app-pack';
import { loadRuntime, REPO_ROOT, sessionKind } from '../../helpers/config';
import { deviceUse, type DeviceName } from '../../helpers/devices';
import type { HeldRequests } from '../../helpers/held-requests';
import { look } from '../../helpers/look';
import { keepsPageEvidence } from '../../helpers/page-evidence';
import { rememberPatterns, rememberSecret } from '../../helpers/run-secrets';
import {
  loadSimulatedState,
  simulatedRequests,
  simulatedSession,
} from '../../helpers/simulated-session';
import { readState, roleStateFile } from '../../scripts/lib/auth-state.mjs';
import { lookPlan } from './plan';

const plan = lookPlan();
// Loaded while Playwright collects this file, which is when it compiles what a module asks for; the
// pack's fixtures reach `.mjs` modules that fail to load once a test runs.
const { provider } = createRequire(__filename)(
  join(REPO_ROOT, 'apps', plan.pack, 'fixtures.ts'),
) as { provider?: ActorProvider };

test('look at a page', async ({ browser }) => {
  const { pack, role, device, dir } = plan;
  const qa = loadRuntime(pack);
  const app = loadAppPack(join(REPO_ROOT, 'apps', pack));
  const policy = {
    secretKeys: app.secret_keys ?? [],
    identityFields: app.identity_fields ?? [],
    patterns: app.evidence_patterns ?? [],
    knownSecrets: [] as string[],
  };
  rememberPatterns(policy.patterns);

  const actor = role === null ? undefined : qa.actors[role];
  if (role !== null && !actor) throw new Error(`no actor "${role}"`);
  if (actor?.account === 'existing')
    for (const name of [actor.username_env, actor.password_env]) {
      const value = process.env[name];
      if (!value) continue;
      policy.knownSecrets.push(value);
      rememberSecret(value);
    }
  let signedIn: SignedIn | null = null;
  let held: HeldRequests | undefined;
  if (role !== null && actor && sessionKind(actor) === 'simulated') {
    const state = loadSimulatedState(app.dir, role);
    signedIn = simulatedSession(state, qa.baseUrl);
    held = simulatedRequests({
      role,
      pack,
      baseUrl: qa.baseUrl,
      state,
      answers: provider?.simulate?.({ qa, role }) ?? [],
    });
  } else if (role !== null) {
    const authDir = join(REPO_ROOT, '.auth');
    signedIn = readState(
      roleStateFile({ authDir, environment: qa.environment, pack, role, actor, app, device }),
    ) as SignedIn;
  }

  const options: BrowserContextOptions = deviceUse(device as DeviceName);
  const result = await look({
    browser,
    device: options,
    app,
    qa,
    route: plan.route,
    steps: plan.steps,
    role,
    signedIn,
    held,
    provider,
    policy,
    keepsPage: keepsPageEvidence(),
    dir,
  });
  const about = {
    pack,
    environment: qa.environment,
    role: role ?? 'anonymous',
    session: actor ? sessionKind(actor) : null,
    device,
    at: new Date().toISOString(),
  };
  writeFileSync(join(dir, 'look.json'), `${JSON.stringify({ ...about, ...result }, null, 2)}\n`);
});
