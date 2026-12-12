import { createClient } from 'npm:@supabase/supabase-js@2';
import { aggregateAssistantFacts } from '../_shared/assistant-facts.js';
import { isInvoiceOverdue } from '../_shared/invoice-status.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json'
};
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });
const pageSize = 1000;
const rowCap = 25000;

async function fetchPaged(queryFactory: () => any) {
  const rows: any[] = [];
  for (let offset = 0; offset < rowCap; offset += pageSize) {
    const end = Math.min(offset + pageSize - 1, rowCap - 1);
    const { data, error } = await queryFactory().range(offset, end);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < end - offset + 1) return { rows, truncated: false };
  }

  const { data, error } = await queryFactory().range(rowCap, rowCap);
  if (error) throw error;
  return { rows, truncated: Boolean(data?.length) };
}

function twelveMonthWindow(now: Date) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  return {
    since: start.toISOString().slice(0, 10),
    month: now.toISOString().slice(0, 7),
    today: now.toISOString().slice(0, 10)
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return response({ error: 'Method not allowed.' }, 405);

  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return response({ error: 'Authentication required.' }, 401);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const geminiKey = Deno.env.get('GEMINI_API_KEY');
  const userClient = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: { user }, error: authError } = await userClient.auth.getUser(token);
  if (authError || !user) return response({ error: 'Authentication failed.' }, 401);

  let question = '';
  try {
    question = String((await req.json())?.question || '').trim();
  } catch {
    return response({ error: 'Invalid request.' }, 400);
  }
  if (!question || question.length > 500) {
    return response({ error: 'Enter a question under 500 characters.' }, 400);
  }

  const admin = createClient(url, service);
  const { data: membership, error: membershipError } = await admin
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', user.id)
    .order('joined_at')
    .limit(1)
    .maybeSingle();
  if (membershipError) return response({ error: 'Workspace access could not be checked.' }, 503);
  if (!membership) return response({ error: 'Workspace access was not found.' }, 403);
  const workspaceId = membership.workspace_id;

  const { data: subscription, error: subscriptionError } = await admin
    .from('subscriptions')
    .select('plan_id,status')
    .eq('workspace_id', workspaceId)
    .in('status', ['active', 'trialing'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (subscriptionError) return response({ error: 'Workspace plan could not be checked.' }, 503);
  const plan = subscription?.plan_id || 'free';
  if (!['pro', 'business'].includes(plan)) {
    return response({ error: 'The AI financial assistant is available on Pro and Business plans.' }, 403);
  }
  if (!geminiKey) {
    return response({ error: 'The assistant is not configured. Add GEMINI_API_KEY to Supabase Edge Function secrets.' }, 503);
  }

  const window = twelveMonthWindow(new Date());
  const expenseQuery = () => admin.from('expenses')
    .select('id,amount,currency,transaction_date,category_id,vendor_id')
    .eq('workspace_id', workspaceId)
    .gte('transaction_date', window.since)
    .lte('transaction_date', window.today)
    .order('transaction_date', { ascending: false })
    .order('id', { ascending: true });
  const transactionQuery = () => admin.from('financial_transactions')
    .select('id,amount,currency,transaction_date,direction')
    .eq('workspace_id', workspaceId)
    .gte('transaction_date', window.since)
    .lte('transaction_date', window.today)
    .order('transaction_date', { ascending: false })
    .order('id', { ascending: true });
  const categoryQuery = () => admin.from('expense_categories')
    .select('id,name')
    .eq('workspace_id', workspaceId)
    .order('id', { ascending: true });
  const vendorQuery = () => admin.from('vendors')
    .select('id,name')
    .eq('workspace_id', workspaceId)
    .order('id', { ascending: true });

  let expenses;
  let transactions;
  let categories;
  let vendors;
  try {
    [expenses, transactions, categories, vendors] = await Promise.all([
      fetchPaged(expenseQuery),
      fetchPaged(transactionQuery),
      fetchPaged(categoryQuery),
      fetchPaged(vendorQuery)
    ]);
  } catch (error) {
    console.error('Assistant facts query failed', error);
    return response({ error: 'Authorized financial records could not be loaded.' }, 503);
  }

  const categoryNames = new Map(categories.rows.map((item: any) => [item.id, item.name]));
  const vendorNames = new Map(vendors.rows.map((item: any) => [item.id, item.name]));
  const dataTruncated = expenses.truncated || transactions.truncated || categories.truncated || vendors.truncated;
  const facts = {
    ...aggregateAssistantFacts({
      expenses: expenses.rows,
      transactions: transactions.rows,
      categoryNames,
      vendorNames,
      windowStart: window.since,
      today: window.today,
      dataTruncated
    }),
    current_month: window.month
  };

  const invoiceFields = 'invoice_number,vendor_name,due_date,currency,total_amount,balance_due,payment_status,processing_status';
  const [upcoming, overdue] = await Promise.all([
    admin.from('invoices')
      .select(invoiceFields, { count: 'exact' })
      .eq('workspace_id', workspaceId)
      .eq('processing_status', 'verified')
      .in('payment_status', ['unpaid', 'partially_paid'])
      .gt('balance_due', 0)
      .gte('due_date', window.today)
      .order('due_date', { ascending: true, nullsFirst: false })
      .limit(20),
    admin.from('invoices')
      .select(invoiceFields, { count: 'exact' })
      .eq('workspace_id', workspaceId)
      .eq('processing_status', 'verified')
      .in('payment_status', ['unpaid', 'partially_paid'])
      .gt('balance_due', 0)
      .lt('due_date', window.today)
      .order('due_date', { ascending: true, nullsFirst: false })
      .limit(20)
  ]);
  if (upcoming.error || overdue.error) {
    return response({ error: 'Authorized invoice records could not be loaded.' }, 503);
  }
  Object.assign(facts, {
    upcoming_unpaid_invoices: upcoming.data || [],
    upcoming_unpaid_invoice_count: upcoming.count || 0,
    overdue_unpaid_invoices: (overdue.data || []).filter((invoice: any) => isInvoiceOverdue(invoice, window.today)),
    overdue_unpaid_invoice_count: overdue.count || 0
  });

  const limits: Record<string, number> = { pro: 500, business: 1500 };
  const { data: allowed, error: usageError } = await admin.rpc('consume_usage', {
    p_workspace_id: workspaceId,
    p_metric: 'assistant_questions',
    p_limit: limits[plan]
  });
  if (usageError) return response({ error: 'Usage limit could not be checked.' }, 503);
  if (!allowed) return response({ error: 'This workspace has reached its assistant question limit for this month.' }, 429);

  try {
    const model = Deno.env.get('GEMINI_MODEL') || 'gemini-4-hydrogen';
    const prompt = `You are Finora's read-only financial assistant. Answer the user's question using only the authorized workspace facts provided below. Never invent figures, mix currencies, or claim calculations beyond the data window. Mention when data is absent. Distinguish computed facts from suggestions. Do not provide tax, legal, investment, or accounting advice. Do not request or execute transactions. If data_truncated is true, clearly say that the available records were capped and totals may be incomplete. Upcoming and overdue invoice lists are limited to 20 rows each; their count fields show the full matching counts.\n\nFACTS (JSON):\n${JSON.stringify(facts)}\n\nUSER QUESTION:\n${question}`;
    const api = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'x-goog-api-key': geminiKey,
        'Api-Revision': '2026-05-20',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ model, input: prompt })
    });
    if (!api.ok) {
      console.error('Assistant Gemini error', api.status, (await api.text()).slice(0, 300));
      return response({ error: 'The assistant could not generate an answer. Please retry.' }, 503);
    }
    const payload = await api.json();
    const answer = payload.output_text || payload.steps?.flatMap((step: any) => step.content || []).find((item: any) => item.type === 'text')?.text;
    if (typeof answer !== 'string') return response({ error: 'The assistant returned no answer.' }, 503);

    const { data: conversation } = await admin.from('ai_conversations')
      .insert({ workspace_id: workspaceId, user_id: user.id, title: question.slice(0, 90) })
      .select('id')
      .single();
    if (conversation) {
      await admin.from('ai_messages').insert([
        { workspace_id: workspaceId, conversation_id: conversation.id, role: 'user', content: question },
        { workspace_id: workspaceId, conversation_id: conversation.id, role: 'assistant', content: answer, source_summary: facts }
      ]);
    }
    return response({
      answer,
      window_start: window.since,
      window_end: window.today,
      data_truncated: dataTruncated,
      currency_note: 'Amounts are shown in their original currency; no conversion was applied.'
    });
  } catch (error) {
    console.error('Assistant error', error);
    return response({ error: 'The assistant request failed. Please retry.' }, 503);
  }
});
