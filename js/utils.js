export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const asNumber = value => Number.isFinite(Number(value)) ? Number(value) : 0;
export function money(value, currency = 'INR') {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (!currency) return `${new Intl.NumberFormat(undefined,{minimumFractionDigits:2,maximumFractionDigits:2}).format(n)} · currency not set`;
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'INR', maximumFractionDigits: 2 }).format(n); }
  catch { return `${currency || ''} ${n.toFixed(2)}`; }
}
export const formatDate = value => {
  if (!value) return '—';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(date.valueOf())) return '—';
  const format = localStorage.getItem('finora-date-format') || 'medium';
  if (format === 'dd/MM/yyyy') return new Intl.DateTimeFormat(undefined,{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'}).format(date);
  if (format === 'MM/dd/yyyy') return new Intl.DateTimeFormat(undefined,{month:'2-digit',day:'2-digit',year:'numeric',timeZone:'UTC'}).format(date);
  if (format === 'yyyy-MM-dd') return date.toISOString().slice(0,10);
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium',timeZone:'UTC' }).format(date);
};
export const initials = value => String(value || 'U').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
export function toast(message, kind = 'success') {
  let stack = document.querySelector('.toast-stack');
  if (!stack) { stack = document.createElement('div'); stack.className = 'toast-stack'; stack.setAttribute('aria-live', 'polite'); document.body.append(stack); }
  const item = document.createElement('div'); item.className = `toast ${kind === 'error' ? 'error' : ''}`; item.textContent = message; stack.append(item); setTimeout(() => item.remove(), 4200);
}
export function buildCsv(records, columns) {
  const quote = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
  return [columns.map(column => quote(column.label)).join(','), ...records.map(row => columns.map(column => quote(typeof column.value === 'function' ? column.value(row) : row[column.value])).join(','))].join('\r\n');
}
export function csvDownload(filename, records, columns) {
  if (!records.length) { toast('There are no records to export for this selection.', 'error'); return; }
  const csv = buildCsv(records, columns);
  const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' })); link.download = filename; link.click(); URL.revokeObjectURL(link.href);
}
export const monthStart = (date = new Date()) => new Date(date.getFullYear(), date.getMonth(), 1);
export const dateRange = preset => {
  const end = new Date(); end.setHours(23, 59, 59, 999); const start = new Date(end);
  if (preset === 'today') start.setHours(0, 0, 0, 0);
  else if (preset === 'week') start.setDate(start.getDate() - 6);
  else if (preset === 'month') start.setDate(1);
  else if (preset === 'quarter') start.setMonth(start.getMonth() - 2, 1);
  else if (preset === 'year') start.setMonth(0, 1);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
};
export const inRange = (value, start, end) => (!start || value >= start) && (!end || value <= end);
