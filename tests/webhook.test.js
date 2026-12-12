import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hmacSha256Hex,
  mapPaymentEventStatus,
  mapStripeSubscriptionStatus,
  parseStripeSignature,
  paymentPeriodUpdates,
  verifyRazorpaySignature,
  verifyStripeSignature
} from '../supabase/functions/_shared/webhook.js';

const secret = 'unit-test-secret';
const rawBody = '{"id":"evt_test","type":"customer.subscription.updated"}';

test('Stripe signature verifier accepts a valid v1 and any matching rotated v1', async () => {
  const timestamp = 1_800_000_000;
  const signature = await hmacSha256Hex(secret, timestamp + '.' + rawBody);
  const header = 't=' + timestamp + ',v1=' + '0'.repeat(64) + ',v1=' + signature;
  const parsed = parseStripeSignature(header);

  assert.equal(parsed.timestamp, timestamp);
  assert.equal(parsed.signatures.length, 2);
  assert.deepEqual(await verifyStripeSignature({ header, rawBody, secret, nowSeconds: timestamp }), {
    valid: true,
    reason: 'valid'
  });
});

test('Stripe signature verifier rejects invalid and expired signatures', async () => {
  const timestamp = 1_800_000_000;
  const signature = await hmacSha256Hex(secret, timestamp + '.' + rawBody);
  const header = 't=' + timestamp + ',v1=' + signature;
  assert.deepEqual(await verifyStripeSignature({
    header: 't=' + timestamp + ',v1=' + '0'.repeat(64), rawBody, secret, nowSeconds: timestamp
  }), { valid: false, reason: 'invalid' });
  assert.deepEqual(await verifyStripeSignature({
    header, rawBody, secret, nowSeconds: timestamp + 301
  }), { valid: false, reason: 'expired' });
});

test('Razorpay HMAC verifier accepts valid signatures and rejects invalid signatures', async () => {
  const signature = await hmacSha256Hex(secret, rawBody);
  assert.equal(await verifyRazorpaySignature({ signature, rawBody, secret }), true);
  assert.equal(await verifyRazorpaySignature({ signature: '0'.repeat(64), rawBody, secret }), false);
});

test('Stripe subscription statuses map all provider states explicitly', () => {
  const statuses = {
    active: 'active',
    trialing: 'trialing',
    past_due: 'past_due',
    unpaid: 'past_due',
    canceled: 'cancelled',
    paused: 'paused',
    incomplete: 'incomplete',
    incomplete_expired: 'expired',
    unknown: null
  };
  for (const [providerStatus, appStatus] of Object.entries(statuses)) {
    assert.equal(mapStripeSubscriptionStatus(providerStatus), appStatus, providerStatus);
  }
  assert.equal(mapPaymentEventStatus('stripe', 'customer.subscription.updated', { status: 'past_due' }), 'past_due');
  assert.equal(mapPaymentEventStatus('stripe', 'customer.subscription.deleted', { status: 'active' }), 'cancelled');
  assert.equal(mapPaymentEventStatus('stripe', 'invoice.paid'), 'active');
  assert.equal(mapPaymentEventStatus('stripe', 'invoice.payment_failed'), 'past_due');
});

test('Razorpay subscription event status mapping remains explicit', () => {
  assert.equal(mapPaymentEventStatus('razorpay', 'subscription.activated'), 'active');
  assert.equal(mapPaymentEventStatus('razorpay', 'subscription.halted'), 'past_due');
  assert.equal(mapPaymentEventStatus('razorpay', 'subscription.cancelled'), 'cancelled');
  assert.equal(mapPaymentEventStatus('razorpay', 'subscription.paused'), 'paused');
  assert.equal(mapPaymentEventStatus('razorpay', 'subscription.resumed'), 'active');
  assert.equal(mapPaymentEventStatus('razorpay', 'unrecognized.event'), null);
});

test('provider period fields and cancellation flag map independently', () => {
  const start = 1_800_000_000;
  const end = start + 3600;
  assert.deepEqual(paymentPeriodUpdates('stripe', {
    current_period_start: start,
    current_period_end: end,
    cancel_at_period_end: false
  }, {}), {
    current_period_start: new Date(start * 1000).toISOString(),
    current_period_end: new Date(end * 1000).toISOString(),
    cancel_at_period_end: false
  });
  assert.deepEqual(paymentPeriodUpdates('razorpay', {
    current_start: start,
    current_end: end,
    end_at_cycle_end: true
  }, {}), {
    current_period_start: new Date(start * 1000).toISOString(),
    current_period_end: new Date(end * 1000).toISOString(),
    cancel_at_period_end: true
  });
});
