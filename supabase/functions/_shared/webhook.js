export function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(signature)].map(value => value.toString(16).padStart(2, '0')).join('');
}

export function parseStripeSignature(header = '') {
  let timestamp = null;
  const signatures = [];
  for (const part of header.split(',')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === 't' && timestamp === null && /^\d+$/.test(value)) timestamp = Number(value);
    if (key === 'v1' && /^[\da-f]{64}$/i.test(value)) signatures.push(value.toLowerCase());
  }
  return { timestamp, signatures };
}

export async function verifyStripeSignature({
  header,
  rawBody,
  secret,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300
}) {
  if (!secret || typeof rawBody !== 'string') return { valid: false, reason: 'missing' };
  const { timestamp, signatures } = parseStripeSignature(header);
  if (!timestamp || !signatures.length) return { valid: false, reason: 'missing' };
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return { valid: false, reason: 'expired' };
  const expected = await hmacSha256Hex(secret, timestamp + '.' + rawBody);
  return {
    valid: signatures.some(candidate => constantTimeEqual(expected, candidate)),
    reason: signatures.some(candidate => constantTimeEqual(expected, candidate)) ? 'valid' : 'invalid'
  };
}

export async function verifyRazorpaySignature({ signature, rawBody, secret }) {
  if (!secret || !signature || typeof rawBody !== 'string') return false;
  const expected = await hmacSha256Hex(secret, rawBody);
  return constantTimeEqual(expected, String(signature).toLowerCase());
}

const stripeStatusMap = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'past_due',
  unpaid: 'past_due',
  canceled: 'cancelled',
  paused: 'paused',
  incomplete: 'incomplete',
  incomplete_expired: 'expired'
};

export function mapStripeSubscriptionStatus(status) {
  return stripeStatusMap[String(status || '').toLowerCase()] || null;
}

const razorpayEventStatus = {
  'subscription.activated': 'active',
  'subscription.charged': 'active',
  'subscription.halted': 'past_due',
  'subscription.cancelled': 'cancelled',
  'subscription.paused': 'paused',
  'subscription.resumed': 'active'
};

export function mapPaymentEventStatus(provider, eventType, object = {}) {
  if (provider === 'razorpay') return razorpayEventStatus[eventType] || null;
  if (eventType === 'invoice.paid') return 'active';
  if (eventType === 'invoice.payment_failed') return 'past_due';
  if (eventType === 'customer.subscription.deleted') return 'cancelled';
  if (eventType === 'customer.subscription.created' || eventType === 'customer.subscription.updated') {
    return mapStripeSubscriptionStatus(object.status);
  }
  return null;
}

function timestampToIso(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return null;
  const milliseconds = Number(seconds) * 1000;
  if (!Number.isFinite(milliseconds)) return null;
  const date = new Date(milliseconds);
  return Number.isFinite(date.valueOf()) ? date.toISOString() : null;
}

export function paymentPeriodUpdates(provider, object, current) {
  const start = provider === 'stripe' ? object.current_period_start : object.current_start;
  const end = provider === 'stripe' ? object.current_period_end : object.current_end;
  const updates = {};
  const startIso = timestampToIso(start);
  const endIso = timestampToIso(end);
  if (startIso) updates.current_period_start = startIso;
  else if (current?.current_period_start) updates.current_period_start = current.current_period_start;
  if (endIso) updates.current_period_end = endIso;
  else if (current?.current_period_end) updates.current_period_end = current.current_period_end;

  const cancelAtPeriodEnd = provider === 'stripe'
    ? object.cancel_at_period_end
    : object.end_at_cycle_end ?? object.cancel_at_cycle_end;
  if (typeof cancelAtPeriodEnd === 'boolean') updates.cancel_at_period_end = cancelAtPeriodEnd;
  else if (typeof current?.cancel_at_period_end === 'boolean') updates.cancel_at_period_end = current.cancel_at_period_end;
  return updates;
}
