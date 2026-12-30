// The CAPTCHA stand-in for reCAPTCHA v2 (the checkbox and its explicit rendering), an example of an
// adapter: no other part of the core imports it, and a pack loads it by naming it in app.json.
//
// It answers the vendor's script with one of its own that offers the same calls (`ready`, `render`,
// `getResponse`, `reset`, `execute`) and the same callbacks, and draws a labelled box. The token says
// what it is, and the vendor's verification would refuse it.

import type { Page } from '@playwright/test';
import type { CaptchaAdapter } from '../captcha';

const SCRIPT =
  /^https:\/\/(?:www\.)?(?:google\.com|recaptcha\.net)\/recaptcha\/(?:api|enterprise)\.js(?:\?|$)/;
const VENDOR = /^https:\/\/(?:www\.)?(?:google\.com|recaptcha\.net|gstatic\.com)\/recaptcha\//;

type Call = 'solve' | 'expire' | 'fail';

/** Runs in the page as the vendor's script. */
function widgetScript(search: string): void {
  type Callback = string | ((token?: string) => void) | undefined;
  interface Settings {
    callback?: Callback;
    'expired-callback'?: Callback;
    'error-callback'?: Callback;
  }
  const page = window as unknown as Record<string, unknown>;
  const widgets: { settings: Settings; token: string; field: HTMLTextAreaElement }[] = [];
  let solved = 0;
  const run = (callback: Callback, token?: string) => {
    const found = typeof callback === 'string' ? page[callback] : callback;
    if (typeof found === 'function') (found as (value?: string) => void)(token);
  };
  const setToken = (id: number, token: string) => {
    const widget = widgets[id];
    if (!widget) throw new Error('the page has drawn no reCAPTCHA widget');
    widget.token = token;
    widget.field.value = token;
    return widget;
  };
  const render = (container: string | HTMLElement, settings: Settings = {}): number => {
    const box = typeof container === 'string' ? document.getElementById(container) : container;
    if (!box) throw new Error('reCAPTCHA placeholder element must exist');
    const field = document.createElement('textarea');
    field.name = 'g-recaptcha-response';
    field.hidden = true;
    const text = document.createElement('p');
    text.textContent = 'CAPTCHA stand-in';
    box.append(text, field);
    const data = box.dataset;
    const settled: Settings = {
      callback: settings.callback ?? data.callback,
      'expired-callback': settings['expired-callback'] ?? data.expiredCallback,
      'error-callback': settings['error-callback'] ?? data.errorCallback,
    };
    return widgets.push({ settings: settled, token: '', field }) - 1;
  };
  const api = {
    ready: (callback: () => void) => void setTimeout(callback, 0),
    render,
    getResponse: (id = 0) => widgets[id]?.token ?? '',
    reset: (id = 0) => void setToken(id, ''),
    execute: () => undefined,
  };
  page.grecaptcha = { ...api, enterprise: api };
  page.__captchaStandIn = {
    drawn: () => widgets.length > 0,
    solve() {
      solved += 1;
      const token = `captcha-stand-in-${solved}`;
      run(setToken(0, token).settings.callback, token);
    },
    expire: () => run(setToken(0, '').settings['expired-callback']),
    fail: () => run(setToken(0, '').settings['error-callback']),
  };
  const options = new URLSearchParams(search);
  const start = () => {
    if (options.get('render') !== 'explicit')
      for (const box of document.querySelectorAll<HTMLElement>('.g-recaptcha')) render(box);
    run(options.get('onload') ?? undefined);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}

const adapter: CaptchaAdapter = {
  name: 'recaptcha-v2',
  async install(page: Page) {
    // The vendor's other files and frames have no part in the stand-in.
    await page.route(VENDOR, (route) => route.abort('blockedbyclient'));
    await page.route(SCRIPT, (route, request) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `(${widgetScript.toString()})(${JSON.stringify(new URL(request.url()).search)});`,
      }),
    );
    const ready = async () => {
      await page.waitForFunction(() =>
        (
          window as unknown as { __captchaStandIn?: { drawn(): boolean } }
        ).__captchaStandIn?.drawn(),
      );
    };
    const call = async (name: Call) => {
      await ready();
      await page.evaluate(
        (action) =>
          (window as unknown as { __captchaStandIn: Record<Call, () => void> }).__captchaStandIn[
            action
          ](),
        name,
      );
    };
    return {
      ready,
      solve: () => call('solve'),
      expire: () => call('expire'),
      fail: () => call('fail'),
    };
  },
};

export default adapter;
