import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanExtraction, validIsoDate } from '../supabase/functions/_shared/extraction.js';

test('validIsoDate rejects malformed and impossible calendar dates', () => {
  assert.equal(validIsoDate('2026-02-28'), '2026-02-28');
  assert.equal(validIsoDate('2026-02-30'), null);
  assert.equal(validIsoDate('12/30/2026'), null);
});

test('cleanExtraction omits invalid dates, negative amounts, and unsupported currencies', () => {
  const result = cleanExtraction({
    invoice_date: '2026-02-30',
    due_date: '2026-03-01',
    currency: 'XYZ',
    subtotal: -10,
    tax_amount: 2,
    total_amount: 12,
    amount_paid: 0,
    balance_due: 12,
    payment_status: 'unpaid'
  });

  assert.equal(result.invoice_date, null);
  assert.equal(result.due_date, '2026-03-01');
  assert.equal(result.currency, null);
  assert.equal(result.subtotal, null);
  assert.ok(result.extraction_warnings.some(warning => warning.includes('Invoice date was invalid')));
  assert.ok(result.extraction_warnings.some(warning => warning.includes('Subtotal was negative')));
  assert.ok(result.extraction_warnings.some(warning => warning.includes('Currency was not identified')));
});

test('cleanExtraction flags reconciliation and normalizes stored overdue status', () => {
  const result = cleanExtraction({
    document_type: 'invoice',
    currency: 'inr',
    subtotal: 100,
    discount: 0,
    tax_amount: 10,
    total_amount: 150,
    amount_paid: 0,
    balance_due: 150,
    payment_status: 'overdue'
  });

  assert.equal(result.currency, 'INR');
  assert.equal(result.payment_status, 'unpaid');
  assert.ok(result.extraction_warnings.some(warning => warning.includes('do not reconcile')));
  assert.ok(result.extraction_warnings.some(warning => warning.includes('Overdue is derived')));
});
