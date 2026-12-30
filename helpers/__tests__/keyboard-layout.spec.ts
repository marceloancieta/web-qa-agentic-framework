import { expect, test } from '@playwright/test';
import {
  findFocusTrap,
  focusChangesRendering,
  focused,
  hasVisibleFocus,
  tabOrder,
  tabUntil,
} from '../keyboard';
import {
  animationsFinished,
  clippedText,
  horizontalOverflow,
  pageOverflow,
  settledHorizontalOverflow,
  pastTheWidth,
  textSpill,
  fontsSettled,
  unloadedImages,
} from '../layout';

const FORM = `<!doctype html><html lang="en"><head><title>Form</title><style>
  #plain:focus { outline: none; }
</style></head><body><main>
  <label for="email">Email</label><input id="email">
  <button aria-label="Show password">👁</button>
  <span id="hint">Remember me</span><input type="checkbox" aria-labelledby="hint">
  <button id="plain">Sign in</button>
</main></body></html>`;

test('the tab order names each stop, then leaves the page', async ({ page }) => {
  await page.setContent(FORM);
  expect(await tabOrder(page, 4)).toEqual([
    { role: 'input', name: 'Email' },
    { role: 'button', name: 'Show password' },
    { role: 'input', name: 'Remember me' },
    { role: 'button', name: 'Sign in' },
  ]);
  expect(await findFocusTrap(page)).toBeNull();
  expect(await focused(page)).toEqual({ role: 'body', name: '' });
});

test('an input drawn as a button is named by its value or alt text, a typed value never names a field', async ({
  page,
}) => {
  await page.setContent(`<!doctype html><html lang="en"><head><title>Inputs</title></head><body>
    <form>
      <input placeholder="Search" value="typed by someone">
      <input type="submit" value="Log in">
      <input type="image" alt="Go" src="data:,">
    </form></body></html>`);
  expect(await tabOrder(page, 3)).toEqual([
    { role: 'input', name: 'Search' },
    { role: 'input', name: 'Log in' },
    { role: 'input', name: 'Go' },
  ]);
});

test('Tab is pressed until the target has focus, at most the given times, and the stops are returned', async ({
  page,
}) => {
  await page.setContent(FORM);
  const signIn = page.getByRole('button', { name: 'Sign in' });
  expect(await tabUntil(page, signIn, 10)).toEqual([
    { role: 'input', name: 'Email' },
    { role: 'button', name: 'Show password' },
    { role: 'input', name: 'Remember me' },
    { role: 'button', name: 'Sign in' },
  ]);
  await expect(signIn).toBeFocused();
  expect(await tabUntil(page, signIn, 10)).toEqual([]);

  await page.setContent(FORM);
  expect(await tabUntil(page, signIn, 2)).toHaveLength(2);
  await expect(signIn).not.toBeFocused();
});

test('a focus trap is found and returns its cycle', async ({ page }) => {
  await page.setContent(`<!doctype html><html lang="en"><head><title>Trap</title></head><body>
    <button>Outside</button>
    <div id="widget"><button>First</button><button>Second</button></div>
    <script>
      const [first, second] = document.querySelectorAll('#widget button');
      second.addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); first.focus(); } });
    </script></body></html>`);
  expect(await findFocusTrap(page)).toEqual([
    { role: 'button', name: 'First' },
    { role: 'button', name: 'Second' },
  ]);
});

test('a focus indicator is visible unless the page removed it', async ({ page }) => {
  await page.setContent(FORM);
  expect(await hasVisibleFocus(page.getByRole('button', { name: 'Show password' }))).toBe(true);
  expect(await hasVisibleFocus(page.getByRole('button', { name: 'Sign in' }))).toBe(false);
});

test('a focus indicator that fades in is read once its transition has finished', async ({
  page,
}) => {
  await page.setContent(`<!doctype html><html lang="en"><head><title>Fade</title><style>
    button { outline: none; box-shadow: 0 0 0 0 #1a73e8; transition: box-shadow 100ms linear 400ms; }
    button:focus { box-shadow: 0 0 0 3px #1a73e8; }
    </style></head><body><main><button>Reset password</button></main></body></html>`);
  // Read at once, the shadow is still exactly its resting value: the transition waits 400 ms.
  expect(await hasVisibleFocus(page.getByRole('button', { name: 'Reset password' }))).toBe(true);
});

test("a focus indicator drawn on the field's wrapper is seen by rendering, not by the element's style", async ({
  page,
}) => {
  await page.setContent(`<!doctype html><html lang="en"><head><title>Wrapped</title><style>
    .field { padding: 6px; border: 2px solid transparent; }
    .field.marked:focus-within { border-color: #1a73e8; }
    input { border: 1px solid #888; outline: none; }
    </style></head><body>
    <div class="field marked" id="marked"><label>Name <input></label></div>
    <div class="field" id="plain"><label>Code <input></label></div></body></html>`);
  const name = page.getByRole('textbox', { name: 'Name' });
  const code = page.getByRole('textbox', { name: 'Code' });
  expect(await hasVisibleFocus(name)).toBe(false);
  expect(await focusChangesRendering(name, page.locator('#marked'))).toBe(true);
  expect(await focusChangesRendering(code, page.locator('#plain'))).toBe(false);
});

test('horizontal overflow and clipped text are measured, an ellipsis is accepted', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 600 });
  await page.setContent(`<!doctype html><html lang="en"><head><title>Layout</title><style>
    body { margin: 0; } .box { width: 120px; white-space: nowrap; overflow: hidden; }
    .ellipsis { text-overflow: ellipsis; }
  </style></head><body><main>
    <p class="box" id="cut">An extremely long product name that cannot fit</p>
    <p class="box ellipsis">Another extremely long product name with an ellipsis</p>
    <p>Wraps normally across lines without trouble at all</p>
  </main></body></html>`);
  expect(await horizontalOverflow(page)).toBe(0);
  const clipped = await clippedText(page.locator('main'));
  expect(clipped.map((c) => c.text)).toEqual(['An extremely long product name that cannot fit']);

  await page.evaluate(() => {
    const wide = document.createElement('div');
    wide.style.width = '650px';
    wide.textContent = 'wide banner';
    document.body.append(wide);
  });
  expect(await horizontalOverflow(page)).toBe(250);
});

// A box as tall as the line its text is laid out on trims only the room the font's ascent and
// descent take beyond that line (Firefox gives an icon font's 23 px line a 28 px rectangle); a
// shorter box cuts the line.
test("clipped text is measured by its lines: trimming the font's room beyond the line is not a clip, cutting the line is", async ({
  page,
}) => {
  const box = (height: number) =>
    page.setContent(`<!doctype html><html lang="en"><head><title>Lines</title><style>
      body { margin: 0; }
      #icon { overflow: hidden; height: ${height}px; width: 300px; font-size: 40px; line-height: 40px; white-space: nowrap; }
      #icon i { display: inline-block; vertical-align: top; width: 0; height: 43px; }
    </style></head><body><main><div id="icon">shopping<i></i></div></main></body></html>`);

  await box(40);
  const rect = await page.locator('#icon').evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element.firstChild as Node);
    return range.getBoundingClientRect().height;
  });
  expect(rect, 'the font takes room beyond its line').toBeGreaterThan(42);
  expect(await clippedText(page.locator('main')), 'only the extra room is trimmed').toEqual([]);

  await box(30);
  const cut = await clippedText(page.locator('main'));
  expect(
    cut.map((c) => c.text),
    'ten pixels of the line cut',
  ).toEqual(['shopping']);
});

// Look-alikes of clipped text that are clipped on purpose, as a component library draws them.
test('clipped text is text cut off: screen-reader text, a closed box, a cropped image and a touch target are not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 600 });
  await page.setContent(`<!doctype html><html lang="en"><head><title>Look-alikes</title><style>
    body { margin: 0; } .clip { overflow: hidden; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; white-space: nowrap; }
    #closed { width: 0; height: 48px; white-space: nowrap; }
    #photo { width: 100px; height: 60px; } #photo div { width: 160px; height: 90px; background: teal; }
    #button { position: relative; height: 40px; width: 200px; }
    #button .target { position: absolute; top: -4px; height: 48px; width: 100%; }
    #cut { width: 120px; height: 20px; white-space: nowrap; }
  </style></head><body><main>
    <span class="sr-only">Open side menu, choose language</span>
    <div id="closed" class="clip">search close</div>
    <div id="photo" class="clip"><div></div></div>
    <button id="button" class="clip"><span class="target"></span>Add to Basket</button>
    <div id="cut" class="clip">An extremely long product name that cannot fit</div>
  </main></body></html>`);
  const clipped = await clippedText(page.locator('main'));
  expect(clipped.map((c) => c.text)).toEqual(['An extremely long product name that cannot fit']);
});

test('sideways scroll inside a container counts, and what cannot scroll does not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 300 });
  const shell = (overflow: string, width: string) =>
    page.setContent(`<!doctype html><html lang="en"><head><title>Shell</title><style>
      html, body { margin: 0; overflow: hidden; }
      #shell { width: 400px; height: 300px; overflow: ${overflow}; }
      #content { width: ${width}; height: 10px; }
    </style></head><body><div id="shell"><div id="content"></div></div></body></html>`);

  await shell('auto', '650px');
  expect(await horizontalOverflow(page), 'a shell that scrolls').toBe(250);
  await shell('scroll', '650px');
  expect(await horizontalOverflow(page), 'a shell that always scrolls').toBe(250);
  await shell('auto', '400px');
  expect(await horizontalOverflow(page), 'a shell whose content fits').toBe(0);
  await shell('hidden', '650px');
  expect(await horizontalOverflow(page), 'content cut off, which clippedText reads').toBe(0);

  await page.setContent(`<!doctype html><html lang="en"><head><title>Body</title><style>
    html { overflow: hidden; }
    body { margin: 0; width: 400px; height: 300px; overflow: auto; }
    #content { width: 650px; height: 10px; }
  </style></head><body><div id="content"></div></body></html>`);
  expect(await horizontalOverflow(page), 'the body as the scroller').toBe(250);
});

test('the page around the content counts, a scroller inside the content does not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 300 });
  const layout = (shell: string, table: string) =>
    page.setContent(`<!doctype html><html lang="en"><head><title>Page</title><style>
      html, body { margin: 0; overflow: hidden; }
      #shell { width: 400px; height: 300px; overflow: ${shell}; }
      #banner { width: 400px; height: 10px; }
      #scroller { overflow-x: auto; }
      #table { width: ${table}; height: 10px; }
    </style></head><body><div id="shell"><main><div id="banner"></div>
      <div id="scroller"><div id="table"></div></div></main></div></body></html>`);
  const main = page.locator('main');

  await layout('auto', '650px');
  expect(await horizontalOverflow(page), 'every scroller counts').toBe(250);
  expect(await pageOverflow(main), "the table's own scroller does not").toBe(0);

  await page.evaluate(() => {
    const banner = document.getElementById('banner');
    if (banner) banner.style.width = '700px';
  });
  expect(await pageOverflow(main), 'a shell around the content that scrolls').toBe(300);

  await page.setContent(`<!doctype html><html lang="en"><head><title>Wide</title><style>
    body { margin: 0; } #wide { width: 650px; height: 10px; }
  </style></head><body><main><div id="wide"></div></main></body></html>`);
  expect(await pageOverflow(main), 'the document itself').toBe(250);
});

test('animations are waited for until they end, and an endless one does not hold the wait', async ({
  page,
}) => {
  await page.setContent(`<!doctype html><html lang="en"><head><title>Fade</title><style>
    @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
    #hint { animation: fade 300ms linear; }
    #spinner { animation: fade 1s linear infinite; }
  </style></head><body><p id="hint">Hint</p><p id="spinner">Spinner</p></body></html>`);
  const opacity = () =>
    page.locator('#hint').evaluate((element) => Number(getComputedStyle(element).opacity));

  await animationsFinished(page);
  expect(await opacity(), 'the fade has ended').toBe(1);
});

test('a settled overflow waits out a moment of width, and keeps one that lasts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 300 });
  await page.setContent(`<!doctype html><html lang="en"><head><title>Settling</title></head>
    <body style="margin: 0"><div id="wide" style="width: 650px; height: 10px"></div></body></html>`);
  expect(await settledHorizontalOverflow(page, 100), 'an overflow that lasts').toBe(250);

  await page.evaluate(() => {
    setTimeout(() => document.getElementById('wide')?.remove(), 150);
  });
  expect(await settledHorizontalOverflow(page), 'an overflow gone within the window').toBe(0);
});

test('a page has settled its fonts once their downloads ended, also one that failed', async ({
  page,
}) => {
  let answered = false;
  await page.route('http://fonts.test/**', async (route) => {
    if (!route.request().url().endsWith('.woff2'))
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="en"><head><title>Fonts</title><style>
          @font-face { font-family: Slow; src: url(/slow.woff2); }
          p { font-family: Slow, serif; }</style></head><body><p>Text</p></body></html>`,
      });
    await new Promise((done) => setTimeout(done, 400));
    answered = true;
    return route.fulfill({ status: 404 });
  });
  await page.goto('http://fonts.test/', { waitUntil: 'commit' });
  await expect(page.getByText('Text')).toBeVisible();
  await fontsSettled(page);
  expect(answered).toBe(true);
});

test('an image that did not load is named, and one that did is not', async ({ page }) => {
  const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  await page.setContent(`<!doctype html><html lang="en"><head><title>Images</title></head><body>
    <img alt="good" src="${pixel}"><img alt="broken" src="data:image/gif;base64,broken">
  </body></html>`);
  await expect.poll(() => unloadedImages(page.getByRole('img', { name: 'good' }))).toEqual([]);
  await expect
    .poll(() => unloadedImages(page.getByRole('img', { name: 'broken' })))
    .toEqual(['data:image/gif;base64,broken']);
});

test('an element past either edge of the viewport is named with how far, and one inside is not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 300 });
  await page.setContent(`<!doctype html><html lang="en"><head><title>Cards</title><style>
      body { margin: 0; }
      #shelf { position: relative; width: 400px; height: 50px; overflow: hidden; }
      .card { position: absolute; top: 0; width: 100px; height: 50px; }
    </style></head><body><div id="shelf">
    <div class="card" style="left: 10px"></div>
    <div class="card" style="left: 350px"></div>
    <div class="card" style="left: -30px"></div>
    <div class="card" style="left: 300px"></div></div></body></html>`);
  expect(await pastTheWidth(page.locator('.card'))).toEqual([
    { index: 1, left: 0, right: 50 },
    { index: 2, left: 30, right: 0 },
  ]);
  // The page does not scroll, so only the measure of each card names them.
  expect(await horizontalOverflow(page), 'clipped by their shelf, so nothing scrolls').toBe(0);
});

test('text that runs past its box is measured, even where a clipping ancestor hides it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 300 });
  const card = (text: string, titleStyle = '', cardStyle = '') =>
    page.setContent(`<!doctype html><html lang="en"><head><title>Card</title><style>
      body { margin: 0; overflow: hidden; }
      #card { width: 200px; overflow: hidden; ${cardStyle} }
    </style></head><body><div id="card"><h1 style="margin: 0; font: 20px/1 monospace; ${titleStyle}">${text}</h1></div></body></html>`);

  await card('fits');
  expect((await textSpill(page.locator('h1'))).box).toBeLessThanOrEqual(0);

  await card('x'.repeat(80));
  const spill = await textSpill(page.locator('h1'), page.locator('#card'));
  expect(spill.box, 'past the card').toBeGreaterThan(0);
  expect(spill.viewport, 'past the viewport').toBeGreaterThan(0);
  expect(await horizontalOverflow(page), 'clipped, so nothing scrolls').toBe(0);

  await card('x'.repeat(80), 'overflow: hidden');
  expect(
    (await textSpill(page.locator('h1'), page.locator('#card'))).box,
    'a plain clip on the title still spills',
  ).toBeGreaterThan(0);

  await card('x'.repeat(80), 'overflow: hidden; text-overflow: ellipsis');
  const shortened = await textSpill(page.locator('h1'), page.locator('#card'));
  expect(shortened.box, 'an ellipsis keeps it inside the card').toBeLessThanOrEqual(0);
  expect(shortened.viewport, 'and inside the viewport').toBeLessThanOrEqual(0);

  await card('x'.repeat(80), '', 'text-overflow: ellipsis');
  expect(
    (await textSpill(page.locator('h1'), page.locator('#card'))).box,
    'an ellipsis on an ancestor does not shorten the title, a block of its own',
  ).toBeGreaterThan(0);

  await page.setContent(`<!doctype html><html lang="en"><head><title>Inline block</title></head><body style="margin: 0">
    <p style="width: 300px; margin: 0; font: 20px/1 monospace">Hi <span style="display: inline-block; width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: top">${'x'.repeat(80)}</span></p></body></html>`);
  expect(
    (await textSpill(page.locator('span'), page.locator('p'))).box,
    'an inline-block shortens its own text',
  ).toBeLessThanOrEqual(0);

  await page.setContent(`<!doctype html><html lang="en"><head><title>Inline</title></head><body style="margin: 0">
    <p style="width: 200px; margin: 0; overflow: hidden; text-overflow: ellipsis; font: 20px/1 monospace">Hi <span>${'x'.repeat(80)}</span></p></body></html>`);
  expect(
    (await textSpill(page.locator('span'), page.locator('p'))).box,
    'an inline element is shortened by the block it sits in',
  ).toBeLessThanOrEqual(0);
});
