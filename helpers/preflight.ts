// The checks of the preflight project, as functions a unit test can call without a browser.

import type { ActorConfig, QaRuntime } from './config';
import { redactUnlessVariableName } from '../scripts/lib/env-names.mjs';
import { productionWriteProblem } from '../scripts/lib/production.mjs';
import { leftoverSettings, leftoverText, SETTINGS_DIR } from '../scripts/lib/setting-holds.mjs';

/**
 * Why the pack may not write in a production environment, with where qa-config says so, or null
 * (GATE-31). The preflight reports it once, and the write guard's fixture refuses every case by it,
 * so `--no-deps` does not get around it.
 */
export function productionRefusal(
  qa: Pick<
    QaRuntime,
    'pack' | 'source' | 'environment' | 'production' | 'writes' | 'productionException'
  >,
  today?: string,
): string | null {
  const problem = productionWriteProblem({ ...qa, exception: qa.productionException }, today);
  return problem === null
    ? null
    : `${qa.source} app.environments.${qa.environment}.packs.${qa.pack}: ${problem}. No case of ` +
        `pack "${qa.pack}" runs.`;
}

/**
 * The message for the settings an earlier run changed and nobody put back (CORE-28), or null. Another
 * run that is changing them now is no problem of this one until both want the same account.
 */
export function leftoverSettingsMessage(
  qa: Pick<QaRuntime, 'pack' | 'environment'>,
  dir = SETTINGS_DIR,
): string | null {
  const left = leftoverSettings(dir, qa);
  if (left.length === 0) return null;
  return (
    `An earlier run of pack "${qa.pack}" in "${qa.environment}" left ${left.length} setting(s) changed:\n` +
    left.map((record) => `  ${leftoverText(record)}`).join('\n')
  );
}

/**
 * The message for the variables the pack's actors need and the environment does not set, each
 * with the actors that need it, or null when nothing is missing. Names only, never values.
 */
export function missingActorVariables(
  qa: Pick<QaRuntime, 'pack' | 'source' | 'environment' | 'actors'>,
  missingFor: (actor: ActorConfig) => string[],
): string | null {
  const missing = new Map<string, string[]>();
  for (const [name, actor] of Object.entries(qa.actors)) {
    for (const variable of missingFor(actor)) {
      missing.set(variable, [...(missing.get(variable) ?? []), name]);
    }
  }
  if (missing.size === 0) return null;
  const listed = [...missing].map(
    ([variable, actors]) => `${redactUnlessVariableName(variable)} (${actors.join(', ')})`,
  );
  return (
    `Missing environment variables for pack "${qa.pack}": ${listed.join(', ')}. They are named ` +
    `in ${qa.source} at app.environments.${qa.environment}.packs.${qa.pack}.actors. Set them in ` +
    'the shell, the CI secret store or the local .env file.'
  );
}
