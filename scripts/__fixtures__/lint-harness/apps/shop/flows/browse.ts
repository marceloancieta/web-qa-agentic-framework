import type { Page } from '@playwright/test';
import { CatalogPage } from '../pages/catalog-page';

export async function openCatalog(page: Page): Promise<CatalogPage> {
  const catalog = new CatalogPage(page);
  await catalog.open();
  return catalog;
}
