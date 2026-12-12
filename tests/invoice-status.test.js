import test from 'node:test';
import assert from 'node:assert/strict';
import { derivePaymentStatus, isInvoiceOverdue } from '../supabase/functions/_shared/invoice-status.js';

const today = '2026-12-12';

test('overdue is derived only for past-due unpaid invoices with a positive balance', () => {
  assert.equal(derivePaymentStatus({ due_date: '2026-12-11', payment_status: 'unpaid', balance_due: 10 }, today), 'overdue');
  assert.equal(isInvoiceOverdue({ due_date: today, payment_status: 'unpaid', balance_due: 10 }, today), false);
  assert.equal(isInvoiceOverdue({ due_date: '2026-12-11', payment_status: 'paid', balance_due: 0 }, today), false);
  assert.equal(isInvoiceOverdue({ due_date: '2026-12-11', payment_status: 'partially_paid', balance_due: 0 }, today), false);
});

test('legacy stored overdue status is normalized before applying due-date rules', () => {
  assert.equal(derivePaymentStatus({ due_date: '2026-12-11', payment_status: 'overdue', amount_paid: 3, balance_due: 4 }, today), 'overdue');
  assert.equal(derivePaymentStatus({ due_date: '2026-12-20', payment_status: 'overdue', amount_paid: 0, balance_due: 4 }, today), 'unpaid');
});

test('overdue calculation falls back to total less payments when balance is absent', () => {
  assert.equal(derivePaymentStatus({ due_date: '2026-12-11', payment_status: 'unpaid', total_amount: 25, amount_paid: 5 }, today), 'overdue');
  assert.equal(derivePaymentStatus({ due_date: '2026-12-11', payment_status: 'unpaid', total_amount: 25, amount_paid: 25 }, today), 'unpaid');
});
