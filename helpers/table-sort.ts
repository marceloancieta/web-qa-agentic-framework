// Whether a table really sorts. A header that turns its arrow and sets `aria-sort` says that it
// sorted; only the rows show it. `expectSorts` activates the control of a column, waits for the rows
// and compares them with each other in the direction asked for:
//
//     // in the page object
//     price = tableColumn(this.table, this.table.getByRole('columnheader', { name: 'Price' }));
//     // in the spec
//     await expectSorts(catalogue.price, {
//       direction: 'ascending',
//       as: { number: { decimal: '.', thousands: ',' } },
//     });
//
// It works on a table, on a grid built from roles, and on a list whose sort control is somewhere else
// (`listColumn`). A control that goes round (ascending, descending) is activated once per call, so the
// second direction is a second call.
//
// The rows compared are the ones on the page. In a table with pages the helper proves the order within
// the page shown, and nothing about the pages before and after it: a table that sorts only the rows it
// has loaded passes. A case that claims the whole set is sorted compares the pages with each other, or
// with what the pack's api/ client reads.
//
// Equal values may come in any order. The rows before the control is used matter as well: when they
// hold fewer than two different values, or are in the order asked for already, a pass would prove
// nothing, and the helper fails saying so. The case then needs other data, or another sort before it.

import type { Locator } from '@playwright/test';

export type SortDirection = 'ascending' | 'descending';

/** What a value of a column is compared as; strings compare by code unit. */
export type Comparable = number | bigint | string | Date;

/**
 * How the texts of a column are compared, one of:
 * - `text`: in the alphabetical order of a locale. Letter case is not an order, so `apple` and
 *   `Apple` are equal; `numeric` puts `Item 9` before `Item 10`;
 * - `number`: with the separators the application writes. A currency or a unit may surround the
 *   number when it is the same in every row;
 * - `date`: a function of the pack that reads the application's format;
 * - `value`: a function of the pack for anything else, such as a size (`2 MB` after `900 KB`), a
 *   duration or a priority.
 */
export type SortKind =
  | { text: { locale: string; numeric?: boolean } }
  | { number: { decimal: string; thousands?: string } }
  | { date: (text: string) => Date }
  | { value: (text: string) => Comparable };

/** A column that can be sorted: what its cells say, top to bottom, and how its sort is used. */
export interface SortableColumn {
  /** The text of every cell of the column, read in one step so no render falls between two. */
  texts(): Promise<string[]>;
  /** Use the sort control once. */
  activate(): Promise<void>;
}

/**
 * Runs in the page: what each cell says, or its accessible label when it shows a picture. The
 * elements are the cells, or rows when `position` gives the column to read in each one.
 */
function cellTexts(elements: Element[], position: number | null): string[] {
  const cellOf = (row: Element, at: number): Element => {
    let end = 0;
    for (const cell of row.querySelectorAll(
      'td, th, [role=cell], [role=gridcell], [role=rowheader]',
    )) {
      if (cell.closest('tr, [role=row]') !== row) continue;
      end += (cell as HTMLTableCellElement).colSpan || 1;
      if (end > (position ?? 0)) return cell;
    }
    throw new Error(`Row ${at + 1} has no cell in the column.`);
  };
  return elements.map((element, at) => {
    const cell = position === null ? element : cellOf(element, at);
    const shown = (cell as HTMLElement).innerText.trim();
    if (shown) return shown;
    const labelled = cell.matches('[aria-label]')
      ? cell
      : cell.querySelector('[aria-label], img[alt]');
    return (labelled?.getAttribute('aria-label') ?? labelled?.getAttribute('alt') ?? '').trim();
  });
}

/**
 * The column of a table or of a grid under `header`, one of its column headers. Its rows are the
 * table's rows without a column header; pass `rows` when some of them are not data, such as a row of
 * totals. Cells are counted with their `colspan`; a table that uses `rowspan` gives a `SortableColumn`
 * of its own. The control is the only button of the header, or the header itself; pass `control` when the
 * header has more buttons.
 */
export function tableColumn(
  table: Locator,
  header: Locator,
  options: { rows?: Locator; control?: Locator } = {},
): SortableColumn {
  const rows =
    options.rows ??
    table.getByRole('row').filter({ hasNot: table.page().getByRole('columnheader') });
  return {
    async texts() {
      const position = await header.evaluate((element) => {
        const cells = 'th, td, [role=columnheader], [role=cell], [role=gridcell], [role=rowheader]';
        const row = element.closest('tr, [role=row]');
        let before = 0;
        for (const cell of row?.querySelectorAll(cells) ?? []) {
          if (cell === element) return before;
          if (cell.closest('tr, [role=row]') === row)
            before += (cell as HTMLTableCellElement).colSpan || 1;
        }
        return -1;
      });
      if (position < 0) throw new Error('The header of the column is not in a row of the table.');
      return rows.evaluateAll(cellTexts, position);
    },
    async activate() {
      if (options.control) return options.control.click();
      const buttons = header.getByRole('button');
      const count = await buttons.count();
      if (count > 1)
        throw new Error(`The header has ${count} buttons; pass the one that sorts as \`control\`.`);
      await (count === 1 ? buttons : header).click();
    },
  };
}

/**
 * The column of a list: `cells` has one element per row, such as the price of each product, and
 * `activate` uses the sort control, wherever it is.
 */
export function listColumn(cells: Locator, activate: () => Promise<void>): SortableColumn {
  return { texts: () => cells.evaluateAll(cellTexts, null), activate };
}

const quoted = (text: string) => JSON.stringify(text);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Every kind of space, the ones that never break included, is one plain space. */
const plain = (text: string) => text.replace(/\s/g, ' ');

/** A reader of numbers with these separators; `unit` is what surrounds the digits. */
function numberReader({ decimal, thousands }: { decimal: string; thousands?: string }) {
  if (!decimal || decimal === thousands)
    throw new Error('A number needs a decimal separator that is not the thousands separator.');
  const grouped = thousands
    ? `\\d{1,3}(?:${escaped(plain(thousands))}\\d{2,3})*${escaped(plain(thousands))}\\d{3}|`
    : '';
  const pattern = new RegExp(`^(\\D*?)((?:${grouped}\\d+)(?:${escaped(decimal)}\\d+)?)(\\D*)$`);
  return (text: string) => {
    const match = pattern.exec(plain(text));
    const [, prefix = '', number = '', suffix = ''] = match ?? [];
    const around = `${prefix}|${suffix}`;
    const signs = around.match(/[-\u2212]/g)?.length ?? 0;
    // A separator left outside the digits means that the number was not read whole.
    const loose = [decimal, thousands ? plain(thousands) : decimal].some(
      (separator) => separator !== ' ' && prefix.endsWith(separator),
    );
    if (!match || signs > 1 || loose || /[()]/.test(around))
      throw new Error(
        `${quoted(text)} is not a number with decimal ${quoted(decimal)}` +
          `${thousands ? ` and thousands ${quoted(thousands)}` : ''}`,
      );
    const digits = number
      .split(decimal)
      .map((part) => part.replace(/\D/g, ''))
      .join('.');
    return {
      value: Number(digits) * (signs ? -1 : 1),
      unit: around.replace(/[-\u2212\s]/g, ''),
    };
  };
}

/** A comparison of the texts of a column. Each text is read, so one that cannot be throws. */
function comparer(as: SortKind): (texts: string[]) => (a: number, b: number) => number {
  if ('text' in as) {
    const { locale, numeric = false } = as.text;
    const collator = new Intl.Collator(locale, { numeric, sensitivity: 'accent' });
    return (texts) => (a, b) => collator.compare(texts[a] ?? '', texts[b] ?? '');
  }
  let read: (texts: string[]) => Comparable[];
  if ('number' in as) {
    const number = numberReader(as.number);
    read = (texts) => {
      const numbers = texts.map(number);
      const units = [...new Set(numbers.map(({ unit }) => unit))];
      if (units.length > 1)
        throw new Error(
          `the numbers have different units (${units.map(quoted).join(', ')}); compare them with \`value\``,
        );
      return numbers.map(({ value }) => value);
    };
  } else {
    const convert: (text: string) => Comparable = 'date' in as ? as.date : as.value;
    read = (texts) => texts.map(convert);
  }
  return (texts) => {
    const values = read(texts).map((value, i) => {
      const comparable = value instanceof Date ? value.getTime() : value;
      if (comparable === undefined || comparable === null || Number.isNaN(comparable))
        throw new Error(
          `${quoted(texts[i] ?? '')} was read as ${String(value)}, which has no order`,
        );
      return comparable;
    });
    return (a, b) => {
      const [first, second] = [values[a], values[b]];
      if (first === undefined || second === undefined || first === second) return 0;
      return first < second ? -1 : 1;
    };
  };
}

/** How many different values there are, and the first row that breaks the order, or -1. */
function orderOf(texts: string[], compare: ReturnType<typeof comparer>, direction: SortDirection) {
  const between = compare(texts);
  const sign = direction === 'ascending' ? 1 : -1;
  const rows = texts.map((_, i) => i);
  return {
    varied: rows.some((i) => between(0, i) !== 0),
    breaksAt: rows.findIndex((i) => i > 0 && sign * between(i - 1, i) > 0),
  };
}

const PAUSE_MS = 100;
const pause = () => new Promise((done) => setTimeout(done, PAUSE_MS));
const same = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * Use the sort control of a column once and check that its rows are then in `direction`. Fails when
 * they are not within `timeout` milliseconds (5000), also when only the arrow or `aria-sort` changed,
 * and when the rows could not prove an order (see the top of this file).
 */
export async function expectSorts(
  column: SortableColumn,
  { direction, as, timeout = 5_000 }: { direction: SortDirection; as: SortKind; timeout?: number },
): Promise<void> {
  const compare = comparer(as);
  const list = (texts: string[]) => texts.map(quoted).join(', ') || 'no rows';

  // The rows before, once they are there and two reads agree.
  let deadline = Date.now() + timeout;
  let before = await column.texts();
  for (;;) {
    await pause();
    const again = await column.texts();
    const settled = again.length > 0 && same(before, again);
    before = again;
    if (settled || Date.now() > deadline) break;
  }
  const start = orderOf(before, compare, direction);
  if (!start.varied)
    throw new Error(
      `The rows cannot prove an order: the column has fewer than two different values (${list(before)}).`,
    );
  if (start.breaksAt < 0)
    throw new Error(
      `The rows cannot prove an order: they are ${direction} before the sort is used (${list(before)}).`,
    );

  await column.activate();

  // Two reads in a row must agree, so a table caught halfway through a render does not pass.
  deadline = Date.now() + timeout;
  let previous: string[] | null = null;
  let problem: string;
  for (;;) {
    const texts = await column.texts();
    try {
      const { varied, breaksAt } = orderOf(texts, compare, direction);
      if (same(texts, before))
        problem = `the rows did not move, whatever the control shows (${list(texts)})`;
      else if (breaksAt > 0)
        problem =
          `row ${breaksAt} (${quoted(texts[breaksAt - 1] ?? '')}) comes before row ${breaksAt + 1} ` +
          `(${quoted(texts[breaksAt] ?? '')}) in ${list(texts)}`;
      else if (!varied)
        problem = `the rows left have fewer than two different values (${list(texts)})`;
      else if (previous && same(previous, texts)) return;
      else problem = `the rows kept changing (${list(texts)})`;
    } catch (error) {
      // A placeholder of a table that is loading; it counts only when it is still there at the end.
      problem = (error as Error).message;
    }
    previous = texts;
    if (Date.now() > deadline)
      throw new Error(`The column is not ${direction} after its sort was used: ${problem}.`);
    await pause();
  }
}
