import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  mapPaymentEventStatus,
  paymentPeriodUpdates,
  verifyRazorpaySignature,
  verifyStripeSignature
} from '../_shared/webhook.js';

const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async request => {
  if (request.method !== 'POST') return response({ error: 'Method not allowed.' }, 405);

  const provider = Deno.env.get('PAYMENT_PROVIDER');
  if (provider !== 'razorpay' && provider !== 'stripe') {
    return response({ error: 'Payment provider is not configured.' }, 503);
  }

  const rawBody = await request.text();
  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return response({ error: 'Invalid webhook body.' }, 400);
  }

  let eventId = '';
  let eventType = '';
  if (provider === 'razorpay') {
    const secret = Deno.env.get('RAZORPAY_WEBHOOK_SECRET');
    const signature = request.headers.get('x-razorpay-signature') || '';
    if (!secret) return response({ error: 'Razorpay webhook verification is not configured.' }, 503);
    if (!signature) return response({ error: 'Webhook signature is missing.' }, 401);
    const valid = await verifyRazorpaySignature({ signature, rawBody, secret });
    if (!valid) return response({ error: 'Webhook signature verification failed.' }, 401);
    eventId = String(payload?.id || '');
    eventType = String(payload?.event || '');
  } else {
    const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
    if (!secret) return response({ error: 'Stripe webhook verification is not configured.' }, 503);
    const verification = await verifyStripeSignature({
      header: request.headers.get('stripe-signature') || '',
      rawBody,
      secret
    });
    if (!verification.valid) {
      const message = verification.reason === 'expired'
        ? 'Webhook signature is expired.'
        : verification.reason === 'missing'
          ? 'Webhook signature is missing.'
          : 'Webhook signature verification failed.';
      return response({ error: message }, 401);
    }
    eventId = String(payload?.id || '');
    eventType = String(payload?.type || '');
  }

  if (!eventId || !eventType) {
    return response({ error: 'Webhook event identifiers are missing.' }, 400);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return response({ error: 'Payment webhook database access is not configured.' }, 503);
  }
  const admin = createClient(supabaseUrl, serviceKey);
  const object = provider === 'razorpay'
    ? payload?.payload?.subscription?.entity || payload?.payload?.payment?.entity || {}
    : payload?.data?.object || {};

  const subscriptionValue = provider === 'razorpay'
    ? object.subscription_id || object.id
    : object.subscription;
  const subscriptionId = typeof subscriptionValue === 'string'
    ? subscriptionValue
    : String(subscriptionValue?.id || (provider === 'stripe' && object.object === 'subscription' ? object.id : ''));

  const metadata = provider === 'stripe' ? object.metadata || {} : {};
  let workspaceId = String(metadata.workspace_id || '');
  let planId = String(metadata.plan_id || '');

  const { data: existing, error: existingError } = await admin
    .from('payment_history')
    .select('id')
    .eq('provider', provider)
    .eq('provider_event_id', eventId)
    .maybeSingle();
  if (existingError) {
    console.error('Payment event lookup failed', existingError.message);
    return response({ error: 'Payment event could not be checked.' }, 500);
  }
  if (existing) return response({ received: true, duplicate: true });

  let current: any = null;
  if (subscriptionId) {
    const { data, error } = await admin
      .from('subscriptions')
      .select('*')
      .eq('provider', provider)
      .eq('provider_subscription_id', subscriptionId)
      .maybeSingle();
    if (error) {
      console.error('Subscription mapping lookup failed', error.message);
      return response({ error: 'Subscription mapping could not be checked.' }, 500);
    }
    current = data;
    if (current) {
      workspaceId = current.workspace_id;
      planId = current.plan_id;
    }
  }

  const validPlans = new Set(['free', 'starter', 'pro', 'business']);
  if (!workspaceId || !validPlans.has(planId)) {
    console.warn('Verified payment event has no usable workspace plan mapping', { eventId, eventType });
    return response({ received: true, ignored: true, reason: 'workspace_plan_unmapped' }, 202);
  }

  const { data: workspace, error: workspaceError } = await admin
    .from('workspaces')
    .select('id')
    .eq('id', workspaceId)
    .maybeSingle();
  if (workspaceError) {
    console.error('Webhook workspace lookup failed', workspaceError.message);
    return response({ error: 'Workspace mapping could not be checked.' }, 500);
  }
  if (!workspace) {
    console.warn('Verified payment event references a workspace that does not exist', { eventId, workspaceId });
    return response({ received: true, ignored: true, reason: 'workspace_not_found' }, 202);
  }

  const mappedStatus = mapPaymentEventStatus(provider, eventType, object);
  if (mappedStatus && current) {
    const updates = {
      status: mappedStatus,
      ...paymentPeriodUpdates(provider, object, current)
    };
    const { error } = await admin.from('subscriptions').update(updates).eq('id', current.id);
    if (error) {
      console.error('Subscription status update failed', error.message);
      return response({ error: 'Subscription status could not be updated.' }, 500);
    }
  }

  const rawAmount = provider === 'razorpay' ? object.amount : object.amount_paid;
  const amount = Number.isFinite(Number(rawAmount)) ? Number(rawAmount) / 100 : null;
  const paymentSucceeded = provider === 'razorpay'
    ? ['subscription.charged', 'payment.captured'].includes(eventType)
    : ['invoice.paid', 'payment_intent.succeeded'].includes(eventType);
  const paymentId = provider === 'razorpay'
    ? object.payment_id || object.id
    : object.payment_intent || object.id;
  const { error: historyError } = await admin.from('payment_history').insert({
    workspace_id: workspaceId,
    provider,
    provider_event_id: eventId,
    provider_payment_id: String(paymentId || ''),
    status: eventType,
    amount,
    currency: String(object.currency || '').toUpperCase() || null,
    paid_at: paymentSucceeded ? new Date().toISOString() : null,
    metadata: { event_type: eventType, subscription_id: subscriptionId || null, plan_id: planId }
  });

  if (historyError?.code === '23505') {
    return response({ received: true, duplicate: true });
  }
  if (historyError) {
    console.error('Payment event persistence failed', historyError.message);
    return response({ error: 'Verified payment event could not be recorded.' }, 500);
  }
  return response({ received: true });
});