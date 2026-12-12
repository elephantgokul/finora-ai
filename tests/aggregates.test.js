import test from 'node:test';
import assert from 'node:assert/strict';
import { groupAggregateRows, monthlySeries, totalForKind } from '../services/aggregates.js';

test('aggregate totals keep kinds and currencies separate', () => {
  const rows = [
    { kind: 'inflow', currency: 'INR', amount: '120.50' },
    { kind: 'expense', currency: 'INR', amount: 20 },
    { kind: 'inflow', currency: 'USD', amount: 30 }
  ];
  assert.equal(totalForKind(rows, 'inflow', 'INR'), 120.5);
  assert.equal(totalForKind(rows, 'expense', 'INR'), 20);
  assert.equal(totalForKind(rows, 'inflow', 'USD'), 30);
});

test('monthly series covers the requested calendar months and aggregates server rows', () => {
  const rows = [
    { kind: 'inflow', currency: 'INR', transaction_date: '2026-11-04', amount: 12 },
    { kind: 'inflow', currency: 'INR', transaction_date: '2026-12-01', amount: 15 },
    { kind: 'inflow', currency: 'USD', transaction_date: '2026-12-02', amount: 900 }
  ];
  const result = monthlySeries(rows, 'inflow', 'INR', {
    monthCount: 3,
    now: new Date(2026, 11, 12)
  });
  assert.deepEqual(result.map(({ key, amount }) => ({ key, amount })), [
    { key: '2026-10', amount: 0 },
    { key: '2026-11', amount: 12 },
    { key: '2026-12', amount: 15 }
  ]);
});

test('aggregate row projection filters by currency and keeps nullable categories', () => {
  assert.deepEqual(groupAggregateRows([
    { category_id: null, currency: 'INR', total_amount: '42', transaction_count: '2', tax_amount: '4' },
    { category_id: 'other', currency: 'USD', total_amount: '10', transaction_count: 1 }
  ], 'category_id', 'INR'), [
    { key: null, total: 42, count: 2, tax: 4 }
  ]);
});
