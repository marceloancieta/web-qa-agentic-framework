// The case of settings-one.spec.ts and settings-two.spec.ts: whoever has the setting keeps it until
// the other one tried to, so the two always overlap.
import type { CoreTestFixtures } from '../../index';
import { change, preferences } from './settings-pack';

export async function meetAndChange(
  settings: CoreTestFixtures['settings'],
  actor: CoreTestFixtures['actor'],
) {
  const { api } = await actor();
  const outcome = await settings.keep(preferences).then(
    (saved) => ({ saved }),
    (error: unknown) => ({ error }),
  );
  // Answers once both cases asked.
  await api.get('meet');
  if ('error' in outcome) throw outcome.error;
  await change(api, { ...outcome.saved, theme: 'changed-while-held' });
}
