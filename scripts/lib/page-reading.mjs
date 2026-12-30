// When a page can be read: used by the walk of the app map and by a look at one page.

const SETTLE_MS = 300;
const SETTLE_TRIES = 10;
const QUIET = { timeout: 5_000 };

/**
 * Wait until a page that loaded has something to read. A page its scripts render can still be empty
 * when the network first goes quiet: wait for a heading or the main landmark, then for the requests
 * the rendered page starts. A page that never gets there is read as it is.
 */
export async function pageReady(page) {
  await page.waitForLoadState('networkidle', QUIET).catch(() => {});
  await page
    .locator('h1, h2, [role="heading"], main, [role="main"]')
    .first()
    .waitFor(QUIET)
    .catch(() => {});
  await page.waitForLoadState('networkidle', QUIET).catch(() => {});
}

/**
 * The accessibility tree of the page once it stops changing: the same snapshot twice in a row,
 * SETTLE_MS apart, or the last one after SETTLE_TRIES. A page its scripts render can show its
 * heading a moment before its form, after the network has gone quiet.
 */
export async function settledSnapshot(page) {
  let previous = await page.locator('body').ariaSnapshot();
  for (let tries = 0; tries < SETTLE_TRIES; tries++) {
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    const current = await page.locator('body').ariaSnapshot();
    if (current === previous) return current;
    previous = current;
  }
  return previous;
}
