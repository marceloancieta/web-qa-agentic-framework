// The shop's English messages served pseudo-localized (I18N, helpers/pseudo-locale.ts): every
// message accented, 40 % longer and between markers. The page loads `en.json` first in every
// language, so this is the file a pseudo-localized run rewrites.

import type { Page } from '@playwright/test';
import { servePseudoLocalized } from '../../../helpers/pseudo-locale';

/** The English messages, the file every page loads first. */
export const ENGLISH_MESSAGES = /\/assets\/i18n\/en\.json$/;

/**
 * Serve the English messages pseudo-localized. Returns the URLs it rewrote, so a case proves the
 * page loaded them before it judges what the page shows.
 */
export async function pseudoLocalizedMessages(page: Page): Promise<string[]> {
  return servePseudoLocalized(page, (url) => ENGLISH_MESSAGES.test(url.pathname));
}
