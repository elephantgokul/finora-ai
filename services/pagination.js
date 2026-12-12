export async function fetchAllPages(fetchPage, { pageSize = 1000, rowCap = 50000 } = {}) {
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new TypeError('pageSize must be a positive integer.');
  if (!Number.isInteger(rowCap) || rowCap < 1) throw new TypeError('rowCap must be a positive integer.');

  const rows = [];
  for (let offset = 0; offset < rowCap; offset += pageSize) {
    const end = Math.min(offset + pageSize - 1, rowCap - 1);
    const page = await fetchPage(offset, end);
    rows.push(...page);
    if (page.length < end - offset + 1) return { rows, truncated: false };
  }

  const overflowProbe = await fetchPage(rowCap, rowCap);
  return { rows, truncated: overflowProbe.length > 0 };
}
