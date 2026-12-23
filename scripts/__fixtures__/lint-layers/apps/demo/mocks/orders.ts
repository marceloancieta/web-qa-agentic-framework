import { expect, type Page } from '@playwright/test'; // expect-finding: mock-asserts

// A handler reads the request to answer it; that is not an assertion.
const expectedBody = { items: [] };

export async function refusedOrder(page: Page): Promise<void> {
  await page.route('**/api/orders', async (route) => {
    const body = route.request().postDataJSON() ?? expectedBody;
    await route.fulfill({ status: 422, json: { error: 'refused', items: body.items } });
  });
}

// Mocks have no assertion functions: the name does not excuse the call.
export async function expectOrderSent(page: Page): Promise<void> {
  const request = await page.waitForRequest('**/api/orders');
  expect(request.method()).toBe('POST'); // expect-finding: mock-asserts
}
