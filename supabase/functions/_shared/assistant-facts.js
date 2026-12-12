const roundCurrency = (amount) => Math.round(amount * 100) / 100;

function addAmount(target, key, amount) {
  if (target instanceof Map) {
    target.set(key, (target.get(key) || 0) + Number(amount || 0));
    return;
  }
  target[key] = (target[key] || 0) + Number(amount || 0);
}

function roundedEntries(record) {
  return Object.fromEntries(Object.entries(record).map(([key, amount]) => [key, roundCurrency(amount)]));
}

export function aggregateAssistantFacts({
  expenses = [],
  transactions = [],
  categoryNames = new Map(),
  vendorNames = new Map(),
  windowStart,
  today,
  dataTruncated = false
} = {}) {
  const currentMonth = today.slice(0, 7);
  const expensesByCurrency = {};
  const incomeByCurrency = {};
  const currentMonthExpensesByCurrency = {};
  const currentMonthIncomeByCurrency = {};
  const monthlyExpenses = {};
  const categoryTotals = new Map();
  const topCategories = new Map();
  const topVendors = new Map();

  for (const expense of expenses) {
    const currency = expense.currency || 'Unknown';
    const amount = Number(expense.amount || 0);
    addAmount(expensesByCurrency, currency, amount);

    const month = String(expense.transaction_date || '').slice(0, 7);
    const category = categoryNames.get(expense.category_id) || 'Uncategorized';
    const vendor = vendorNames.get(expense.vendor_id) || 'No vendor';
    addAmount(topCategories, `${currency} · ${category}`, amount);
    addAmount(topVendors, `${currency} · ${vendor}`, amount);

    if (month) {
      monthlyExpenses[month] ||= {};
      addAmount(monthlyExpenses[month], currency, amount);
    }
    if (month === currentMonth) {
      addAmount(currentMonthExpensesByCurrency, currency, amount);
      addAmount(categoryTotals, `${currency} · ${category}`, amount);
    }
  }

  for (const transaction of transactions) {
    if (transaction.direction !== 'inflow') continue;
    const currency = transaction.currency || 'Unknown';
    const amount = Number(transaction.amount || 0);
    addAmount(incomeByCurrency, currency, amount);
    if (String(transaction.transaction_date || '').slice(0, 7) === currentMonth) {
      addAmount(currentMonthIncomeByCurrency, currency, amount);
    }
  }

  const sortedTotals = (totals) => [...totals.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 10)
    .map(([label, amount]) => ({ label, amount: roundCurrency(amount) }));

  for (const [month, amounts] of Object.entries(monthlyExpenses)) {
    monthlyExpenses[month] = roundedEntries(amounts);
  }

  return {
    window_start: windowStart,
    window_end: today,
    expenses_by_currency: roundedEntries(expensesByCurrency),
    income_by_currency: roundedEntries(incomeByCurrency),
    current_month_expenses_by_currency: roundedEntries(currentMonthExpensesByCurrency),
    current_month_income_by_currency: roundedEntries(currentMonthIncomeByCurrency),
    monthly_expenses_by_currency: monthlyExpenses,
    current_month_expenses_by_category: sortedTotals(categoryTotals),
    expense_categories: sortedTotals(topCategories),
    top_vendors: sortedTotals(topVendors),
    data_truncated: Boolean(dataTruncated)
  };
}
