// The fixtures of the imaginary pack of this review: one role, whose account and session come from the
// shop's REST API, as a pack's own fixtures.ts would do it.

import type { APIRequestContext } from '@playwright/test';
import { createTest, expect, type Actor } from '../../../../fixtures';

interface Account {
  username: string;
  password: string;
}

/** Sign in through the API: the token of the session and the id of the customer's basket. */
export async function login(
  api: APIRequestContext,
  { username, password }: Account,
): Promise<{ token: string; bid: number }> {
  const response = await api.post('rest/user/login', { data: { email: username, password } });
  if (!response.ok()) throw new Error(`POST /rest/user/login answered ${response.status()}`);
  const { authentication } = (await response.json()) as {
    authentication: { token: string; bid: number };
  };
  return authentication;
}

export const test = createTest({
  async signIn({ api, account }) {
    const { token } = await login(api, account);
    return { apiHeaders: { Authorization: `Bearer ${token}` }, secrets: [token] };
  },
}).extend<{ customer: Actor }>({
  customer: async ({ actor }, use) => use(await actor('customer')),
});

export { expect };
