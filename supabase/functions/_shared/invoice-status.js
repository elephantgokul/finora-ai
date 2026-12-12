export function derivePaymentStatus(invoice, today = new Date().toISOString().slice(0, 10)) {
  const stored = String(invoice?.payment_status || 'unpaid').toLowerCase();
  const status = stored === 'overdue'
    ? (Number(invoice?.amount_paid || 0) > 0 ? 'partially_paid' : 'unpaid')
    : stored;
  const balance = Number(invoice?.balance_due ?? (
    invoice?.total_amount == null
      ? 0
      : Number(invoice.total_amount) - Number(invoice?.amount_paid || 0)
  ));
  if (
    invoice?.due_date && invoice.due_date < today &&
    ['unpaid', 'partially_paid'].includes(status) && balance > 0
  ) return 'overdue';
  return status;
}

export function isInvoiceOverdue(invoice, today = new Date().toISOString().slice(0, 10)) {
  return derivePaymentStatus(invoice, today) === 'overdue';
}
