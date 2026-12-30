// Cases in a production environment whose verdict fixtures/__tests__/production-verdict.spec.ts reads.
// playwright.config.ts runs each one in a project of its own, with the entry its tag names.
import { test } from './fake-pack';

test('ok: the declared write passes @declared', async ({ request }) => {
  await request.put('setting');
});

for (const entry of ['@no-exception', '@expired', '@everything'])
  test(`refused ${entry}`, async ({ request }) => {
    await request.put('setting');
  });

test('ok: production is read @read', async ({ page }) => {
  await page.goto('/');
});
