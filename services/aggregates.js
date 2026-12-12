export function totalForKind(rows, kind, currency) {
  return rows.reduce((total, row) => (
    row.kind === kind && row.currency === currency
      ? total + Number(row.amount || 0)
      : total
  ), 0);
}

export function monthlySeries(rows, kind, currency, { monthCount = 6, now = new Date() } = {}) {
  const months = [];
  for (let offset = monthCount - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const label = date.toLocaleDateString(undefined, { month: 'short' });
    const amount = rows.reduce((sum, row) => (
      row.kind === kind && row.currency === currency && String(row.transaction_date).startsWith(key)
        ? sum + Number(row.amount || 0)
        : sum
    ), 0);
    months.push({ key, label, amount });
  }
  return months;
}

export function groupAggregateRows(rows, keyField, currency) {
  return rows
    .filter(row => row.currency === currency)
    .map(row => ({
      key: row[keyField] ?? null,
      total: Number(row.total_amount || 0),
      count: Number(row.transaction_count || 0),
      tax: Number(row.tax_amount || 0)
    }));
}
