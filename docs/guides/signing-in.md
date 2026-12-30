# Signing in when a script cannot

A pack normally signs its actors in by itself. This guide is for a login that asks for a person: a
CAPTCHA, a code, a passkey, or an external identity provider. The decision behind it is
[ADR 0021](../adr/0021-sessions-a-script-cannot-start.md).

## Which kind of session

Each actor declares one in its qa-config entry:

| `session` | Who signs in | Runs unattended | Use it for |
|---|---|---|---|
| `form`, the default | the pack's `signIn` | yes | any login a script can do, and a test account without the obstacle |
| `saved` | a person, before the run | no | the real application behind the obstacle |
| `simulated` | nobody | yes | pages that ask an API for their data from the browser |

Ask first for a test account or an environment without the obstacle. It is the only one of the ways
here that is both real and unattended.

**Can the application be simulated?** Open a signed-in page in a private window with the network
panel open. If the document arrives (200) and a script then sends you to the login, it can. If the
document itself answers with a redirect or a 401, the server checks the session and it cannot.

## A saved session

1. Declare the actor in qa-config: `"member": { "session": "saved" }`.
2. Say in `apps/<pack>/app.json` where the login is and how long a session lasts:

   ```json
   "login_path": "/login",
   "saved_session": { "lasts_minutes": 480, "run_minutes": 45, "signed_in_path": "/home" }
   ```

   `run_minutes` is the time a run needs (60 when left out). `signed_in_path` is where the login ends;
   without it, press Enter in the terminal once you are in. When the application's API or its
   identity provider keeps part of the session on another origin, list it in `origins`. Listing a
   provider keeps what signs you in to everything else it serves: use an account made for testing.
3. Start the session, and sign in in the window that opens:

   ```sh
   npm run session:save -- --pack <pack> --actor member
   ```

   A provider that refuses the bundled browser may accept the installed one: `--channel chrome`.
4. Run the suite. When the session is missing, over, or would end during the run, the preflight says
   so and names the command.

The provider's `fromSaved` gives the headers its API client needs, when the session is a token in the
page's storage. `npm run app:map -- --actor member`, `npm run app:look` and an exploratory session use the same session.

**What stays out of reach.** The CAPTCHA is never solved or bypassed, and such an actor does not run
in the CI: the session belongs to a person and ends. Do not copy it into the CI's secrets.

## A simulated session

1. Declare the actor: `"demo": { "session": "simulated" }`. An environment for the CI can give the
   same role `simulated` where the local one has `saved`.
2. Describe the browser state in `apps/<pack>/simulated-sessions.json`, all of it invented:

   ```json
   {
     "demo": {
       "path": "/account",
       "localStorage": { "token": { "jwt": { "sub": "invented-1" } } },
       "site_data": ["/assets/i18n/*"]
     }
   }
   ```

   `path` is a page only a signed-in user reaches; the preflight asks for it. A `jwt` value is built
   when the run starts. `site_data` names data files the site itself serves, such as its texts.
3. Give the answers in the provider of `apps/<pack>/fixtures.ts`, first match first:

   ```ts
   simulate: () => [
     { path: '/api/me', json: buildProfile() },
     { path: '/graphql', operation: 'Orders', json: { data: { orders: [] } } },
   ],
   ```

A case can put its own mock on top, such as an error, with the pack's `mocks/`. A mock that lets the
request go on is stopped: `route.fallback` leaves the answer to the provider.

**Tag what depends on an answer.** A case carries `@mocked` when its claim rests on what the API
answered. It does not when it checks what the site itself serves: routes, texts, accessibility.

## The login page itself

A pack whose login has a CAPTCHA can still test its page. Name an adapter in `app.json`
(`"captcha": { "adapter": "recaptcha-v2" }`) and put the stand-in on the page before it opens:

```ts
const widget = await captcha.standIn(page, {
  login: { path: '/api/login', answer: { status: 401, json: { error: 'invalid' } } },
});
await login.open();
await widget.solve(); // or expire(), or fail()
```

`widget.answerLogin({ status: 200, json: ... })` changes the answer, for the step after a good login.
The login request is never sent, so these cases carry `@mocked`. For another vendor, write
`apps/<pack>/captcha/<name>.ts` with a `CaptchaAdapter` as its default export
([`helpers/captcha.ts`](../../helpers/captcha.ts)); it takes precedence over one of the same name in
`helpers/captcha-adapters/`.
