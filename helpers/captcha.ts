// A stand-in for the CAPTCHA of a login page (CORE-25), so the page itself stays testable: the
// button that waits for the widget, the message after a refused login, the step after a good one. It
// never gets past a real CAPTCHA. The widget is replaced in the page, its token is worth nothing to
// a server, and the login request is answered here: one that would reach the real server fails the
// case.
//
// The core knows no vendor. An adapter says how one kind of widget behaves in the page; a pack names
// it in app.json (`"captcha": { "adapter": "recaptcha-v2" }`). It is looked for in the pack's
// `captcha/` folder first, then in `helpers/captcha-adapters/`, and loaded only when a case asks for
// the stand-in.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { pathPattern } from '../scripts/lib/write-policy.mjs';
import { HeldRequests } from './held-requests';

export const ADAPTER_NAME = /^[a-z][a-z0-9-]*$/;
const OWN_ADAPTERS = join(__dirname, 'captcha-adapters');

/** What a case does to the widget. */
export interface CaptchaWidget {
  /** Resolves once the page has drawn the widget and it can be used. */
  ready(): Promise<void>;
  /** The person passes: the page receives a token. */
  solve(): Promise<void>;
  /** The token runs out before the form is sent. */
  expire(): Promise<void>;
  /** The widget cannot work, as when its service does not answer. */
  fail(): Promise<void>;
}

export interface CaptchaAdapter {
  name: string;
  /** Put the stand-in in place of the vendor's script. Called before the page opens. */
  install(page: Page): Promise<CaptchaWidget>;
}

export interface LoginAnswer {
  status: number;
  json: unknown;
}

export interface CaptchaOptions {
  /** The request the login form sends, answered here and never sent. */
  login: { method?: string; path: string; answer: LoginAnswer };
}

export interface CaptchaStandIn extends CaptchaWidget {
  /** Change what the login answers from now on, such as a good login after a refused one. */
  answerLogin(answer: LoginAnswer): void;
}

const isAdapter = (value: unknown): value is CaptchaAdapter =>
  typeof (value as CaptchaAdapter | undefined)?.install === 'function';

/** The adapter a pack names: its own file, else the framework's. Default export of the file. */
export async function loadCaptchaAdapter(
  packDir: string,
  name: string | undefined,
): Promise<CaptchaAdapter> {
  if (name === undefined)
    throw new Error('captcha: the pack names no adapter in app.json (captcha.adapter).');
  if (!ADAPTER_NAME.test(name)) throw new Error(`captcha: "${name}" is not an adapter name.`);
  const file = [join(packDir, 'captcha'), OWN_ADAPTERS]
    .map((dir) => join(dir, `${name}.ts`))
    .find((path) => existsSync(path));
  if (!file)
    throw new Error(
      `captcha: no adapter "${name}" in the pack's captcha/ or in helpers/captcha-adapters/.`,
    );
  const loaded = (await import(pathToFileURL(file).href)) as { default?: unknown };
  // A module compiled to CommonJS keeps its default export one level down.
  const inner = (loaded.default as { default?: unknown } | undefined)?.default;
  const adapter = isAdapter(loaded.default) ? loaded.default : inner;
  if (!isAdapter(adapter)) throw new Error(`captcha: ${file} exports no adapter by default.`);
  return adapter;
}

/** Put the stand-in on a page, with the login held. Returns it and what holds the login. */
export async function standInForCaptcha(
  page: Page,
  adapter: CaptchaAdapter,
  { login }: CaptchaOptions,
): Promise<{ standIn: CaptchaStandIn; held: HeldRequests }> {
  if (page.url() !== 'about:blank')
    throw new Error('captcha: put the stand-in on the page before it opens the login.');
  let answer = login.answer;
  const method = (login.method ?? 'POST').toUpperCase();
  const path = new RegExp(pathPattern(login.path));
  const held = new HeldRequests({
    label: 'CAPTCHA stand-in',
    advice:
      'The login behind a stand-in is answered by the case and never sent: a mock on top of it uses ' +
      'route.fulfill or route.fallback.',
    holds: (request) => request.method() === method && path.test(new URL(request.url()).pathname),
    answer: () => ({ status: answer.status, json: answer.json }),
  });
  await held.install(page);
  const widget = await adapter.install(page);
  return {
    held,
    standIn: {
      ready: () => widget.ready(),
      solve: () => widget.solve(),
      expire: () => widget.expire(),
      fail: () => widget.fail(),
      answerLogin(next) {
        answer = next;
      },
    },
  };
}
