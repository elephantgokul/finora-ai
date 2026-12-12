const allowedCurrencies = new Set(['INR', 'USD', 'GBP', 'EUR', 'AED', 'SGD']);
const storedPaymentStatuses = new Set(['unpaid', 'partially_paid', 'paid']);

export function validIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value ? value : null;
}

export function cleanExtraction(raw = {}) {
  const warnings = Array.isArray(raw?.extraction_warnings)
    ? raw.extraction_warnings.filter(value => typeof value === 'string').slice(0, 20).map(value => value.slice(0, 300))
    : [];
  const addWarning = message => {
    if (!warnings.includes(message) && warnings.length < 40) warnings.push(message);
  };
  const amount = (value, label) => {
    if (value == null) return null;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      addWarning(`${label} was not a valid number and was omitted.`);
      return null;
    }
    if (value < 0) {
      addWarning(`${label} was negative and was omitted.`);
      return null;
    }
    return Math.round(value * 100) / 100;
  };
  const date = (value, label) => {
    if (value == null || value === '') return null;
    const cleaned = validIsoDate(value);
    if (!cleaned) addWarning(`${label} was invalid and was omitted.`);
    return cleaned;
  };
  const currencyValue = typeof raw?.currency === 'string' ? raw.currency.trim().toUpperCase() : '';
  const currency = allowedCurrencies.has(currencyValue) ? currencyValue : null;
  if (!currency) addWarning('Currency was not identified or is not supported; select it before verifying.');

  const taxAmount = amount(raw?.tax_amount, 'Tax amount');
  const subtotal = amount(raw?.subtotal, 'Subtotal');
  const discount = amount(raw?.discount, 'Discount');
  const totalAmount = amount(raw?.total_amount, 'Total amount');
  const amountPaid = amount(raw?.amount_paid, 'Amount paid');
  const balanceDue = amount(raw?.balance_due, 'Balance due');
  const requestedStatus = String(raw?.payment_status || '').toLowerCase();
  const paymentStatus = storedPaymentStatuses.has(requestedStatus)
    ? requestedStatus
    : requestedStatus === 'overdue'
      ? (balanceDue === 0 ? 'paid' : amountPaid > 0 ? 'partially_paid' : 'unpaid')
      : 'unpaid';
  if (requestedStatus === 'overdue') addWarning('Overdue is derived from the due date and balance; the stored status was normalized.');

  const extraction = {
    document_type: ['invoice', 'receipt', 'other'].includes(raw?.document_type) ? raw.document_type : 'other',
    invoice_number: typeof raw?.invoice_number === 'string' ? raw.invoice_number.trim().slice(0, 120) || null : null,
    invoice_date: date(raw?.invoice_date, 'Invoice date'),
    due_date: date(raw?.due_date, 'Due date'),
    vendor_name: typeof raw?.vendor_name === 'string' ? raw.vendor_name.trim().slice(0, 200) || null : null,
    vendor_address: typeof raw?.vendor_address === 'string' ? raw.vendor_address.slice(0, 1000) : null,
    vendor_tax_id: typeof raw?.vendor_tax_id === 'string' ? raw.vendor_tax_id.slice(0, 100) : null,
    customer_name: typeof raw?.customer_name === 'string' ? raw.customer_name.slice(0, 200) : null,
    customer_address: typeof raw?.customer_address === 'string' ? raw.customer_address.slice(0, 1000) : null,
    currency,
    subtotal,
    discount,
    tax_amount: taxAmount,
    total_amount: totalAmount,
    amount_paid: amountPaid,
    balance_due: balanceDue,
    payment_status: paymentStatus,
    tax_breakdown: Array.isArray(raw?.tax_breakdown) ? raw.tax_breakdown.slice(0, 30).map(tax => ({
      label: typeof tax?.label === 'string' ? tax.label.slice(0, 80) : 'Tax',
      rate: typeof tax?.rate === 'number' && Number.isFinite(tax.rate) && tax.rate >= 0 ? tax.rate : null,
      amount: amount(tax?.amount, 'Tax breakdown amount')
    })) : [],
    line_items: Array.isArray(raw?.line_items) ? raw.line_items.slice(0, 200).map(item => ({
      description: typeof item?.description === 'string' ? item.description.slice(0, 500) : null,
      quantity: typeof item?.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity >= 0 ? item.quantity : null,
      unit_price: amount(item?.unit_price, 'Line item unit price'),
      tax_rate: typeof item?.tax_rate === 'number' && Number.isFinite(item.tax_rate) && item.tax_rate >= 0 ? item.tax_rate : null,
      amount: amount(item?.amount, 'Line item amount')
    })) : [],
    suggested_category: typeof raw?.suggested_category === 'string' ? raw.suggested_category.slice(0, 80) : null,
    confidence: typeof raw?.confidence === 'number' && Number.isFinite(raw.confidence) ? Math.max(0, Math.min(100, raw.confidence)) : 0,
    extraction_warnings: warnings
  };

  if (subtotal !== null && taxAmount !== null && totalAmount !== null) {
    const expected = subtotal - (discount || 0) + taxAmount;
    if (Math.abs(expected - totalAmount) > Math.max(0.03, totalAmount * 0.01)) {
      addWarning('Subtotal, discount, tax and total do not reconcile; verify the amounts.');
    }
  }
  if (amountPaid !== null && totalAmount !== null && amountPaid > totalAmount) {
    addWarning('Amount paid exceeds the stated total; verify payment details.');
  }
  if (extraction.document_type !== 'invoice') {
    addWarning('The uploaded document may not be an invoice. Verify document type.');
  }
  return extraction;
}
