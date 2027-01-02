// How a session of the Spree admin travels, for the checks of helpers/session-life.ts: an access
// token of five minutes, which the server keeps no list of, and the refresh cookie, which it does
// (docs/app-notes.md). A password changes through the reset, whose token comes by mail.

import type { Account } from '../../../helpers/actors';
import { cookieOf, type SessionLife } from '../../../helpers/session-life';
import { REFRESH_COOKIE } from './auth-api';

const AUTH = '/api/v3/admin/auth';
const RESETS = `${AUTH}/password_resets`;
const ACCESS = 'access token';
const REFRESH = 'refresh cookie';
const ACCESS_MINUTES = 5;
const json = { 'Content-Type': 'application/json' };
const cookie = (value = '') => ({ Cookie: `${REFRESH_COOKIE}=${value}` });

/** `resetToken` reads the token of the reset email that was just asked for. */
export function sessionLife(
  { username, password }: Account,
  resetToken: () => Promise<string>,
): SessionLife {
  return {
    tokens: [
      {
        name: ACCESS,
        use: (token) => ({
          method: 'GET',
          path: '/api/v3/admin/me',
          headers: { Authorization: `Bearer ${token}` },
        }),
        maxMinutes: ACCESS_MINUTES,
        outlivesBy: ACCESS_MINUTES,
      },
      {
        name: REFRESH,
        cookie: REFRESH_COOKIE,
        use: (value) => ({ method: 'POST', path: `${AUTH}/refresh`, headers: cookie(value) }),
        maxMinutes: 30 * 24 * 60,
      },
    ],
    login: (typed = password) => ({
      method: 'POST',
      path: `${AUTH}/login`,
      headers: json,
      body: JSON.stringify({ email: username, password: typed }),
    }),
    read(login) {
      if (login.status !== 200) throw new Error(`The login answered ${login.status}.`);
      const { token } = JSON.parse(login.text) as { token: string };
      return { [ACCESS]: token, [REFRESH]: cookieOf(login, REFRESH_COOKIE)?.value ?? '' };
    },
    logout: (session) => ({
      method: 'POST',
      path: `${AUTH}/logout`,
      headers: cookie(session[REFRESH]),
    }),
    async changePassword(_session, next, send) {
      const asked = await send('POST', RESETS, {
        headers: json,
        body: JSON.stringify({ email: username }),
      });
      if (asked.status !== 202) throw new Error(`The reset request answered ${asked.status}.`);
      const changed = await send('PATCH', `${RESETS}/${encodeURIComponent(await resetToken())}`, {
        headers: json,
        body: JSON.stringify({ password: next, password_confirmation: next }),
      });
      if (changed.status !== 200) throw new Error(`The reset answered ${changed.status}.`);
    },
    // The refresh is the one change the cookie alone makes: the rest asks for the access token.
    change: {
      request: (session) => ({
        method: 'POST',
        path: `${AUTH}/refresh`,
        headers: cookie(session[REFRESH]),
      }),
    },
  };
}
