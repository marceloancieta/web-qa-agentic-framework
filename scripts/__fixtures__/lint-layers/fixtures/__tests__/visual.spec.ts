import { expect, test } from '@playwright/test';

// The core fixtures' own tests assert.
test('a fixture test asserts', () => {
  expect(1 + 1).toBe(2);
});
