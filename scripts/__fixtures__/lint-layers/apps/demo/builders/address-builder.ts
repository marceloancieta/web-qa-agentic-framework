import type { APIRequestContext } from '@playwright/test';
import type { Page } from '@playwright/test'; // expect-finding: builder-drives-page

// Data a page could show, built without one: "click Save on the page" is only a comment.
const STREET_WORDS = ['Main', 'Oak', 'Pine'];
const action = 'click';

export function address(seed = Date.now()) {
  const padding = Array(3).fill('x').join('');
  return {
    street: `${seed} ${STREET_WORDS[seed % STREET_WORDS.length]} St ${padding}`,
    note: `${action} here`,
    press: 'not a call',
  };
}

export async function savedAddress(api: APIRequestContext) {
  return api.post('/api/addresses', { data: address() });
}

export async function typedAddress(page: Page) {
  await page.goto('/address/create'); // expect-finding: builder-drives-page
  await page.getByLabel('Street').fill(address().street); // expect-finding: builder-drives-page
  await page.keyboard.press('Enter'); // expect-finding: builder-drives-page
}
