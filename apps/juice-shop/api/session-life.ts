// How a Juice Shop session travels, for the checks of helpers/session-life.ts. A login answers one
// token, a JWT. The frontend sends it as a bearer token and keeps it in a `token` cookie it sets
// itself, without `SameSite`, which the profile page reads. "Logout" removes both in the browser and
// calls `/rest/saveLoginIp`, which ends nothing on the server (LOCAL-94).

import type { Account } from '../../../helpers/actors';
import type { SessionLife, SessionTokens } from '../../../helpers/session-life';

const TOKEN = 'token';
const bearer = (token = '') => ({ Authorization: `Bearer ${token}` });

export function sessionLife({ username, password }: Account): SessionLife {
  return {
    tokens: [
      {
        name: TOKEN,
        cookie: 'token',
        use: (token) => ({ method: 'GET', path: '/api/Addresss', headers: bearer(token) }),
        maxMinutes: 6 * 60,
      },
    ],
    login: (typed = password) => ({
      method: 'POST',
      path: '/rest/user/login',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: username, password: typed }),
    }),
    read({ status, text }): SessionTokens {
      if (status !== 200) throw new Error(`The login of ${username} answered ${status}.`);
      const { authentication } = JSON.parse(text) as { authentication: { token: string } };
      return { [TOKEN]: authentication.token };
    },
    logout: (session) => ({
      method: 'GET',
      path: '/rest/saveLoginIp',
      headers: bearer(session[TOKEN]),
    }),
    async changePassword(session, next, send) {
      const query = new URLSearchParams({ current: password, new: next, repeat: next });
      const { status } = await send('GET', `/rest/user/change-password?${query.toString()}`, {
        headers: bearer(session[TOKEN]),
      });
      if (status !== 200) throw new Error(`The password change answered ${status}.`);
    },
    change: {
      request: (session) => ({
        method: 'POST',
        path: '/profile',
        headers: {
          Cookie: `token=${session[TOKEN] ?? ''}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ username: 'renamed by the session check' }).toString(),
      }),
      made: ({ status }) => status === 302,
    },
  };
}
