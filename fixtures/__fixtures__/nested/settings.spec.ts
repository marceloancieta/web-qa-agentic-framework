// Cases that change a setting and end badly; fixtures/__tests__/settings-verdict.spec.ts reads their
// verdicts and what the server was left with. Each case that restores nothing keeps the setting under
// a name of its own, so its record stays out of the way of the others.
import { expect, test } from './fake-pack';
import { change, preferences } from './settings-pack';

test('the body fails', async ({ settings, actor }) => {
  const saved = await settings.keep(preferences);
  const { api } = await actor();
  await change(api, { ...saved, theme: 'changed-by-failure' });
  expect(saved.theme).toBe('something else');
});

test('the body times out while it keeps changing it', async ({ actor, settings }) => {
  test.setTimeout(4_000);
  const saved = await settings.keep(preferences);
  const { api } = await actor();
  for (;;) await change(api, { ...saved, theme: 'changed-by-timeout' });
});

test('the body times out before it opens its session again', async ({ actor, settings }) => {
  test.setTimeout(4_000);
  const saved = await settings.keep(preferences);
  for (;;) {
    const { api } = await actor().catch(() => actor());
    await change(api, { ...saved, theme: 'changed-by-new-session' }).catch(() => undefined);
  }
});

test('ok: the page changes it', async ({ settings, actor }) => {
  const saved = await settings.keep(preferences);
  const { page } = await actor();
  await page.goto('/');
  const status = await page.evaluate(
    async (data) => (await fetch('/setting', { method: 'PUT', body: JSON.stringify(data) })).status,
    { ...saved, theme: 'changed-by-page' },
  );
  expect(status).toBe(200);
});

test('ok: the first restore and the first read after it fail', async ({ settings, actor }) => {
  let restores = 0;
  let reads = 0;
  const saved = await settings.keep({
    ...preferences,
    async read(access) {
      reads += 1;
      if (reads === 2) throw new Error('the server is busy');
      return preferences.read(access);
    },
    async restore(access, value) {
      restores += 1;
      if (restores === 1) throw new Error('the server is busy');
      await preferences.restore(access, value);
    },
  });
  const { api } = await actor();
  await change(api, { ...saved, theme: 'changed-once' });
});

test('an armed case whose setting stays changed', async ({ settings, actor }) => {
  test.fail(true, 'expects to fail');
  const saved = await settings.keep({
    ...preferences,
    name: 'stays changed',
    restore: async ({ account }, value) => {
      throw new Error(`cannot save ${value.theme} for ${account.password} at /setting?key=1`);
    },
  });
  const { api } = await actor();
  await change(api, { theme: 'left-behind', alerts: { mail: saved.alerts.mail, phones: [] } });
  expect(saved.theme).toBe('something else');
});

test('the next case that wants it', async ({ settings }) => {
  await settings.keep({ ...preferences, name: 'stays changed' });
});

test('a restore that is not a declared write', async ({ settings, actor }) => {
  const saved = await settings.keep({
    ...preferences,
    name: 'undeclared',
    restore: async ({ api }, value) => {
      await api.put('setting/undeclared', { data: value });
    },
  });
  const { api } = await actor();
  await change(api, { ...saved, theme: 'left-behind-again' });
});
