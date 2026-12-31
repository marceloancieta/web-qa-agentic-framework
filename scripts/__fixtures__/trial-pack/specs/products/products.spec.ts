// Products (contract docs/features/products.md): the list and its search.

import { ProductsPage } from '../../pages/products-page';
import { expect, test } from '../../fixtures';

test('TC-PRODUCTS-01 the page lists the 3 products, each with its price, and says "3 products" @smoke', async ({
  page,
}) => {
  const products = new ProductsPage(page);
  await products.open();

  await expect(products.products()).toHaveText([
    'Blue mug: $8.50',
    'Green mug: $9.00',
    'Wooden tray: $24.00',
  ]);
  await expect(products.count()).toHaveText('3 products');
});

test('TC-PRODUCTS-02 a search for "MUG" shows the 2 mugs only and says "2 products" @regression', async ({
  page,
}) => {
  const products = new ProductsPage(page);
  await products.open();
  await products.search('MUG');

  await expect(products.products()).toHaveText(['Blue mug: $8.50', 'Green mug: $9.00']);
  await expect(products.count()).toHaveText('2 products');
});

test('TC-PRODUCTS-03 a search for "lamp" says "No product matches your search." and shows no list @regression', async ({
  page,
}) => {
  const products = new ProductsPage(page);
  await products.open();
  await products.search('lamp');

  await expect(products.nothingFound()).toBeVisible();
  await expect(products.list()).toHaveCount(0);
});
