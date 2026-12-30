// Upload and download. Uploads use files built in memory, so no sample file with real content sits
// in the repository; downloads are saved under the test's output folder and read back. A CSV is also
// checked by its content, since one with a header and no rows has a name, a size and a text too.

import { readFile, stat } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';

export interface FilePayload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/** A file to pass to `setInputFiles`, built from text or bytes. */
export function fileFrom(
  name: string,
  content: string | Buffer,
  mimeType = 'text/plain',
): FilePayload {
  return {
    name,
    mimeType,
    buffer: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'),
  };
}

/** A file of `bytes` bytes, for size limits. */
export function fileOfSize(
  name: string,
  bytes: number,
  mimeType = 'application/octet-stream',
): FilePayload {
  return { name, mimeType, buffer: Buffer.alloc(bytes, 0x61) };
}

export interface Downloaded {
  name: string;
  path: string;
  size: number;
  text(): Promise<string>;
}

/** Run `trigger` (the click that starts the download) and return the saved file. */
export async function downloadFrom(
  page: Page,
  testInfo: TestInfo,
  trigger: () => Promise<void>,
): Promise<Downloaded> {
  const [download] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const failure = await download.failure();
  if (failure) throw new Error(`The download of ${download.url()} failed: ${failure}.`);
  const name = download.suggestedFilename();
  const path = testInfo.outputPath('downloads', name);
  await download.saveAs(path);
  const { size } = await stat(path);
  return { name, path, size, text: () => readFile(path, 'utf8') };
}

/** A CSV as read: its columns, and each row's fields in the order of the columns. */
export interface Csv {
  columns: string[];
  rows: string[][];
  /** The fields of one column, top to bottom; throws when it is missing or repeated. */
  values(column: string): string[];
}

/** How the application writes its CSV: the character between two fields. */
export interface CsvFormat {
  separator: string;
}

/**
 * The records of a CSV text, each with the line it starts on. A quoted field may hold the
 * separator, line breaks and quotes written twice; a quote inside an unquoted field is text.
 */
function csvRecords(text: string, separator: string): { line: number; fields: string[] }[] {
  const records: { line: number; fields: string[] }[] = [];
  const end = text.length;
  let at = text.startsWith('\uFEFF') ? 1 : 0;
  let line = 1;
  while (at < end) {
    const record = { line, fields: [] as string[] };
    for (;;) {
      let field = '';
      if (text[at] === '"') {
        const opened = line;
        for (at += 1; ; at += 1) {
          if (at >= end)
            throw new Error(
              `The CSV is not readable: the quote opened on line ${opened} is never closed`,
            );
          if (text[at] === '"') {
            if (text[at + 1] !== '"') break;
            at += 1;
          } else if (text[at] === '\n' || (text[at] === '\r' && text[at + 1] !== '\n')) line += 1;
          field += text[at];
        }
        at += 1;
        if (at < end && ![separator, '\r', '\n'].includes(text.charAt(at)))
          throw new Error(`The CSV is not readable: line ${line} has text after a closing quote`);
      } else {
        while (at < end && ![separator, '\r', '\n'].includes(text.charAt(at))) field += text[at++];
      }
      record.fields.push(field);
      if (text[at] !== separator) break;
      at += 1;
    }
    records.push(record);
    if (text[at] === '\r' && text[at + 1] === '\n') at += 1;
    at += 1;
    line += 1;
  }
  return records;
}

/**
 * Read a CSV whose first record names the columns. A byte order mark and blank lines at the end are
 * left out. Throws on a file that is empty or malformed: a quote never closed, or a row with more
 * or fewer fields than there are columns.
 */
export function readCsv(text: string, { separator }: CsvFormat): Csv {
  if (separator.length !== 1 || /["\r\n]/.test(separator))
    throw new Error(`The CSV separator must be one character, got ${JSON.stringify(separator)}.`);
  const records = csvRecords(text, separator);
  while (records.length > 0 && records.at(-1)?.fields.join('') === '') {
    // A blank line has one empty field; `;;` is a row, though an empty one.
    if (records.at(-1)?.fields.length !== 1) break;
    records.pop();
  }
  const [header, ...body] = records;
  if (!header) throw new Error('The CSV is not readable: the file is empty.');
  const columns = header.fields;
  for (const { line, fields } of body) {
    if (fields.length !== columns.length)
      throw new Error(
        `The CSV is not readable: line ${line} has ${fields.length} field(s) for ${columns.length} column(s).`,
      );
  }
  const rows = body.map(({ fields }) => fields);
  return {
    columns,
    rows,
    values(column) {
      const index = columns.indexOf(column);
      if (index < 0 || columns.lastIndexOf(column) !== index)
        throw new Error(
          `The CSV has ${index < 0 ? 'no' : 'more than one'} column "${column}": ${columns.join(', ')}.`,
        );
      return rows.map((row) => row[index] ?? '');
    },
  };
}

/**
 * Why a downloaded CSV is not the file it claims to be, one line per problem and none for a good
 * one: it cannot be read, a column of `columns` is missing, or no row holds a value, as when an
 * export writes its header and nothing else. Other columns and another order are not problems.
 *
 *     expect(csvProblems(await file.text(), { separator: ';', columns: ['Name', 'Total'] })).toEqual([]);
 */
export function csvProblems(
  text: string,
  { separator, columns }: CsvFormat & { columns: string[] },
): string[] {
  let csv: Csv;
  try {
    csv = readCsv(text, { separator });
  } catch (error) {
    return [(error as Error).message];
  }
  const missing = columns.filter((column) => !csv.columns.includes(column));
  return [
    ...missing.map(
      (column) => `The CSV has no column "${column}"; it has: ${csv.columns.join(', ')}.`,
    ),
    ...(csv.rows.some((row) => row.some((field) => field.trim() !== ''))
      ? []
      : ['The CSV holds its header and no data.']),
  ];
}
