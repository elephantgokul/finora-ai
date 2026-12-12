import { createClient } from '@supabase/supabase-js';
import * as tus from 'tus-js-client';
import { config } from '../js/runtime-config.generated.js';
import { edgeErrorMessage } from './edge-errors.js';
import { fetchAllPages } from './pagination.js';
import { derivePaymentStatus } from '../supabase/functions/_shared/invoice-status.js';

const publishableKey = config.supabasePublishableKey || config.supabaseAnonKey || '';
export const configured = Boolean(config.supabaseUrl && publishableKey);
export const supabase = configured ? createClient(config.supabaseUrl, publishableKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;
let context;
supabase?.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' || event === 'USER_UPDATED') context = null;
});
export async function requireWorkspace() {
  if (!configured) throw new Error('Finora authentication is not configured. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY, then rebuild.');
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw new Error('Your session has expired. Please log in again.');
  if (context?.user?.id === user.id) return context;
  const { data: workspaceId, error: wsError } = await supabase.rpc('ensure_personal_workspace');
  if (wsError) throw new Error(`Workspace setup failed: ${wsError.message || 'apply the Supabase migrations, then try again.'}`);
  const [profileResult, workspaceResult, membershipResult] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
    supabase.from('workspaces').select('*').eq('id', workspaceId).single(),
    supabase.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).single()
  ]);
  for (const response of [profileResult, workspaceResult, membershipResult]) {
    if (response.error) throw new Error(`Workspace data could not be loaded: ${response.error.message}`);
  }
  if (!workspaceResult.data || !membershipResult.data) throw new Error('This account does not have access to a workspace.');
  context = { user, profile: profileResult.data, workspace: workspaceResult.data, role: membershipResult.data.role };
  return context;
}
export function clearContext() { context = null; }
function workspaceId() { if (!context) throw new Error('Workspace is not ready.'); return context.workspace.id; }
function result({ data, error }) { if (error) throw new Error(error.message || 'The request could not be completed.'); return data; }
export async function listRows(table, { offset = 0, limit = 50, order = 'created_at', ascending = false, search = '', filters = {} } = {}) {
  let query = supabase.from(table).select('*', { count: 'exact' }).eq('workspace_id', workspaceId()).order(order, { ascending }).range(offset, offset + limit - 1);
  const queryFilters = { ...filters };
  if (table === 'invoices' && queryFilters.payment_status === 'overdue') {
    delete queryFilters.payment_status;
    query = query.in('payment_status', ['unpaid', 'partially_paid'])
      .lt('due_date', new Date().toISOString().slice(0, 10))
      .gt('balance_due', 0);
  }
  for (const [key, value] of Object.entries(queryFilters)) if (value !== '' && value != null) query = query.eq(key, value);
  if (search) {
    const safe = search.replace(/[\\%_]/g, '\\$&').trim();
    if (safe && ['invoices', 'expenses', 'vendors', 'expense_categories'].includes(table)) {
      const field = table === 'vendors' || table === 'expense_categories' ? 'name' : table === 'invoices' ? 'invoice_number' : 'description';
      query = query.ilike(field, `%${safe}%`);
    }
  }
  const response = await query; const data = result(response) || [];
  if (table === 'invoices' && data.length) {
    const ids = [...new Set(data.map(x => x.vendor_id).filter(Boolean))];
    if (ids.length) { const vendors = result(await supabase.from('vendors').select('id,name').in('id', ids)) || []; const names = new Map(vendors.map(v => [v.id, v.name])); data.forEach(row => row.vendor_name = names.get(row.vendor_id) || row.vendor_name); }
  }
  if (table === 'invoices') data.forEach(row => { row.derived_payment_status = derivePaymentStatus(row); });
  return { data, count: response.count || data.length };
}
export async function allRows(table, filters = {}, { dateColumn = '', from = '', to = '' } = {}) {
  const workspace = workspaceId();
  const queryPage = async (start, end) => {
    let query = supabase.from(table).select('*').eq('workspace_id', workspace).order('created_at', { ascending: false });
    for (const [key, value] of Object.entries(filters)) if (value !== '' && value != null) query = query.eq(key, value);
    if (dateColumn && from) query = query.gte(dateColumn, from);
    if (dateColumn && to) query = query.lte(dateColumn, to);
    return result(await query.range(start, end)) || [];
  };
  const { rows, truncated } = await fetchAllPages(queryPage);
  if (truncated && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('finora:row-cap', { detail: { table, cap: 50000 } }));
  }
  return rows;
}
export async function workspaceDailyTotals(from = null, to = null) {
  return result(await supabase.rpc('workspace_daily_totals', {
    p_workspace_id: workspaceId(),
    p_from: from || null,
    p_to: to || null
  })) || [];
}
export async function workspaceExpenseCategoryTotals(from = null, to = null) {
  return result(await supabase.rpc('workspace_expense_category_totals', {
    p_workspace_id: workspaceId(),
    p_from: from || null,
    p_to: to || null
  })) || [];
}
export async function workspaceVendorTotals(from = null, to = null) {
  return result(await supabase.rpc('workspace_vendor_totals', {
    p_workspace_id: workspaceId(),
    p_from: from || null,
    p_to: to || null
  })) || [];
}
export async function workspacePendingBalances() {
  return result(await supabase.rpc('workspace_pending_balances', {
    p_workspace_id: workspaceId()
  })) || [];
}
export async function upcomingInvoices({ limit = 5, from = new Date().toISOString().slice(0, 10) } = {}) {
  const query = supabase.from('invoices').select('*')
    .eq('workspace_id', workspaceId())
    .eq('processing_status', 'verified')
    .neq('payment_status', 'paid')
    .gte('due_date', from)
    .gt('balance_due', 0)
    .order('due_date', { ascending: true, nullsFirst: false })
    .limit(limit);
  return result(await query) || [];
}
export async function getRow(table, id) {
  if (!id) return null;
  const row = await supabase.from(table).select('*').eq('id', id).eq('workspace_id', workspaceId()).maybeSingle();
  return result(row);
}
export async function saveRow(table, fields, id) {
  const input = { ...fields, workspace_id: workspaceId() };
  const req = id ? supabase.from(table).update(input).eq('id', id).eq('workspace_id', workspaceId()).select().single() : supabase.from(table).insert(input).select().single();
  const response = await req;
  if (response.error?.code === '23505' && table === 'invoices') {
    throw new Error('An invoice with this number already exists for this vendor.');
  }
  return result(response);
}
export async function deleteRow(table, id) { return result(await supabase.from(table).delete().eq('id', id).eq('workspace_id', workspaceId())); }
export async function logActivity(action, entityType, entityId = null, details = {}) {
  result(await supabase.from('activity_logs').insert({ workspace_id: workspaceId(), actor_id: context.user.id, action, entity_type: entityType, entity_id: entityId, details }));
}
export async function uploadDocument(file, kind = 'invoice', onProgress = () => {}) {
  const ctx = await requireWorkspace();
  const maxBytes = 15 * 1024 * 1024;
  const allowed = kind === 'invoice' ? ['application/pdf','image/jpeg','image/png','image/webp'] : ['application/pdf','image/jpeg','image/png','image/webp'];
  if (!allowed.includes(file.type)) throw new Error('Choose a PDF, JPG, PNG or WebP file.');
  if (file.size > maxBytes) throw new Error('The file is too large. Maximum size is 15 MB.');
  if (!file.size) throw new Error('The selected file is empty.');
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const hash = [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('');
  const clean = file.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]/g, '-').replace(/\.{2,}/g, '.').slice(-100) || 'document';
  const path = `${ctx.workspace.id}/${ctx.user.id}/${crypto.randomUUID()}-${clean}`;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Your session expired. Sign in again before uploading.');
  const projectUrl = new URL(config.supabaseUrl);
  const host = projectUrl.hostname.endsWith('.supabase.co') ? `https://${projectUrl.hostname.replace('.supabase.co','.storage.supabase.co')}` : config.supabaseUrl.replace(/\/$/,'');
  await new Promise((resolve,reject)=>{
    const upload = new tus.Upload(file, {
      endpoint: `${host}/storage/v1/upload/resumable`,
      headers: { authorization: `Bearer ${session.access_token}`, apikey: publishableKey },
      uploadDataDuringCreation: true, chunkSize: 6 * 1024 * 1024, retryDelays: [0,3000,5000,10000,20000],
      removeFingerprintOnSuccess: true,
      metadata: { bucketName: 'financial-documents', objectName: path, contentType: file.type, cacheControl: '3600' },
      onProgress(sent,total) { onProgress(Math.min(100,Math.round(sent/total*100))); },
      onError() { reject(new Error('The private document upload failed. Check your connection and workspace access.')); },
      onSuccess() { resolve(true); }
    });
    upload.start();
  });
  return { path, hash, size: file.size, type: file.type };
}
export async function uploadInvoice(file,onProgress=()=>{}) {
  const ctx=await requireWorkspace();const saved = await uploadDocument(file,'invoice',percent=>onProgress(percent,'Uploading document securely'));
  const inserted=await supabase.from('invoices').insert({ workspace_id: ctx.workspace.id, created_by:ctx.user.id, original_file_path: saved.path, file_sha256: saved.hash, file_size: saved.size, processing_status: 'pending_review', payment_status: 'unpaid', currency: 'INR' }).select().single();
  if(inserted.error){await supabase.storage.from('financial-documents').remove([saved.path]);if(inserted.error.code==='23505')throw new Error('This document appears to be a duplicate of an invoice already in this workspace.');throw new Error('The upload finished but the invoice record could not be created.');}
  const row=inserted.data;
  await logActivity('invoice_uploaded', 'invoice', row.id, { file_name: file.name });
  onProgress(100,'Upload complete · extracting invoice details');
  const { data, error } = await supabase.functions.invoke('extract-invoice', { body: { invoice_id: row.id } });
  if (error) throw new Error(await edgeErrorMessage(error, 'The file was uploaded, but extraction did not start. You can retry from invoice details.'));
  return { invoice: data?.invoice || row, extraction: data?.extraction };
}
export async function retryExtraction(invoiceId) {
  const { data, error } = await supabase.functions.invoke('extract-invoice', { body: { invoice_id: invoiceId, retry: true } });
  if (error) throw new Error(await edgeErrorMessage(error, 'Invoice extraction could not be retried. Check the Edge Function configuration.'));
  return data;
}
export async function signedDocument(path) {
  const { data, error } = await supabase.storage.from('financial-documents').createSignedUrl(path, 60);
  if (error) throw new Error('The source document is unavailable or access was denied.'); return data.signedUrl;
}
export async function removeDocument(path) {
  if(!path)return;
  const {error}=await supabase.storage.from('financial-documents').remove([path]);
  if(error)throw new Error('The source file could not be removed. Delete was stopped.');
}
export async function documentReferenced(path) {
  if(!path)return false;
  const [invoice,expense]=await Promise.all([
    supabase.from('invoices').select('id').eq('workspace_id',workspaceId()).eq('original_file_path',path).limit(1),
    supabase.from('expenses').select('id').eq('workspace_id',workspaceId()).eq('receipt_file_path',path).limit(1)
  ]);
  result(invoice);result(expense);return Boolean(invoice.data?.length||expense.data?.length);
}
export async function assistantQuestion(question) {
  const { data, error } = await supabase.functions.invoke('ai-assistant', { body: { question } });
  if (error) throw new Error(await edgeErrorMessage(error, 'The assistant is not available. Confirm the Edge Function and Gemini configuration.'));
  return data;
}
