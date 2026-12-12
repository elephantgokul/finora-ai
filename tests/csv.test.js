import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCsv } from '../js/utils.js';

test('buildCsv quotes commas, double quotes, and line breaks', () => {
  const csv = buildCsv([
    { name: 'Acme, Inc.', note: 'He said "paid"\r\nnext line' },
    { name: 'Northwind', note: '' }
  ], [
    { label: 'Vendor', value: 'name' },
    { label: 'Notes', value: 'note' }
  ]);

  assert.equal(csv, '"Vendor","Notes"\r\n"Acme, Inc.","He said ""paid""\r\nnext line"\r\n"Northwind",""');
});

test('buildCsv supports computed values and empty reports', () => {
  assert.equal(buildCsv([{ amount: 10 }], [{ label: 'Total', value: row => row.amount * 2 }]), '"Total"\r\n"20"');
  assert.equal(buildCsv([], [{ label: 'Name', value: 'name' }]), '"Name"');
});
