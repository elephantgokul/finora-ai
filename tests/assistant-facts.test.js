import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateAssistantFacts } from '../supabase/functions/_shared/assistant-facts.js';

test('assistant facts include monthly and current-month amounts without mixing currencies', () => {
  const facts = aggregateAssistantFacts({
    expenses: [
      { amount: 120, currency: 'INR', transaction_date: '2026-12-02', category_id: 'c1', vendor_id: 'v1' },
      { amount: 30, currency: 'USD', transaction_date: '2026-12-03', category_id: 'c1', vendor_id: 'v2' },
      { amount: 40, currency: 'INR', transaction_date: '2026-11-30', category_id: 'c2', vendor_id: 'v1' }
    ],
    transactions: [
      { amount: 500, currency: 'INR', direction: 'inflow', transaction_date: '2026-12-04' },
      { amount: 70, currency: 'USD', direction: 'outflow', transaction_date: '2026-12-04' }
    ],
    categoryNames: new Map([['c1', 'Software'], ['c2', 'Travel']]),
    vendorNames: new Map([['v1', 'Acme'], ['v2', 'Northwind']]),
    windowStart: '2026-01-01',
    today: '2026-12-12'
  });

  assert.deepEqual(facts.current_month_expenses_by_currency, { INR: 120, USD: 30 });
  assert.deepEqual(facts.current_month_income_by_currency, { INR: 500 });
  assert.deepEqual(facts.monthly_expenses_by_currency, {
    '2026-12': { INR: 120, USD: 30 },
    '2026-11': { INR: 40 }
  });
  assert.deepEqual(facts.current_month_expenses_by_category, [
    { label: 'INR · Software', amount: 120 },
    { label: 'USD · Software', amount: 30 }
  ]);
  assert.equal(facts.data_truncated, false);
});

test('assistant facts report an explicit truncation marker', () => {
  const facts = aggregateAssistantFacts({ today: '2026-12-12', dataTruncated: true });
  assert.equal(facts.data_truncated, true);
});
