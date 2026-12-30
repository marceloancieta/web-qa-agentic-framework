import { expect, test } from '../fixtures';

const COLUMNS = ['Name', 'Price'] as const;

test('a list that nothing counts @regression', async ({ page }) => {
  const rows = page.getByRole('row');
  await expect(rows).toContainText(['fig', 'pear']); // expect-finding: uncounted-list
  await expect(page.getByRole('columnheader')).toContainText(COLUMNS); // expect-finding: uncounted-list
  await expect.soft(rows).toContainText(COLUMNS.map((name) => name.trim())); // expect-finding: uncounted-list
  // Another locator's count, and one that is not a number, count nothing here.
  await expect(page.getByRole('listitem')).toHaveCount(2);
  await expect(rows).not.toHaveCount(0);
});

test('a list whose elements are counted @regression', async ({ page }) => {
  const rows = page.getByRole('row');
  await expect(rows).toHaveCount(2);
  await expect(rows).toContainText(['fig', 'pear']);
  await expect(page.getByRole('listitem')).toContainText(['fig', 'pear']);
  expect(await page.getByRole('listitem').count()).toBe(2);
  await expect(page.getByRole('option')).toContainText(['fig', 'pear']);
  await expect.poll(() => page.getByRole('option').count()).toBe(2);
});

test('a text, an absence and an exact list @regression', async ({ page }) => {
  await expect(page.getByRole('row').first()).toContainText('fig');
  await expect(page.getByRole('row')).not.toContainText(['plum', 'kiwi']);
  await expect(page.getByRole('row')).toHaveText(['fig 1', 'pear 2']);
});
