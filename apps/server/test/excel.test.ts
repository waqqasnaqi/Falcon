import { expect, it } from 'vitest';
import { UnreadableFile, readExcel, writeExcel } from '../src/excel.ts';

const sheet = (rows: any[][], kind: any = 'exact') => writeExcel([{ name: 'Data', tables: [{ columns: rows[0]!.map((header) => ({ header, kind })), rows: rows.slice(1) }] }]);
it('returns exactly the text it was given', () => {
  const rows = [['A', 'B'], ['00123', '12.50'], ['=1+1', '<b>&amp; "quotes"'], ['  spaces  ', 'line one\nline two\tend'], ['_x000D_', 'bell\u0007 return\r\n'], ['😀 عربي', '2027-01-31'], ['', 'last']];
  expect(readExcel(sheet(rows)).get('Data')).toEqual(rows);
});
it('writes real numbers, dates and totals', () => {
  const file = writeExcel([{ name: 'A/B: all', title: 'T', tables: [{ columns: [{ header: 'Day', kind: 'date' }, { header: 'Cost', kind: 'money', total: true }], rows: [['2027-01-31', 1.1], ['2027-02-01', { value: 2.2, tone: 'bad' }]] }] }]);
  expect(readExcel(file).get('A B  all')).toEqual([['T'], [], ['Day', 'Cost'], ['46418', '1.1'], ['46419', '2.2'], ['Total', '3.3']]);
});
it('refuses files that are not Excel', () => {
  for (const bad of [Buffer.from('hello'), Buffer.alloc(0), Buffer.from('PK\u0003\u0004 broken')]) expect(() => readExcel(bad)).toThrow(UnreadableFile);
});
