import { expect, test, type Page } from '@playwright/test';
import { expectSorts, listColumn, tableColumn, type SortKind } from '../table-sort';

type Row = [name: string, value: string];

interface TableOptions {
  /** What the header does to the rows; the arrow and `aria-sort` change with every click. */
  sort?: string;
  delayMs?: number;
  markup?: 'table' | 'grid';
}

const NUMERIC = 'Number(a[1].replace(/[^0-9.-]/g, "")) - Number(b[1].replace(/[^0-9.-]/g, ""))';

/** A table whose Value header sorts by `sort`, a comparison of the rows `a` and `b`, going round. */
async function showTable(page: Page, rows: Row[], options: TableOptions = {}): Promise<void> {
  const { sort = NUMERIC, delayMs = 0, markup = 'table' } = options;
  const cell = markup === 'table' ? ['<td>', '</td>'] : ['<div role="gridcell">', '</div>'];
  const row = markup === 'table' ? ['<tr>', '</tr>'] : ['<div role="row">', '</div>'];
  const head =
    markup === 'table'
      ? `<table><thead><tr><td></td><th>Name</th><th id="head"><button>Value</button></th></tr></thead>
         <tbody id="rows"></tbody></table>`
      : `<div role="grid"><div role="row"><span role="columnheader"></span>
         <span role="columnheader">Name</span><span role="columnheader" id="head">Value</span></div>
         <div role="rowgroup" id="rows"></div></div>`;
  await page.setContent(`<!doctype html><html lang="en"><head><title>Table</title></head><body>${head}
    <script>{
      const data = ${JSON.stringify(rows)};
      const head = document.getElementById('head');
      const draw = () => {
        document.getElementById('rows').innerHTML = data
          .map((r) => ${JSON.stringify(row[0])} + ['', ...r].map((c) =>
            ${JSON.stringify(cell[0])} + c + ${JSON.stringify(cell[1])}).join('') +
            ${JSON.stringify(row[1])}).join('');
      };
      draw();
      head.addEventListener('click', () => {
        const down = head.getAttribute('aria-sort') === 'ascending';
        head.setAttribute('aria-sort', down ? 'descending' : 'ascending');
        setTimeout(() => {
          data.sort((a, b) => (down ? -1 : 1) * (${sort}));
          draw();
        }, ${delayMs});
      });
    }</script></body></html>`);
}

const valueColumn = (page: Page, role: 'table' | 'grid' = 'table') =>
  tableColumn(page.getByRole(role), page.getByRole('columnheader', { name: 'Value' }));

const NUMBER: SortKind = { number: { decimal: '.', thousands: ',' } };
const PRICES: Row[] = [
  ['pear', '$1,200.00'],
  ['apple', '$9.50'],
  ['fig', '$30.00'],
];

for (const markup of ['table', 'grid'] as const) {
  test(`a ${markup} that sorts passes in both directions, also when the rows come late`, async ({
    page,
  }) => {
    await showTable(page, PRICES, { markup, delayMs: 250 });
    const column = valueColumn(page, markup);
    await expectSorts(column, { direction: 'ascending', as: NUMBER });
    expect(await column.texts()).toEqual(['$9.50', '$30.00', '$1,200.00']);
    await expectSorts(column, { direction: 'descending', as: NUMBER });
  });
}

test('it fails when only the arrow and aria-sort change', async ({ page }) => {
  await showTable(page, PRICES, { sort: '0' });
  const sorts = expectSorts(valueColumn(page), {
    direction: 'ascending',
    as: NUMBER,
    timeout: 400,
  });
  await expect(sorts).rejects.toThrow(
    /not ascending .*the rows did not move, whatever the control/,
  );
  await expect(page.getByRole('columnheader', { name: 'Value' })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
});

test('it fails on the wrong order, and on numbers sorted as text', async ({ page }) => {
  const check = (direction: 'ascending' | 'descending') =>
    expectSorts(valueColumn(page), { direction, as: NUMBER, timeout: 400 });
  await showTable(page, PRICES);
  await expect(check('descending')).rejects.toThrow(/not descending .*row 1 \("\$9\.50"\) comes/);
  await showTable(page, PRICES, { sort: 'a[1] < b[1] ? -1 : 1' });
  await expect(check('ascending')).rejects.toThrow(/row 1 \("\$1,200\.00"\) comes before row 2/);
});

test('it fails with its own message when the rows cannot prove an order', async ({ page }) => {
  const check = () =>
    expectSorts(valueColumn(page), { direction: 'ascending', as: NUMBER, timeout: 300 });
  await showTable(page, []);
  await expect(check()).rejects.toThrow(/cannot prove an order: .*fewer than two .*\(no rows\)/);
  await showTable(page, [
    ['a', '5'],
    ['b', '5.00'],
  ]);
  await expect(check()).rejects.toThrow(/fewer than two different values \("5", "5\.00"\)/);
  await showTable(page, [
    ['a', '5'],
    ['b', '6'],
  ]);
  await expect(check()).rejects.toThrow(/they are ascending before the sort is used/);
});

test('equal values may come in any order', async ({ page }) => {
  await showTable(
    page,
    [
      ['first', '7'],
      ['second', '3'],
      ['third', '7.0'],
      ['fourth', '3'],
    ],
    { sort: `(${NUMERIC}) || (a[0] < b[0] ? 1 : -1)` },
  );
  await expectSorts(valueColumn(page), { direction: 'ascending', as: NUMBER });
});

test('a list is sorted from a control outside it', async ({ page }) => {
  await page.setContent(`<!doctype html><html lang="en"><head><title>List</title></head><body>
    <label>Sort <select><option>Newest</option><option>Name</option></select></label>
    <ul><li><b>zebra</b> 1</li><li><b>Éclair</b> 2</li><li><b>apple</b> 3</li><li><b>fig</b> 4</li></ul>
    <script>
      document.querySelector('select').addEventListener('change', () => {
        const list = document.querySelector('ul');
        [...list.children]
          .sort((a, b) => a.textContent.localeCompare(b.textContent, 'fr'))
          .forEach((item) => list.append(item));
      });
    </script></body></html>`);
  const names = listColumn(page.locator('li b'), async () => {
    await page.getByLabel('Sort').selectOption('Name');
  });
  await expectSorts(names, { direction: 'ascending', as: { text: { locale: 'fr' } } });
  expect(await names.texts()).toEqual(['apple', 'Éclair', 'fig', 'zebra']);
});

/** A column over fixed texts: `before`, then `after` once its control is used. */
function fixed(before: string[], after: string[]) {
  let texts = before;
  return {
    texts: async () => texts,
    activate: async () => {
      texts = after;
    },
  };
}
const sorts = (before: string[], after: string[], as: SortKind) =>
  expectSorts(fixed(before, after), { direction: 'ascending', as, timeout: 250 });

test('rows that vanish with the sort, or that never settle, prove nothing', async () => {
  await expect(sorts(['2', '1', '3'], ['1'], NUMBER)).rejects.toThrow(
    /the rows left have fewer than two different values \("1"\)/,
  );
  let used = false;
  let last = 1;
  const restless = {
    texts: async () => (used ? ['1', String((last += 1))] : ['2', '1']),
    activate: async () => {
      used = true;
    },
  };
  await expect(
    expectSorts(restless, { direction: 'ascending', as: NUMBER, timeout: 250 }),
  ).rejects.toThrow(/the rows kept changing/);
});

test("dates and other kinds of value are read by the pack's function", async () => {
  const date = (text: string) => {
    const [day = NaN, month = NaN, year = NaN] = text.split('/').map(Number);
    return new Date(Date.UTC(year, month - 1, day));
  };
  await sorts(['01/03/2026', '15/01/2026'], ['15/01/2026', '01/03/2026'], { date });
  await expect(
    sorts(['15/01/2026', '01/03/2026', '02/01/2026'], ['01/03/2026', '02/01/2026', '15/01/2026'], {
      date,
    }),
  ).rejects.toThrow(/row 1 \("01\/03\/2026"\) comes before row 2/);
  await expect(sorts(['soon', '01/03/2026'], [], { date })).rejects.toThrow(/"soon" was read as/);

  const priorities = ['low', 'medium', 'high'];
  const value = (text: string) => priorities.indexOf(text);
  await sorts(['high', 'low', 'medium'], ['low', 'medium', 'high'], { value });
});

test('numbers are read with their separators, and what is not one number is refused', async () => {
  const european: SortKind = { number: { decimal: ',', thousands: '.' } };
  await sorts(['1.200,5 €', '-3 €', '90 €'], ['-3 €', '90 €', '1.200,5 €'], european);
  const spaced: SortKind = { number: { decimal: ',', thousands: ' ' } };
  await sorts(['1\u202f200', '90'], ['90', '1\u202f200'], spaced);
  await sorts(['Rs. 500', 'Rs. 20'], ['Rs. 20', 'Rs. 500'], NUMBER);
  for (const text of ['1.5', '3 of 10', '', 'n/a', '(5)'])
    await expect(sorts([text, '2'], [], european), text).rejects.toThrow(/is not a number with/);
  await expect(sorts(['2 MB', '900 KB'], [], NUMBER)).rejects.toThrow(
    /different units \("\|MB", "\|KB"\); compare them with `value`/,
  );
  await expect(sorts(['1', '2'], [], { number: { decimal: ',', thousands: ',' } })).rejects.toThrow(
    /not the thousands separator/,
  );
});

test('text follows the locale, and letter case is not an order', async () => {
  await sorts(['b', 'Apple', 'apple'], ['apple', 'Apple', 'b'], { text: { locale: 'en' } });
  await expect(sorts(['Apple', 'apple'], [], { text: { locale: 'en' } })).rejects.toThrow(
    /fewer than two different values/,
  );
  const items = ['Item 9', 'Item 10'];
  await sorts(['Item 10', 'Item 9'], items, { text: { locale: 'en', numeric: true } });
  // In Swedish ä comes after z; in German it is beside a.
  await sorts(['ä', 'z'], ['z', 'ä'], { text: { locale: 'sv' } });
  await expect(sorts(['z', 'ä', 'b'], ['b', 'z', 'ä'], { text: { locale: 'de' } })).rejects.toThrow(
    /"z"\) comes before/,
  );
});

test('the column follows colspans, labels stand for pictures, and a row of totals can be left out', async ({
  page,
}) => {
  await page.setContent(`<!doctype html><html lang="en"><head><title>Stock</title></head><body><table>
    <tr><th colspan="2">Product</th><th>Stock <button>Filter</button><button>Sort</button></th></tr>
    <tr class="item"><td>1</td><td>fig</td><td><img alt="full" src="data:,"></td></tr>
    <tr class="item"><td colspan="2">pear</td><td aria-label="empty"></td></tr>
    <tr><td></td><td>Total</td><td>2 products</td></tr></table></body></html>`);
  const table = page.getByRole('table');
  const header = page.getByRole('columnheader', { name: 'Stock' });
  expect(await tableColumn(table, header).texts()).toEqual(['full', 'empty', '2 products']);
  const column = tableColumn(table, header, {
    rows: page.locator('.item'),
    control: page.getByRole('button', { name: 'Sort' }),
  });
  expect(await column.texts()).toEqual(['full', 'empty']);
  await column.activate();
  await expect(tableColumn(table, header).activate()).rejects.toThrow(/2 buttons; pass the one/);
});
