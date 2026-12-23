import { expect, test } from '@playwright/test';

// The preflight of a pack whose application is down: it fails before any case runs.
test('TC-CORPUS-01 the application answers', async ({ request }) => {
  const answered = await request.get('http://127.0.0.1:59999/').then(
    () => true,
    () => false,
  );
  expect(answered, 'the application answers at its base URL').toBe(true);
});
