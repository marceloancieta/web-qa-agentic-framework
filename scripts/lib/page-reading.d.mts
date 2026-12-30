import type { Page } from '@playwright/test';
export function pageReady(page: Page): Promise<void>;
export function settledSnapshot(page: Page): Promise<string>;
