#!/usr/bin/env node
/**
 * Save the session of an actor no script can sign in (CORE-25): a CAPTCHA, a second factor, a
 * passkey or an external identity provider asks for a person.
 *
 *   npm run session:save -- --pack <pack> --actor <role> [--channel <chrome|msedge>] [--timeout <minutes>]
 *
 * It opens a browser on the pack's `login_path` and waits while the person signs in. It is done
 * when the page is back in the application at app.json `saved_session.signed_in_path`, or when the
 * person presses Enter in the terminal. It then keeps the cookies, the local and session storage and
 * the IndexedDB of the application's own origins, under the role, where the actor fixtures and
 * `app:map -- --actor <role>` find them. It never fills a field, never touches the CAPTCHA, and
 * prints neither the file nor a value.
 *
 * --channel uses the browser installed on the machine, for a provider that refuses the bundled one.
 *
 * Exit codes: 0 saved; 1 nobody signed in, or the window was closed; 2 usage error.
 */

/* global window */

import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { readTextIfExists, REPO_ROOT } from './lib/cli.mjs';
import { packEntry } from './lib/qa-config.mjs';
import { ownState, savedSessionProblems, writeSavedSession } from './lib/saved-session.mjs';

const TOOL = 'session-save';
const DEFAULT_TIMEOUT_MINUTES = 10;
const POLL_MS = 500;

export class UsageError extends Error {}

/** What the command works on, checked before a browser opens. */
export function planSave({ root = REPO_ROOT, pack, actor, env = process.env }) {
  if (!pack || !actor) throw new UsageError('--pack and --actor are required.');
  const text = readTextIfExists(join(root, 'apps', pack, 'app.json'));
  if (text === null) throw new UsageError(`no app pack "${pack}".`);
  const app = JSON.parse(text);
  const { source, environment, entry, baseUrl } = packEntry(pack, root, env);
  const at = `${source} app.environments.${environment}.packs.${pack}.actors`;
  const config = entry.actors?.[actor];
  if (!config) throw new UsageError(`${at} has no "${actor}".`);
  if (config.session !== 'saved')
    throw new UsageError(
      `${at}.${actor} does not use a saved session; declare it with "session": "saved".`,
    );
  const settings = app.saved_session;
  const problems = settings
    ? savedSessionProblems(settings)
    : ['saved_session is missing: say how long a session lasts (lasts_minutes)'];
  if (!app.login_path) problems.push('login_path is missing');
  else if (settings?.signed_in_path && isAt(app.login_path, settings.signed_in_path))
    problems.push(
      `saved_session.signed_in_path (${settings.signed_in_path}) covers login_path (${app.login_path}), so the login would look finished before it starts`,
    );
  if (problems.length > 0) throw new UsageError(`apps/${pack}/app.json: ${problems.join('; ')}.`);
  return { environment, baseUrl, pack, actor, app, settings };
}

/** The route of an address inside the application, or null outside it. */
export function routeIn(baseUrl, address) {
  const base = new URL(baseUrl);
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  const prefix = base.pathname.replace(/\/$/, '');
  if (url.origin !== base.origin || !url.pathname.startsWith(prefix)) return null;
  return `${url.pathname.slice(prefix.length) || '/'}${url.hash}`;
}

/** Whether a route is `path` or below it: `/home` covers `/home/news`, not `/homepage`. */
export const isAt = (route, path) =>
  route === path || route.startsWith(path.endsWith('/') ? path : `${path}/`);

/** Resolves on Enter; never when the command has no terminal to read. */
function enterPressed() {
  if (!process.stdin.isTTY) return { pressed: new Promise(() => {}), stop() {} };
  const lines = createInterface({ input: process.stdin });
  return {
    pressed: new Promise((resolve) => lines.once('line', resolve)),
    stop: () => lines.close(),
  };
}

/** Wait until the person is signed in: 'done', 'closed' or 'timeout'. */
async function waitForPerson({ context, baseUrl, settings, timeoutMs, pressed }) {
  let ended = null;
  context.on('close', () => (ended = 'closed'));
  void pressed.then(() => (ended ??= 'done'));
  const deadline = Date.now() + timeoutMs;
  while (!ended && Date.now() < deadline) {
    const pages = context.pages();
    if (pages.length === 0) return 'closed';
    if (settings.signed_in_path) {
      const routes = pages.map((page) => routeIn(baseUrl, page.url()));
      if (routes.some((route) => route !== null && isAt(route, settings.signed_in_path)))
        return 'done';
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return ended ?? 'timeout';
}

/** The session storage of every open page, per origin. */
async function sessionStorageOf(context) {
  const found = new Map();
  for (const page of context.pages()) {
    const read = await page
      .evaluate(() => ({ origin: window.origin, items: { ...window.sessionStorage } }))
      .catch(() => null);
    if (read) found.set(read.origin, { ...found.get(read.origin), ...read.items });
  }
  return [...found].map(([origin, items]) => ({ origin, items }));
}

/** Open the login, wait for the person and save the session. Returns when it ends, or the failure. */
export async function saveSession({
  plan,
  root = REPO_ROOT,
  authDir = join(root, '.auth'),
  launch = { headless: false },
  timeoutMs = DEFAULT_TIMEOUT_MINUTES * 60_000,
  pressed = new Promise(() => {}),
  onOpen = () => {},
}) {
  const { environment, baseUrl, pack, actor, app, settings } = plan;
  const { origin } = new URL(baseUrl);
  const browser = await chromium.launch(launch);
  try {
    const context = await browser.newContext(launch.headless ? {} : { viewport: null });
    await context.addCookies(
      Object.entries(app.cookies ?? {}).map(([name, value]) => ({ name, value, url: baseUrl })),
    );
    const page = await context.newPage();
    await page.goto(`${baseUrl}${app.login_path}`);
    onOpen(page);
    const ended = await waitForPerson({ context, baseUrl, settings, timeoutMs, pressed });
    if (ended === 'closed') return { failure: 'the window was closed before the login ended' };
    if (ended === 'timeout') return { failure: 'nobody signed in before the time ran out' };
    // The page the login ends on may still be writing what it keeps.
    for (const open of context.pages())
      await open.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
    const state = ownState(
      await context.storageState({ indexedDB: true }),
      await sessionStorageOf(context),
      [origin, ...(settings.origins ?? [])],
    );
    const banners = new Set(Object.keys(app.cookies ?? {}));
    const kept =
      state.cookies.filter(({ name }) => !banners.has(name)).length +
      state.origins.length +
      state.sessionStorage.length;
    if (kept === 0)
      return {
        failure:
          'the application kept nothing in the browser, so there is no session to save. If its API ' +
          'or its identity provider keeps it, name that origin in saved_session.origins',
      };
    const now = new Date();
    writeSavedSession({ authDir, environment, pack, role: actor, state, now });
    return { endsAt: new Date(now.getTime() + settings.lasts_minutes * 60_000) };
  } finally {
    await browser.close();
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      pack: { type: 'string' },
      actor: { type: 'string' },
      channel: { type: 'string' },
      timeout: { type: 'string' },
    },
  });
  const minutes = Number(values.timeout ?? DEFAULT_TIMEOUT_MINUTES);
  if (!(minutes > 0)) throw new UsageError('--timeout is a number of minutes.');
  const plan = planSave(values);
  const path = plan.settings.signed_in_path;
  if (!path && !process.stdin.isTTY)
    throw new UsageError(
      `without a terminal nobody can press Enter: set saved_session.signed_in_path in apps/${plan.pack}/app.json.`,
    );
  const enter = enterPressed();
  try {
    const result = await saveSession({
      plan,
      launch: { headless: false, ...(values.channel ? { channel: values.channel } : {}) },
      timeoutMs: minutes * 60_000,
      pressed: enter.pressed,
      onOpen: () =>
        console.log(
          `${TOOL}: sign in as "${plan.actor}" in the window that opened (${plan.pack}, ${plan.environment}). ` +
            (path ? `It is saved when the page reaches ${path}` : 'Then press Enter here') +
            (path && process.stdin.isTTY ? ', or when you press Enter here.' : '.'),
        ),
    });
    if (result.failure) {
      console.error(`${TOOL}: nothing was saved: ${result.failure}.`);
      return 1;
    }
    console.log(
      `${TOOL}: the session of "${plan.actor}" is saved and lasts until ${result.endsAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
    );
    return 0;
  } finally {
    enter.stop();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exitCode = error instanceof UsageError || error.code?.startsWith('ERR_PARSE') ? 2 : 1;
  }
}
