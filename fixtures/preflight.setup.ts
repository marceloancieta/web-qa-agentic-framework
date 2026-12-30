// Preflight: runs once before a pack's device projects and stops the pack with one readable failure
// when it cannot work, instead of every case timing out on its own. The pack comes from the
// project's metadata; a pack the active environment does not configure fails here with the
// reason. Skip it with `--no-deps` when the cause is known and the cases should run anyway.

import { join } from 'node:path';
import { test as setup } from '@playwright/test';
import { loadAppPack } from '../helpers/app-pack';
import {
  loadRuntime,
  missingEnvVars,
  packVariable,
  projectPack,
  REPO_ROOT,
  requiredEnvVars,
  type QaRuntime,
} from '../helpers/config';
import {
  leftoverSettingsMessage,
  missingActorVariables,
  productionRefusal,
  rolesWith,
  savedSessionsMessage,
  simulatedStatesMessage,
} from '../helpers/preflight';
import {
  loadSimulatedState,
  redirectProblem,
  simulatedSession,
} from '../helpers/simulated-session';

const REACHABILITY_TIMEOUT_MS = 5_000;

function packRuntime(): QaRuntime {
  return loadRuntime(projectPack(setup.info().project));
}

setup('the variables of every actor are set', () => {
  const qa = packRuntime();
  const problem = missingActorVariables(qa, (actor) => missingEnvVars(requiredEnvVars(actor)));
  if (problem) throw new Error(problem);
});

setup('nothing writes in production without an exception', () => {
  const refusal = productionRefusal(packRuntime());
  if (refusal) throw new Error(refusal);
});

setup('no earlier run left a setting changed', () => {
  const problem = leftoverSettingsMessage(packRuntime());
  if (problem) throw new Error(problem);
});

setup('the application answers', async ({ request }) => {
  const qa = packRuntime();
  try {
    // Any HTTP answer, even an error status, proves the host is there.
    await request.get(`${qa.baseUrl}/`, { timeout: REACHABILITY_TIMEOUT_MS, maxRedirects: 0 });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message.split('\n')[0] : String(cause);
    throw new Error(
      `${qa.baseUrl} (pack "${qa.pack}", environment "${qa.environment}") does not answer: ` +
        `${reason}. Start the application or fix the network path, set ` +
        `${packVariable(qa.pack, 'BASE_URL')} for a one-off URL, or choose another environment ` +
        `with QA_ENV. No case of pack "${qa.pack}" ran.`,
      { cause },
    );
  }
});

setup('every session a person starts is there and lasts the run', () => {
  const qa = packRuntime();
  if (rolesWith(qa, 'saved').length === 0) return;
  const app = loadAppPack(join(REPO_ROOT, 'apps', qa.pack));
  const problem = savedSessionsMessage(qa, app, join(REPO_ROOT, '.auth'));
  if (problem) throw new Error(`${problem}\nNo case of pack "${qa.pack}" ran.`);
});

setup('every simulated session can show its page', async ({ request }) => {
  const qa = packRuntime();
  const packDir = join(REPO_ROOT, 'apps', qa.pack);
  const undescribed = simulatedStatesMessage(qa, packDir);
  if (undescribed) throw new Error(undescribed);
  const problems: string[] = [];
  for (const role of rolesWith(qa, 'simulated')) {
    const state = loadSimulatedState(packDir, role);
    const { cookies } = simulatedSession(state, qa.baseUrl).storageState;
    const asked = `${qa.baseUrl}${state.path}`;
    const response = await request.get(asked, {
      timeout: REACHABILITY_TIMEOUT_MS,
      headers: { cookie: cookies.map(({ name, value }) => `${name}=${value}`).join('; ') },
    });
    const problem = redirectProblem({
      role,
      path: state.path,
      asked,
      answeredAt: response.url(),
      status: response.status(),
    });
    if (problem) problems.push(problem);
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
});
