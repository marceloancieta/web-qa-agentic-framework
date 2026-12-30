import { expect, test } from '@playwright/test';
import { csvProblems, readCsv } from '../files';

const comma = { separator: ',' };

test('columns and rows are read, with the separator the pack names', () => {
  const csv = readCsv('name;total\r\napple;1,5\r\npear;2\r\n', { separator: ';' });
  expect(csv.columns).toEqual(['name', 'total']);
  expect(csv.rows).toEqual([
    ['apple', '1,5'],
    ['pear', '2'],
  ]);
  expect(csv.values('total')).toEqual(['1,5', '2']);
  expect(readCsv('a\tb\n1\t2', { separator: '\t' }).rows).toEqual([['1', '2']]);
});

test('quoted fields keep separators, quotes and line breaks; a byte order mark is left out', () => {
  const csv = readCsv(
    '\uFEFF"name",note\n"Smith, Ann","says ""hi""\r\nand leaves"\n"",5" pipe\n',
    comma,
  );
  expect(csv.columns).toEqual(['name', 'note']);
  expect(csv.rows).toEqual([
    ['Smith, Ann', 'says "hi"\r\nand leaves'],
    ['', '5" pipe'],
  ]);
});

test('blank lines at the end are not rows; an empty field at the end is one', () => {
  expect(readCsv('a,b\n1,\n\n\r\n', comma).rows).toEqual([['1', '']]);
  expect(readCsv('a\n1\n2', comma).rows).toEqual([['1'], ['2']]);
});

test('a malformed file is refused with its line', () => {
  expect(() => readCsv('', comma)).toThrow(/the file is empty/);
  expect(() => readCsv('\uFEFF\n', comma)).toThrow(/the file is empty/);
  expect(() => readCsv('a,b\n1,"2\n3,4\n', comma)).toThrow(/opened on line 2 is never closed/);
  expect(() => readCsv('a,b\n"1"x,2\n', comma)).toThrow(/line 2 has text after a closing quote/);
  // The line counts the breaks inside the quoted field above it.
  expect(() => readCsv('a,b\n"1\n1",2\n3\n', comma)).toThrow(/line 4 has 1 field\(s\) for 2/);
  for (const separator of ['', ';;', '"', '\n'])
    expect(() => readCsv('a', { separator })).toThrow(/must be one character/);
  const csv = readCsv('a,b,b\n1,2,3\n', comma);
  expect(() => csv.values('c')).toThrow(/no column "c": a, b, b/);
  expect(() => csv.values('b')).toThrow(/more than one column "b"/);
});

test('a header without data and a missing column are problems', () => {
  const check = (text: string) => csvProblems(text, { ...comma, columns: ['name', 'total'] });
  expect(check('name,total\n')).toEqual(['The CSV holds its header and no data.']);
  expect(check('name,total\n\n')).toEqual(['The CSV holds its header and no data.']);
  expect(check('name,total\n,\n')).toEqual(['The CSV holds its header and no data.']);
  expect(check('name,qty\napple,2\n')).toEqual([
    'The CSV has no column "total"; it has: name, qty.',
  ]);
  // Another separator than the pack names leaves one column with everything in it.
  expect(check('name;total\napple;2\n')).toHaveLength(2);
  expect(check('')).toEqual(['The CSV is not readable: the file is empty.']);
});

test('valid files that look like a problem pass', () => {
  const check = (text: string) => csvProblems(text, { ...comma, columns: ['name', 'total'] });
  expect(check('name,total\napple,2')).toEqual([]);
  expect(check('total,extra,name\n2,,apple\n')).toEqual([]);
  expect(check('\uFEFF"name","total"\r\n"line one\r\nline two",0\r\n')).toEqual([]);
  expect(check('name,total\nname,total\n')).toEqual([]);
});
