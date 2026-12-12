import Chart from 'chart.js/auto';
import { configured, supabase, requireWorkspace, clearContext, listRows, allRows, getRow, saveRow, deleteRow, logActivity, uploadDocument, uploadInvoice, retryExtraction, signedDocument, removeDocument, documentReferenced, assistantQuestion, workspaceDailyTotals, workspaceExpenseCategoryTotals, workspaceVendorTotals, workspacePendingBalances, upcomingInvoices } from '../services/data.js';
import { groupAggregateRows, monthlySeries, totalForKind } from '../services/aggregates.js';
import { escapeHtml as esc, money, formatDate, initials, toast, csvDownload, dateRange, inRange } from './utils.js';
import { icon, hydrateIcons } from './icons.js';
import { appUrl, authErrorMessage, dashboardUrl, isDuplicateSignupResponse, validatePasswordReset, validateSignup } from './auth.js';
import { config } from './runtime-config.generated.js';
import { derivePaymentStatus } from '../supabase/functions/_shared/invoice-status.js';

const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
let manualLogout = false;
const page = document.body.dataset.page;
const pageTitles = { dashboard:'Overview', invoices:'Invoices', 'upload-invoice':'Upload invoice', 'invoice-details':'Invoice details', expenses:'Expenses', vendors:'Vendors', categories:'Categories', reports:'Reports', analytics:'Analytics', settings:'Settings', billing:'Billing', profile:'My profile' };
const planRows = [
  { id:'free', name:'Free', monthly:0, extractions:10, features:['10 invoice extractions / month','Basic expense management','Basic dashboard','Limited reports'] },
  { id:'starter', name:'Starter', monthly:199, extractions:100, features:['100 invoice extractions / month','Expense management','Vendor management','CSV export'] },
  { id:'pro', name:'Pro', monthly:499, extractions:500, features:['500 invoice extractions / month','Advanced analytics','AI financial assistant','Excel-compatible exports'] },
  { id:'business', name:'Business', monthly:999, extractions:1500, features:['1,500 invoice extractions / month','Advanced reports','Team capability planned','Priority support'] }
];
const statusBadge = (status='') => `<span class="badge ${esc(String(status).toLowerCase())}">${esc(String(status).replaceAll('_',' '))}</span>`;
const iconButton = (action, label, name, id) => `<button class="top-icon" type="button" data-action="${action}" data-id="${esc(id)}" aria-label="${esc(label)}">${icon(name)}</button>`;
const empty = (title, detail, action='', label='') => `<div class="empty-state"><div class="empty-icon">${icon('file-text',20)}</div><h3>${esc(title)}</h3><p>${esc(detail)}</p>${action?`<button class="btn btn-primary btn-sm" type="button" data-action="${action}">${icon('plus',14)}${esc(label)}</button>`:''}</div>`;
const field = (name,label,value='',type='text',attrs='') => `<div class="form-field"><label for="f-${name}">${esc(label)}</label><input class="input" id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" ${attrs}></div>`;
const selectField = (name,label,value,options,attrs='') => `<div class="form-field"><label for="f-${name}">${esc(label)}</label><select class="select" id="f-${name}" name="${name}" ${attrs}>${options.map(o=>`<option value="${esc(o.value)}" ${o.value===value?'selected':''}>${esc(o.label)}</option>`).join('')}</select></div>`;
function pageHead(title, desc, actions='') { return `<div class="page-head"><div><div class="eyebrow">Finora workspace</div><h1 class="page-title">${esc(title)}</h1><p class="page-subtitle">${esc(desc)}</p></div><div class="head-actions">${actions}</div></div>`; }
function setupMessage(message) { const root=$('#app-content'); if(root) root.innerHTML=`<div class="card empty-state" style="margin:35px auto;max-width:700px"><div class="empty-icon">${icon('circle-alert',20)}</div><h3>Workspace setup needed</h3><p>${esc(message)}</p><p>Set <code>SUPABASE_URL</code> and <code>SUPABASE_PUBLISHABLE_KEY</code>, apply <code>supabase/migrations</code>, then run <code>npm run build</code>.</p><a class="btn btn-primary" href="../index.html">Back to Finora</a></div>`; }

async function start() {
  hydrateIcons();
  window.addEventListener('finora:row-cap',event=>{
    const table=String(event.detail?.table||'records').replaceAll('_',' ');
    const cap=Number(event.detail?.cap||50000).toLocaleString();
    toast(`This workspace has more than ${cap} ${table}. The displayed export was capped; narrow the data before exporting.`, 'error');
  });
  supabase?.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && !manualLogout && document.body.dataset.private === 'true') {
      location.replace(`../login.html?next=${encodeURIComponent(location.pathname.split('/').pop() || 'dashboard.html')}`);
    }
  });
  if (page === 'landing') renderLandingPrices();
  if (page === 'pricing') renderPricingPage();
  if (page === 'auth') return handleAuthPage();
  if (page === 'contact') return handleContactPage();
  if (document.body.dataset.private === 'true') {
    if (!configured) return setupMessage('This private page needs a configured Supabase project.');
    try {
      const ctx = await requireWorkspace();
      hydrateProfile(ctx);
      bindShell();
      await renderPrivatePage(ctx);
    } catch (e) {
      const { data: { session } = {} } = await supabase.auth.getSession().catch(()=>({data:{}}));
      if (!session) { location.replace(`../login.html?next=${encodeURIComponent(location.pathname.split('/').pop() || 'dashboard.html')}`); return; }
      setupMessage(e.message || 'We could not load this workspace.');
    }
  }
}
function hydrateProfile(ctx) {
  const name=ctx.profile?.full_name || ctx.user.email || 'Your account'; const workspace=ctx.workspace?.name || 'My workspace';
  localStorage.setItem('finora-date-format',ctx.workspace?.date_format||'medium');
  $('#user-name').textContent=name; $('#user-email').textContent=ctx.user.email || ''; $('#user-avatar').textContent=initials(name); $('#top-avatar').textContent=initials(name);
  $('#workspace-name').textContent=workspace; $('#workspace-initials').textContent=initials(workspace); $('#breadcrumb-title').textContent=pageTitles[page] || 'Workspace';
  $$('[data-nav]').forEach(a=>a.classList.toggle('active',a.dataset.nav===page || (page==='upload-invoice'&&a.dataset.nav==='invoices') || (page==='invoice-details'&&a.dataset.nav==='invoices')));
}
function bindShell() {
  $('#logout-button')?.addEventListener('click', async()=>{manualLogout=true;const {error}=await supabase.auth.signOut();if(error){manualLogout=false;toast('You could not be logged out. Check your connection and try again.','error');return;}clearContext();location.href='../index.html';});
  $('#workspace-switch')?.addEventListener('click',()=>toast('Workspace switching is coming soon.'));
  const toggle=()=>{$('#sidebar')?.classList.toggle('open');$('#mobile-overlay')?.classList.toggle('show');};
  $('#mobile-menu')?.addEventListener('click',toggle);$('#mobile-overlay')?.addEventListener('click',toggle);
  $('#global-search')?.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.value.trim())location.href=`invoices.html?q=${encodeURIComponent(e.target.value.trim())}`;});
}
async function renderPrivatePage(ctx) {
  const root=$('#app-content');
  try {
    if(page==='dashboard') await renderDashboard(root,ctx);
    else if(page==='invoices') await renderInvoices(root);
    else if(page==='upload-invoice') renderUpload(root);
    else if(page==='invoice-details') await renderInvoiceDetails(root);
    else if(page==='expenses') await renderExpenses(root);
    else if(page==='vendors') await renderVendors(root);
    else if(page==='categories') await renderCategories(root);
    else if(page==='reports') await renderReports(root,ctx);
    else if(page==='analytics') await renderAnalytics(root,ctx);
    else if(page==='settings') renderSettings(root,ctx);
    else if(page==='billing') await renderBilling(root,ctx);
    else if(page==='profile') renderProfile(root,ctx);
    hydrateIcons(root); bindGlobalActions(root);
  } catch(e) { root.innerHTML=pageHead(pageTitles[page]||'Workspace','')+`<div class="card">${empty('Unable to load data',e.message||'Check your connection and try again.')}</div>`; hydrateIcons(root); }
}
function bindGlobalActions(root) {
  root.addEventListener('click', async e=>{
    const b=e.target.closest('[data-action]'); if(!b)return;
    const act=b.dataset.action,id=b.dataset.id;
    try {
      if(act==='new-expense') openExpenseModal();
      else if(act==='new-income') openIncomeModal();
      else if(act==='new-invoice') await openInvoiceModal();
      else if(act==='new-vendor') openVendorModal();
      else if(act==='new-category') openCategoryModal();
      else if(act==='edit-expense') openExpenseModal(await getRow('expenses',id));
      else if(act==='delete-expense') await removeRecord('expenses',id,'expense');
      else if(act==='edit-vendor') openVendorModal(await getRow('vendors',id));
      else if(act==='delete-vendor') await removeRecord('vendors',id,'vendor');
      else if(act==='view-vendor') await openVendorHistory(id);
      else if(act==='edit-category') openCategoryModal(await getRow('expense_categories',id));
      else if(act==='delete-category') await removeRecord('expense_categories',id,'category');
      else if(act==='delete-invoice') await removeRecord('invoices',id,'invoice');
      else if(act==='view-invoice') location.href=`invoice-details.html?id=${encodeURIComponent(id)}`;
      else if(act==='create-expense-from-receipt') await createExpenseFromReceipt(id);
      else if(act==='view-receipt') await openExpenseReceipt(id);
      else if(act==='upload-invoice') location.href='upload-invoice.html';
      else if(act==='export-expenses') await exportTable('expenses');
      else if(act==='export-invoices') await exportTable('invoices');
      else if(act==='export-report') await exportReport();
      else if(act==='refresh') await renderPrivatePage(await requireWorkspace());
      else if(act==='export-all') await exportAll();
      else if(act==='delete-income') await removeRecord('financial_transactions',id,'income record');
      else if(act==='retry-extraction') await doRetry(id);
      else if(act==='invoice-file') await openInvoiceFile(id);
      else if(act==='assistant-ask') await askAssistant(b.dataset.question || '');
      else if(act==='billing-plan') toast('Billing checkout is not configured. Add eligible provider credentials and configure a verified webhook before accepting payment.','error');
    } catch(err){toast(err.message||'The action could not be completed.','error');}
  });
}
function currentChart(id){ const el=document.getElementById(id); if(el&&el._chart){el._chart.destroy();el._chart=null;} return el; }
function makeChart(id, config){const el=currentChart(id);if(el)el._chart=new Chart(el,config);}
const chartColors=['#348568','#93b8a5','#d7a353','#789caf','#ad8bba','#d78875','#a9b5ae'];
function rangeControls(){return `<select id="date-filter" class="select" aria-label="Dashboard date range"><option value="today">Today</option><option value="week">This week</option><option value="month" selected>This month</option><option value="quarter">Last 3 months</option><option value="year">This year</option><option value="custom">Custom range</option></select><span id="custom-dates" class="filters-row hidden"><input id="from-date" class="input" type="date" aria-label="From date"><input id="to-date" class="input" type="date" aria-label="To date"></span><select id="currency-filter" class="select" aria-label="Currency"><option>INR</option><option>USD</option><option>GBP</option><option>EUR</option><option>AED</option><option>SGD</option></select>`;}
async function renderDashboard(root,ctx) {
  const [invoices,expenses,categories,activity,upcoming,pendingRows]=await Promise.all([
    listRows('invoices',{limit:5,order:'created_at'}),
    listRows('expenses',{limit:5,order:'transaction_date'}),
    listRows('expense_categories',{limit:500}),
    listRows('activity_logs',{limit:6,order:'created_at'}),
    upcomingInvoices({limit:5}),
    workspacePendingBalances()
  ]);
  const {data:subscription,error:subscriptionError}=await supabase.from('subscriptions').select('plan_id').eq('workspace_id',ctx.workspace.id).in('status',['active','trialing']).order('created_at',{ascending:false}).limit(1).maybeSingle();
  const assistantCard=subscriptionError
    ? `<section class="card"><div class="card-head"><div><h2 class="card-title">Ask Finora</h2></div></div><div class="notice" style="margin:15px 18px">We could not verify this workspace’s assistant plan. <a href="billing.html" style="color:#176b55;font-weight:600">Check billing</a>.</div></section>`
    : ['pro','business'].includes(subscription?.plan_id)
      ? `<section class="card"><div class="card-head"><div><h2 class="card-title">Ask Finora</h2><div class="card-kicker">Read-only answers based on this workspace</div></div><span data-icon="sparkles"></span></div><div style="padding:15px 18px"><div class="filters-row" style="margin-bottom:12px"><button class="btn btn-sm" data-action="assistant-ask" data-question="How much did I spend this month?">Spend this month</button><button class="btn btn-sm" data-action="assistant-ask" data-question="Which category has the highest expenses?">Top category</button></div><form id="assistant-form" style="display:flex;gap:7px"><input class="input" id="assistant-question" placeholder="Ask about your finances…" style="flex:1" aria-label="Ask a financial question"><button class="btn btn-primary btn-sm" type="submit" aria-label="Send question">${icon('arrow-right')}</button></form><div id="assistant-answer" class="muted" style="font-size:11px;margin-top:12px">Answers use authorized workspace data and may include AI-generated suggestions.</div></div></section>`
      : `<section class="card"><div class="card-head"><div><h2 class="card-title">Ask Finora</h2><div class="card-kicker">Available on Pro and Business plans</div></div><span data-icon="sparkles"></span></div><div class="notice" style="margin:15px 18px">The AI assistant is available on Pro and Business plans. <a href="billing.html" style="color:#176b55;font-weight:600">View plans</a>.</div></section>`;
  root.innerHTML=`${pageHead('Overview','A live view of income, spending and upcoming payments.',`<button class="btn" data-action="new-income">${icon('plus')}Record income</button><button class="btn btn-primary" data-action="new-expense">${icon('plus')}Add expense</button>`)}
  <div class="toolbar">${rangeControls()}<button class="btn btn-sm" data-action="refresh">${icon('arrow-up-down')}Refresh</button></div>
  <div id="dashboard-stats" class="stat-grid"></div>
  <div class="dashboard-grid"><section class="card"><div class="card-head"><div><h2 class="card-title">Income & expenses</h2><div class="card-kicker">Monthly totals, selected currency only</div></div></div><div class="chart-wrap"><canvas id="cashflow-chart" aria-label="Monthly income and expense chart"></canvas></div></section><section class="card"><div class="card-head"><div><h2 class="card-title">Expense categories</h2><div class="card-kicker">Verified expense entries</div></div></div><div class="category-chart"><canvas id="category-chart" aria-label="Expense category breakdown" style="max-width:155px"></canvas><div id="category-legend" class="category-legend"></div></div></section></div>
  <div class="dashboard-grid"><section class="card"><div class="card-head"><div><h2 class="card-title">Recent invoices</h2><div class="card-kicker">Review status and outstanding balances</div></div><a class="btn btn-sm" href="invoices.html">View all</a></div><div id="recent-invoices"></div></section><section class="card"><div class="card-head"><div><h2 class="card-title">Upcoming payments</h2><div class="card-kicker">Verified invoices due soon</div></div><span data-icon="calendar-days"></span></div><div id="upcoming-payments"></div></section></div>
  <div class="dashboard-grid"><section class="card"><div class="card-head"><div><h2 class="card-title">Recent expenses</h2><div class="card-kicker">Your latest recorded spending</div></div><a class="btn btn-sm" href="expenses.html">View all</a></div><div id="recent-expenses"></div></section>${assistantCard}</div>
  <section class="card" style="margin-top:15px"><div class="card-head"><div><h2 class="card-title">Recent activity</h2><div class="card-kicker">Latest workspace changes</div></div></div><div id="recent-activity"></div></section>`;
  hydrateIcons(root); const defaultCurrency=ctx.workspace.default_currency||'INR'; $('#currency-filter').value=defaultCurrency;
  let renderSequence=0;
  const update=async()=>{
    const sequence=++renderSequence;
    const preset=$('#date-filter').value;
    const range=preset==='custom'?{start:$('#from-date').value,end:$('#to-date').value}:dateRange(preset);
    const currency=$('#currency-filter').value;
    const [dailyRows,categoryRows]=await Promise.all([
      workspaceDailyTotals(range.start,range.end),
      workspaceExpenseCategoryTotals(range.start,range.end)
    ]);
    if(sequence!==renderSequence)return;
    const income=totalForKind(dailyRows,'inflow',currency);
    const expense=totalForKind(dailyRows,'expense',currency);
    const pending=Number(pendingRows.find(row=>row.currency===currency)?.amount||0);
    const net=income-expense;
    const stats=[['Total income',money(income,currency),'Recorded income transactions','trending-up',''],['Total expenses',money(expense,currency),'Expenses in selected range','arrow-down-left','amber'],['Net cash flow',money(net,currency),'Income less recorded expenses','chart-no-axes-combined',net<0?'rose':''],['Pending payments',money(pending,currency),'Outstanding verified invoices','receipt','blue']];
    $('#dashboard-stats').innerHTML=stats.map(([label,value,note,ico,color])=>`<article class="card stat-card"><div class="stat-top">${label}<span class="stat-icon ${color}">${icon(ico)}</span></div><div class="stat-value">${value}</div><div class="stat-note">${note}</div></article>`).join('');
    renderCashflow(dailyRows,currency);
    renderCategoriesChart(categoryRows,categories.data,currency);
  };
  $('#date-filter').addEventListener('change',()=>{$('#custom-dates').classList.toggle('hidden',$('#date-filter').value!=='custom');update().catch(e=>toast(e.message,'error'));});
  $('#currency-filter').addEventListener('change',()=>update().catch(e=>toast(e.message,'error')));
  $('#from-date').addEventListener('change',()=>update().catch(e=>toast(e.message,'error')));
  $('#to-date').addEventListener('change',()=>update().catch(e=>toast(e.message,'error')));
  update().catch(e=>toast(e.message,'error'));
  $('#recent-invoices').innerHTML=smallTable(invoices.data,'invoice');
  $('#upcoming-payments').innerHTML=smallTable(upcoming,'invoice',true);
  $('#recent-expenses').innerHTML=smallTable(expenses.data,'expense');
  $('#recent-activity').innerHTML=activity.data.length?`<div class="table-wrap"><table class="data-table"><tbody>${activity.data.map(a=>`<tr><td>${esc(a.action.replaceAll('_',' '))}</td><td>${esc(a.entity_type||'workspace')}</td><td>${formatDate(a.created_at?.slice(0,10))}</td></tr>`).join('')}</tbody></table></div>`:empty('No activity yet','New invoices and expense entries will appear here.');
  $('#assistant-form')?.addEventListener('submit',async e=>{e.preventDefault();await askAssistant($('#assistant-question').value);});
}
function renderCashflow(dailyRows,currency,chartId='cashflow-chart') {
  const income=monthlySeries(dailyRows,'inflow',currency);
  const expenses=monthlySeries(dailyRows,'expense',currency);
  makeChart(chartId,{type:'bar',data:{labels:income.map(row=>row.label),datasets:[{label:'Income',data:income.map(row=>row.amount),backgroundColor:'#37876b',borderRadius:4},{label:'Expenses',data:expenses.map(row=>row.amount),backgroundColor:'#d5a24e',borderRadius:4}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:'bottom',labels:{boxWidth:9,usePointStyle:true,font:{size:10}}},tooltip:{callbacks:{label:c=>`${c.dataset.label}: ${money(c.raw,currency)}`}},},scales:{x:{grid:{display:false},ticks:{font:{size:10}}},y:{grid:{color:'#edf1ef'},ticks:{font:{size:10},callback:v=>Intl.NumberFormat(undefined,{notation:'compact'}).format(v)}}}}});
}
function renderCategoriesChart(categoryRows,categories,currency) {
  const names=new Map(categories.map(category=>[category.id,category.name]));
  const top=categoryRows.filter(row=>row.currency===currency)
    .map(row=>[names.get(row.category_id)||'Uncategorized',Number(row.total_amount||0)])
    .sort((a,b)=>b[1]-a[1]).slice(0,6);
  if(!top.length){$('#category-legend').innerHTML='<span class="muted">No expenses in this range</span>';currentChart('category-chart');return;}
  makeChart('category-chart',{type:'doughnut',data:{labels:top.map(x=>x[0]),datasets:[{data:top.map(x=>x[1]),backgroundColor:chartColors,borderWidth:0,hoverOffset:3}]},options:{cutout:'72%',plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>`${c.label}: ${money(c.raw)}`}}}}});
  $('#category-legend').innerHTML=top.map(([name,val],i)=>`<div class="legend-item"><span class="legend-label"><span class="legend-dot" style="background:${chartColors[i]}"></span>${esc(name)}</span><strong>${money(val)}</strong></div>`).join('');
}
function smallTable(rows, kind, showDue = false) {
  if (!rows.length) {
    return empty(
      kind === 'invoice' ? 'No invoices yet' : 'No expenses yet',
      kind === 'invoice'
        ? 'Upload an invoice to start tracking review and payment status.'
        : 'Add an expense to see spending here.',
      kind === 'invoice' ? 'upload-invoice' : 'new-expense',
      kind === 'invoice' ? 'Upload invoice' : 'Add expense'
    );
  }

  const itemLabel = kind === 'invoice' ? 'Invoice' : 'Expense';
  const dateLabel = showDue ? 'Due date' : 'Date';
  const rowsHtml = rows.map(row => {
    const name = kind === 'invoice'
      ? row.vendor_name || row.invoice_number || 'Invoice'
      : row.description || 'Expense';
    const date = showDue
      ? row.due_date
      : kind === 'invoice' ? row.invoice_date : row.transaction_date;
    const amount = kind === 'invoice'
      ? row.balance_due ?? row.total_amount
      : row.amount;
    const status = kind === 'invoice'
      ? row.processing_status === 'verified' ? derivePaymentStatus(row) : row.processing_status
      : 'recorded';
    const action = kind === 'invoice'
      ? `data-action="view-invoice" data-id="${esc(row.id)}"`
      : '';
    return `<tr ${action}><td>${esc(name)}</td><td>${formatDate(date)}</td><td class="amount">${money(amount, row.currency)}</td>${!showDue ? `<td>${statusBadge(status)}</td>` : ''}</tr>`;
  }).join('');

  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>${itemLabel}</th><th>${dateLabel}</th><th>Amount</th>${!showDue ? '<th>Status</th>' : ''}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

async function renderInvoices(root) {
  root.innerHTML = `${pageHead('Invoices', 'Upload and review invoices. AI extraction stays unverified until you confirm the details.', `<button class="btn" data-action="new-invoice">${icon('plus')}Manual invoice</button><button class="btn" data-action="export-invoices">${icon('download')}Export CSV</button><a class="btn btn-primary" href="upload-invoice.html">${icon('upload')}Upload invoice</a>`)}
    <div class="toolbar">
      <input class="input" id="invoice-search" placeholder="Search invoice number…" value="${esc(new URLSearchParams(location.search).get('q') || '')}">
      <select class="select" id="invoice-status"><option value="">All payment statuses</option>${['unpaid', 'partially_paid', 'paid', 'overdue'].map(value => `<option>${value}</option>`).join('')}</select>
      <select class="select" id="invoice-processing"><option value="">All processing states</option>${['processing', 'pending_review', 'verified', 'failed'].map(value => `<option>${value}</option>`).join('')}</select>
      <select class="select" id="invoice-sort"><option value="created_at">Newest first</option><option value="invoice_date">Invoice date</option><option value="total_amount">Amount</option></select>
    </div>
    <section class="card"><div id="invoice-table"></div><div class="footer-note" id="invoice-pagination"></div></section>`;

  let offset = 0;
  const load = async () => {
    const filters = {};
    if ($('#invoice-status').value) filters.payment_status = $('#invoice-status').value;
    if ($('#invoice-processing').value) filters.processing_status = $('#invoice-processing').value;

    const table = $('#invoice-table');
    const footer = $('#invoice-pagination');
    table.innerHTML = '<p class="muted">Loading invoices…</p>';
    try {
      const { data, count } = await listRows('invoices', {
        offset,
        limit: 25,
        search: $('#invoice-search').value,
        filters,
        order: $('#invoice-sort').value
      });
      table.innerHTML = data.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Invoice</th><th>Vendor</th><th>Invoice date</th><th>Due</th><th>Total</th><th>Balance</th><th>Review</th><th>Payment</th><th></th></tr></thead><tbody>${data.map(row => `<tr>
        <td><a href="invoice-details.html?id=${encodeURIComponent(row.id)}" style="font-weight:650;color:#176b55">${esc(row.invoice_number || 'Untitled invoice')}</a></td>
        <td>${esc(row.vendor_name || '—')}</td><td>${formatDate(row.invoice_date)}</td><td>${formatDate(row.due_date)}</td>
        <td class="amount">${money(row.total_amount, row.currency)}</td><td>${money(row.balance_due, row.currency)}</td>
        <td>${statusBadge(row.processing_status)}</td><td>${statusBadge(row.derived_payment_status)}</td>
        <td>${iconButton('view-invoice', 'Open invoice', 'eye', row.id)} ${iconButton('delete-invoice', 'Delete invoice', 'trash-2', row.id)}</td>
      </tr>`).join('')}</tbody></table></div>` : empty('No invoices found', 'Upload a PDF or image invoice, or enter one manually.', 'upload-invoice', 'Upload invoice');
      footer.innerHTML = `Showing ${count ? offset + 1 : 0}–${Math.min(offset + data.length, count)} of ${count} records <span style="float:right"><button class="btn btn-sm" id="prev-page" ${offset === 0 ? 'disabled' : ''}>Previous</button> <button class="btn btn-sm" id="next-page" ${offset + 25 >= count ? 'disabled' : ''}>Next</button></span>`;
      $('#prev-page')?.addEventListener('click', () => { offset = Math.max(0, offset - 25); load(); });
      $('#next-page')?.addEventListener('click', () => { offset += 25; load(); });
    } catch (error) {
      table.innerHTML = `<div class="notice" role="alert">${esc(error.message || 'Invoices could not be loaded. Check your connection and try again.')}</div>`;
      footer.textContent = '';
    }
  };

  $('#invoice-search').addEventListener('input', debounce(() => { offset = 0; load(); }, 250));
  ['invoice-status', 'invoice-processing', 'invoice-sort'].forEach(id => $('#'+id).addEventListener('change', () => { offset = 0; load(); }));
  await load();
}
async function openInvoiceModal(){const [vendors,ctx]=await Promise.all([allRows('vendors'),requireWorkspace()]);const html=`<div class="form-grid">${field('invoice_number','Invoice number','','text')}${field('vendor_name','Vendor name','','text','required')}${selectField('vendor_id','Match existing vendor','',[{value:'',label:'No linked vendor'},...vendors.map(v=>({value:v.id,label:v.name}))])}${field('invoice_date','Invoice date','','date')}${field('due_date','Due date','','date')}${selectField('currency','Currency',ctx.workspace.default_currency||'INR',['INR','USD','GBP','EUR','AED','SGD'].map(v=>({value:v,label:v})))}${field('subtotal','Subtotal','','number','step="0.01" min="0"')}${field('discount','Discount','0','number','step="0.01" min="0"')}${field('tax_amount','Tax amount','0','number','step="0.01" min="0"')}${field('total_amount','Total amount','','number','step="0.01" min="0.01" required')}${field('amount_paid','Amount paid','0','number','step="0.01" min="0"')}</div>`;openModal('Create invoice manually',html,async form=>{const f=Object.fromEntries(new FormData(form).entries()),total=numOrNull(f.total_amount),paid=Number(f.amount_paid||0);if(total===null||total<=0)throw new Error('Enter an invoice total greater than zero.');if(paid<0||paid>total)throw new Error('Amount paid must be between zero and the invoice total.');const balance=total-paid;const row=await saveRow('invoices',{invoice_number:f.invoice_number||null,vendor_name:f.vendor_name,vendor_id:f.vendor_id||null,invoice_date:f.invoice_date||null,due_date:f.due_date||null,currency:f.currency,subtotal:numOrNull(f.subtotal),discount:Number(f.discount||0),tax_amount:numOrNull(f.tax_amount),total_amount:total,amount_paid:paid,balance_due:balance,payment_status:balance===0?'paid':paid>0?'partially_paid':'unpaid',processing_status:'verified',verified_at:new Date().toISOString(),created_by:ctx.user.id,extraction_data:{line_items:[],confidence:100,extraction_warnings:[],source:'manual'}});await logActivity('invoice_created_manually','invoice',row.id);toast('Invoice created.');location.href=`invoice-details.html?id=${encodeURIComponent(row.id)}`;});}
function renderUpload(root){root.innerHTML=`${pageHead('Upload invoice','Add an original document. AI suggestions are saved as pending review until you confirm them.',`<a class="btn" href="invoices.html">${icon('file-text')}All invoices</a>`)}<section class="card" style="padding:20px;max-width:820px"><div class="upload-zone" id="upload-zone" role="button" tabindex="0" aria-label="Choose an invoice document"><div><div class="upload-icon">${icon('upload',22)}</div><h2 style="font-size:15px;margin:0 0 5px">Drop your invoice here</h2><p class="muted" style="font-size:12px;margin:0 0 13px">PDF, JPG, PNG or WebP · up to 15 MB</p><button class="btn btn-primary btn-sm" type="button" id="choose-file">Choose file</button><input id="invoice-file-input" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden></div></div><div id="upload-status" style="margin-top:15px"></div><div class="notice" style="margin-top:18px">Your original document is kept in a private storage bucket. Review all extracted fields and totals before verification.</div></section>`;const input=$('#invoice-file-input'),zone=$('#upload-zone'),choose=()=>input.click();$('#choose-file').addEventListener('click',choose);zone.addEventListener('click',e=>{if(e.target===zone||e.target.closest('.upload-zone > div'))choose();});zone.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose();}});zone.addEventListener('dragover',e=>{e.preventDefault();zone.classList.add('dragover');});zone.addEventListener('dragleave',()=>zone.classList.remove('dragover'));zone.addEventListener('drop',e=>{e.preventDefault();zone.classList.remove('dragover');if(e.dataTransfer.files[0])processInvoice(e.dataTransfer.files[0]);});input.addEventListener('change',()=>{if(input.files[0])processInvoice(input.files[0]);});}
async function processInvoice(file){const status=$('#upload-status');if(!status)return;status.innerHTML=`<div class="card" style="padding:14px"><div style="display:flex;justify-content:space-between;gap:10px;margin-bottom:9px"><strong>${esc(file.name)}</strong><span class="muted" id="upload-progress-label">Starting secure upload…</span></div><div class="progress-track"><span id="upload-progress-bar" style="width:0%"></span></div></div>`;try{const res=await uploadInvoice(file,(percent,label)=>{const bar=$('#upload-progress-bar'),text=$('#upload-progress-label');if(bar)bar.style.width=`${percent}%`;if(text)text.textContent=`${label} · ${percent}%`;});status.innerHTML=`<div class="notice"><strong>Upload complete.</strong> ${res.invoice?.processing_status==='pending_review'?'AI suggestions are ready for your review.':'Processing started.'} Open the invoice to check extracted fields.</div><div style="margin-top:12px"><a class="btn btn-primary" href="invoice-details.html?id=${encodeURIComponent(res.invoice.id)}">Review invoice ${icon('arrow-right')}</a></div>`;hydrateIcons(status);}catch(e){status.innerHTML=`<div class="notice" style="background:#fff6f6;border-color:#efd8d8;color:#964848">${esc(e.message)}<div style="margin-top:8px">If the file was already uploaded, find it in <a href="invoices.html" style="text-decoration:underline">Invoices</a>.</div></div>`;}}
async function openExpenseReceipt(id){const row=await getRow('expenses',id);if(!row?.receipt_file_path)throw new Error('This expense has no receipt attached.');const url=await signedDocument(row.receipt_file_path);window.open(url,'_blank','noopener');}

async function renderInvoiceDetails(root) {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) {
    root.innerHTML = `${pageHead('Invoice details', 'Select an invoice from your workspace.')}${empty('No invoice selected', 'Open an invoice from the list.')}`;
    return;
  }
  const row = await getRow('invoices', id);
  if (!row) {
    root.innerHTML = `${pageHead('Invoice details', '')}<section class="card">${empty('Invoice not found', 'This invoice may have been removed or you may not have access.')}</section>`;
    return;
  }

  const vendor = row.vendor_id ? await getRow('vendors', row.vendor_id).catch(() => null) : null;
  const data = row.extraction_data || {};
  const alreadyConverted = (await allRows('expenses', { source_invoice_id: row.id })).length > 0;
  const editable = ['pending_review', 'failed', 'verified'].includes(row.processing_status);
  const total = row.total_amount ?? data.total_amount;
  const paid = row.amount_paid ?? data.amount_paid ?? 0;
  const balance = row.balance_due ?? data.balance_due ?? (total == null ? '' : Math.max(0, Number(total) - Number(paid)));
  const recordedPaymentStatus = row.payment_status === 'overdue'
    ? (Number(paid) > 0 ? 'partially_paid' : 'unpaid')
    : row.payment_status || 'unpaid';
  const actions = [
    data.document_type === 'receipt' && row.processing_status === 'verified' && !alreadyConverted
      ? `<button class="btn btn-primary" data-action="create-expense-from-receipt" data-id="${esc(row.id)}">${icon('wallet')}Create expense</button>` : '',
    row.original_file_path ? `<button class="btn" data-action="invoice-file" data-id="${esc(row.id)}">${icon('eye')}View original</button>` : '',
    `<button class="btn btn-danger" data-action="delete-invoice" data-id="${esc(row.id)}">${icon('trash-2')}Delete</button>`
  ].join('');

  root.innerHTML = `${pageHead('Invoice review', `${row.original_file_path?.split('/').pop() || row.invoice_number || 'Invoice'} · review extracted data before confirming.`, actions)}
    <div class="dashboard-grid">
      <section class="card">
        <div class="card-head"><div><h2 class="card-title">Extracted information</h2><div class="card-kicker">${editable ? (row.processing_status === 'verified' ? 'Edit this verified invoice.' : 'Edit fields before verifying.') : 'Extraction is still processing.'} Overdue is derived from the due date and balance.</div></div><div>${statusBadge(row.processing_status)} ${statusBadge(derivePaymentStatus(row))}</div></div>
        <form id="invoice-review-form" class="settings-content">
          <input type="hidden" name="id" value="${esc(row.id)}">
          <div class="form-grid">
            ${field('invoice_number', 'Invoice number', row.invoice_number || data.invoice_number || '', 'text', editable ? '' : 'disabled')}
            ${field('vendor_name', 'Vendor name', row.vendor_name || vendor?.name || data.vendor_name || '', 'text', editable ? '' : 'disabled')}
            ${field('invoice_date', 'Invoice date', row.invoice_date || data.invoice_date || '', 'date', editable ? '' : 'disabled')}
            ${field('due_date', 'Due date', row.due_date || data.due_date || '', 'date', editable ? '' : 'disabled')}
            ${selectField('currency', 'Currency', row.currency || data.currency || '', [{ value: '', label: 'Choose currency' }, ...['INR', 'USD', 'GBP', 'EUR', 'AED', 'SGD'].map(value => ({ value, label: value }))], editable ? '' : 'disabled')}
            ${field('subtotal', 'Subtotal', row.subtotal ?? data.subtotal ?? '', 'number', `step="0.01" min="0" ${editable ? '' : 'disabled'}`)}
            ${field('discount', 'Discount', row.discount ?? data.discount ?? 0, 'number', `step="0.01" min="0" ${editable ? '' : 'disabled'}`)}
            ${field('tax_amount', 'Tax amount', row.tax_amount ?? data.tax_amount ?? '', 'number', `step="0.01" min="0" ${editable ? '' : 'disabled'}`)}
            ${field('total_amount', 'Total amount', total ?? '', 'number', `step="0.01" min="0" ${editable ? '' : 'disabled'}`)}
            ${field('amount_paid', 'Amount paid', paid, 'number', `step="0.01" min="0" ${editable ? '' : 'disabled'}`)}
            ${field('balance_due', 'Balance due', balance, 'number', `step="0.01" min="0" ${editable ? '' : 'disabled'}`)}
            ${selectField('payment_status', 'Recorded payment status', recordedPaymentStatus, ['unpaid', 'partially_paid', 'paid'].map(value => ({ value, label: value.replaceAll('_', ' ') })), editable ? '' : 'disabled')}
          </div>
          <div class="form-field" style="margin-top:14px"><label for="f-vendor_tax_id">Vendor tax ID</label><input class="input" id="f-vendor_tax_id" name="vendor_tax_id" value="${esc(data.vendor_tax_id || '')}" ${editable ? '' : 'disabled'}></div>
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-top:19px"><span class="muted" style="font-size:10px">Extraction confidence: ${Number(data.confidence || 0)}% · verify from the original document.</span><div>${editable ? `<button class="btn btn-primary" type="submit">${row.processing_status === 'verified' ? 'Save changes' : 'Confirm and verify'}</button>` : '<a class="btn" href="invoices.html">Back to invoices</a>'}</div></div>
        </form>
      </section>
      <section class="card">
        <div class="card-head"><div><h2 class="card-title">Source & extraction</h2><div class="card-kicker">Original document is preserved.</div></div></div>
        <div style="padding:17px"><div class="notice">${editable && row.processing_status !== 'verified' ? 'AI output is a suggestion, not verified accounting data. Check the source before confirming.' : 'This record was verified by a workspace member.'}</div>
          ${['failed', 'pending_review'].includes(row.processing_status) ? `<button class="btn btn-primary" style="margin-top:13px" data-action="retry-extraction" data-id="${esc(row.id)}">${icon('sparkle')}Retry extraction</button>` : ''}
          <h3 style="font-size:12px;margin:20px 0 7px">Extraction warnings</h3>${(data.extraction_warnings || []).length ? `<ul class="muted" style="font-size:11px;padding-left:17px">${data.extraction_warnings.map(message => `<li>${esc(message)}</li>`).join('')}</ul>` : '<p class="muted" style="font-size:11px">No extraction warnings reported.</p>'}
          <h3 style="font-size:12px;margin:20px 0 7px">Line items</h3>${(data.line_items || []).length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Description</th><th>Qty</th><th>Amount</th></tr></thead><tbody>${data.line_items.map(item => `<tr><td>${esc(item.description || '—')}</td><td>${esc(item.quantity ?? '—')}</td><td>${money(item.amount, row.currency || data.currency)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="font-size:11px">No line items were extracted.</p>'}
        </div>
      </section>
    </div>`;
  hydrateIcons(root);
  $('#invoice-review-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget).entries());
    if (!fields.currency) { toast('Choose the invoice currency before saving.', 'error'); return; }
    const values = {
      invoice_number: fields.invoice_number || null,
      invoice_date: fields.invoice_date || null,
      due_date: fields.due_date || null,
      vendor_name: fields.vendor_name || null,
      currency: fields.currency,
      subtotal: numOrNull(fields.subtotal),
      discount: numOrNull(fields.discount) ?? 0,
      tax_amount: numOrNull(fields.tax_amount),
      total_amount: numOrNull(fields.total_amount),
      amount_paid: numOrNull(fields.amount_paid),
      balance_due: numOrNull(fields.balance_due),
      payment_status: fields.payment_status,
      processing_status: 'verified',
      verified_at: row.verified_at || new Date().toISOString(),
      extraction_data: { ...data, vendor_tax_id: fields.vendor_tax_id || null }
    };
    if (values.amount_paid != null && values.amount_paid < 0) { toast('Amount paid cannot be negative.', 'error'); return; }
    if (values.total_amount != null && values.amount_paid != null && values.amount_paid > values.total_amount) { toast('Amount paid cannot exceed the invoice total.', 'error'); return; }
    if (values.total_amount != null && values.balance_due != null && values.amount_paid != null && Math.abs(values.total_amount - values.amount_paid - values.balance_due) > 0.02) { toast('Total, amount paid and balance due must reconcile.', 'error'); return; }
    if (values.payment_status === 'paid' && values.balance_due != null && values.balance_due !== 0) { toast('Set the balance due to zero before marking this invoice paid.', 'error'); return; }
    if (values.subtotal != null && values.tax_amount != null && values.total_amount != null && Math.abs(values.subtotal - values.discount + values.tax_amount - values.total_amount) > Math.max(0.03, values.total_amount * 0.01)) { toast('Subtotal, discount, tax and total do not reconcile.', 'error'); return; }
    await saveRow('invoices', values, row.id);
    await logActivity(row.processing_status === 'verified' ? 'invoice_updated' : 'invoice_verified', 'invoice', row.id);
    toast(row.processing_status === 'verified' ? 'Invoice changes saved.' : 'Invoice verified and saved.');
    await renderInvoiceDetails(root);
  });
}

function numOrNull(v){return v===''||v==null?null:Number(v);}
async function doRetry(id){await retryExtraction(id);toast('Extraction retry submitted.');location.reload();}
async function openInvoiceFile(id){const row=await getRow('invoices',id);if(!row?.original_file_path)throw new Error('No original file is attached.');const url=await signedDocument(row.original_file_path);window.open(url,'_blank','noopener');}

async function renderExpenses(root){const [data,categories,vendors]=await Promise.all([listRows('expenses',{limit:100}),allRows('expense_categories'),allRows('vendors')]);root.innerHTML=`${pageHead('Expenses','Record and organize business spending.',`<button class="btn" data-action="export-expenses">${icon('download')}Export CSV</button><button class="btn btn-primary" data-action="new-expense">${icon('plus')}Add expense</button>`)}<div class="toolbar"><input class="input" id="expense-search" placeholder="Search expenses…"><select class="select" id="expense-category"><option value="">All categories</option>${categories.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select><select class="select" id="expense-currency"><option value="">All currencies</option>${['INR','USD','GBP','EUR','AED','SGD'].map(c=>`<option>${c}</option>`).join('')}</select><input class="input" type="date" id="expense-from" aria-label="From date"><input class="input" type="date" id="expense-to" aria-label="To date"></div><section class="card"><div id="expense-table"></div><div class="footer-note">Amount totals remain separated by currency. No exchange conversion is applied.</div></section>`;const render=()=>{const q=$('#expense-search').value.toLowerCase(),cat=$('#expense-category').value,cur=$('#expense-currency').value,start=$('#expense-from').value,end=$('#expense-to').value;const rows=data.data.filter(x=>(!q||`${x.description} ${x.notes}`.toLowerCase().includes(q))&&(!cat||x.category_id===cat)&&(!cur||x.currency===cur)&&inRange(x.transaction_date,start,end));$('#expense-table').innerHTML=rows.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Vendor</th><th>Payment method</th><th>Amount</th><th></th></tr></thead><tbody>${rows.map(r=>`<tr><td>${formatDate(r.transaction_date)}</td><td>${esc(r.description||'Expense')}</td><td>${esc(categories.find(c=>c.id===r.category_id)?.name||'Uncategorized')}</td><td>${esc(vendors.find(v=>v.id===r.vendor_id)?.name||'—')}</td><td>${esc(r.payment_method||'—')}</td><td class="amount">${money(r.amount,r.currency)}</td><td>${r.receipt_file_path?iconButton('view-receipt','View receipt','eye',r.id):''} ${iconButton('edit-expense','Edit expense','pencil',r.id)} ${iconButton('delete-expense','Delete expense','trash-2',r.id)}</td></tr>`).join('')}</tbody></table></div>`:empty('No expenses match','Add an expense or adjust the filters.','new-expense','Add expense');};['expense-search','expense-category','expense-currency','expense-from','expense-to'].forEach(id=>$('#'+id).addEventListener('input',render));render();}
async function openExpenseModal(row=null){const editing=Boolean(row?.id);const [cats,vendors,ctx]=await Promise.all([allRows('expense_categories'),allRows('vendors'),requireWorkspace()]);const html=`<div class="form-grid">${field('description','Description',row?.description||'','text','required')}${field('amount','Amount',row?.amount||'','number','step="0.01" min="0.01" required')}${field('transaction_date','Transaction date',row?.transaction_date||new Date().toISOString().slice(0,10),'date','required')}${selectField('currency','Currency',row?.currency||(row?.source_invoice_id?'':ctx.workspace.default_currency||'INR'),[{value:'',label:'Choose currency'},...['INR','USD','GBP','EUR','AED','SGD'].map(v=>({value:v,label:v}))])}${selectField('category_id','Category',row?.category_id||'',[{value:'',label:'Uncategorized'},...cats.map(c=>({value:c.id,label:c.name}))])}${selectField('vendor_id','Vendor',row?.vendor_id||'',[{value:'',label:'No vendor'},...vendors.map(v=>({value:v.id,label:v.name}))])}${field('payment_method','Payment method',row?.payment_method||'','text','placeholder="Card, bank transfer…"')}${selectField('is_recurring','Recurring',String(Boolean(row?.is_recurring)),[{value:'false',label:'No'},{value:'true',label:'Yes'}])}</div><div class="form-field" style="margin-top:14px"><label for="f-notes">Notes</label><textarea class="textarea" id="f-notes" name="notes">${esc(row?.notes||'')}</textarea></div><div class="form-field" style="margin-top:12px"><label for="f-receipt">Receipt attachment (optional)</label><input class="input" id="f-receipt" name="receipt" type="file" accept="application/pdf,image/jpeg,image/png,image/webp"></div>`;openModal(editing?'Edit expense':'Add expense',html,async form=>{const f=new FormData(form);const fields={description:f.get('description'),amount:Number(f.get('amount')),currency:f.get('currency'),transaction_date:f.get('transaction_date'),category_id:f.get('category_id')||null,vendor_id:f.get('vendor_id')||null,payment_method:f.get('payment_method')||null,is_recurring:f.get('is_recurring')==='true',notes:f.get('notes')||null,source_invoice_id:row?.source_invoice_id||null,receipt_file_path:row?.receipt_file_path||null};if(!fields.description||fields.amount<=0)throw new Error('Enter a description and an amount greater than zero.');if(!fields.currency)throw new Error('Choose the expense currency.');const file=f.get('receipt');if(file?.size){const uploaded=await uploadDocument(file,'receipt');fields.receipt_file_path=uploaded.path;}const saved=await saveRow('expenses',fields,row?.id||null);await logActivity(editing?'expense_updated':'expense_created','expense',saved.id);toast(editing?'Expense updated.':'Expense added.');await renderPrivatePage(await requireWorkspace());});}
async function createExpenseFromReceipt(id){
  const invoice=await getRow('invoices',id);if(!invoice||invoice.processing_status!=='verified'||invoice.extraction_data?.document_type!=='receipt')throw new Error('Verify a receipt document before creating an expense.');
  const existing=await allRows('expenses',{source_invoice_id:id});if(existing.length)throw new Error('An expense has already been created from this receipt.');
  const [categories,vendors]=await Promise.all([allRows('expense_categories'),allRows('vendors')]);const suggestion=String(invoice.extraction_data?.suggested_category||'').toLowerCase();const category=categories.find(c=>c.name.toLowerCase()===suggestion);const vendor=vendors.find(v=>invoice.vendor_id===v.id);
  await openExpenseModal({description:invoice.vendor_name?'Receipt · '+invoice.vendor_name:'Receipt expense',amount:invoice.total_amount||'',currency:invoice.currency||'',transaction_date:invoice.invoice_date||new Date().toISOString().slice(0,10),category_id:category?.id||null,vendor_id:vendor?.id||null,receipt_file_path:invoice.original_file_path,source_invoice_id:invoice.id});
}async function openIncomeModal(){const ctx=await requireWorkspace();const html=`<div class="notice" style="margin-bottom:14px">Income is stored in the transaction’s original currency. Finora does not convert currencies.</div><div class="form-grid">${field('description','Description','','text','required')}${field('amount','Amount','','number','step="0.01" min="0.01" required')}${field('transaction_date','Transaction date',new Date().toISOString().slice(0,10),'date','required')}${selectField('currency','Currency',ctx.workspace.default_currency||'INR',['INR','USD','GBP','EUR','AED','SGD'].map(v=>({value:v,label:v})))}</div>`;openModal('Record income',html,async form=>{const f=new FormData(form),amount=Number(f.get('amount'));if(amount<=0)throw new Error('Enter an amount greater than zero.');const row=await saveRow('financial_transactions',{direction:'inflow',description:f.get('description'),amount,currency:f.get('currency'),transaction_date:f.get('transaction_date'),source:'manual'});await logActivity('income_recorded','financial_transaction',row.id);toast('Income recorded.');await renderPrivatePage(await requireWorkspace());});}
async function renderVendors(root){
  const [vendors,expenseTotals]=await Promise.all([allRows('vendors'),workspaceVendorTotals()]);
  root.innerHTML=`${pageHead('Vendors','Keep contact details, spending totals and vendor activity together.',`<button class="btn btn-primary" data-action="new-vendor">${icon('plus')}Add vendor</button>`)}<div class="toolbar"><input class="input" id="vendor-search" placeholder="Search vendors…"></div><section class="card"><div id="vendor-table"></div></section>`;
  const totalsByVendor=new Map();
  for(const row of expenseTotals){
    if(!totalsByVendor.has(row.vendor_id))totalsByVendor.set(row.vendor_id,[]);
    totalsByVendor.get(row.vendor_id).push(row);
  }
  const draw=()=>{
    const q=$('#vendor-search').value.toLowerCase();
    const filtered=vendors.filter(x=>`${x.name} ${x.email||''} ${x.tax_id||''}`.toLowerCase().includes(q));
    $('#vendor-table').innerHTML=filtered.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Vendor</th><th>Email</th><th>Tax ID</th><th>Total spending</th><th>Transactions</th><th></th></tr></thead><tbody>${filtered.map(v=>{
      const rows=totalsByVendor.get(v.id)||[];
      const total=rows.map(row=>money(row.total_amount,row.currency)).join(' · ')||'—';
      const count=rows.reduce((sum,row)=>sum+Number(row.transaction_count||0),0);
      return `<tr><td style="font-weight:650">${esc(v.name)}</td><td>${esc(v.email||'—')}</td><td>${esc(v.tax_id||'—')}</td><td class="amount">${total}</td><td>${count}</td><td>${iconButton('edit-vendor','Edit vendor','pencil',v.id)} ${iconButton('delete-vendor','Delete vendor','trash-2',v.id)} <button class="btn btn-sm" type="button" data-action="view-vendor" data-id="${esc(v.id)}">History</button></td></tr>`;
    }).join('')}</tbody></table></div>`:empty('No vendors found','Add vendors to connect them to invoices and expenses.','new-vendor','Add vendor');
  };
  $('#vendor-search').addEventListener('input',draw);draw();
}
async function openVendorHistory(id){
  const [vendor,page,totals]=await Promise.all([
    getRow('vendors',id),
    listRows('expenses',{filters:{vendor_id:id},limit:30,order:'transaction_date'}),
    workspaceVendorTotals()
  ]);
  if(!vendor)throw new Error('Vendor not found.');
  const rows=page.data;
  const summary=totals.filter(row=>row.vendor_id===id).map(row=>`<span class="badge active">${money(row.total_amount,row.currency)} · ${Number(row.transaction_count)} records</span>`).join(' ')||'<span class="muted">No linked expense totals</span>';
  const table=rows.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Description</th><th>Amount</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${formatDate(r.transaction_date)}</td><td>${esc(r.description)}</td><td class="amount">${money(r.amount,r.currency)}</td></tr>`).join('')}</tbody></table></div>`:empty('No transactions yet','Expenses assigned to this vendor will appear here.');
  showReadModal(vendor.name,`<div style="margin-bottom:14px"><div class="eyebrow">Total spending</div><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:7px">${summary}</div></div>${table}`);
}async function openVendorModal(row=null){const html=`<div class="form-grid">${field('name','Vendor name',row?.name||'','text','required')}${field('email','Email',row?.email||'','email')}${field('phone','Phone',row?.phone||'','tel')}${field('tax_id','Tax ID / GSTIN',row?.tax_id||'')}${field('country','Country',row?.country||'')}${field('website','Website',row?.website||'','url')}</div><div class="form-field" style="margin-top:14px"><label for="f-address">Address</label><textarea class="textarea" id="f-address" name="address">${esc(row?.address||'')}</textarea></div>`;openModal(row?'Edit vendor':'Add vendor',html,async form=>{const f=new FormData(form),fields=Object.fromEntries(f.entries());if(!fields.name?.trim())throw new Error('Enter the vendor name.');for(const k of ['email','phone','tax_id','country','website','address'])fields[k]=fields[k]||null;const saved=await saveRow('vendors',fields,row?.id);await logActivity(row?'vendor_updated':'vendor_created','vendor',saved.id);toast('Vendor saved.');await renderPrivatePage(await requireWorkspace());});}
async function renderCategories(root){const cats=await allRows('expense_categories');root.innerHTML=`${pageHead('Categories','Organize expense records with default and custom categories.',`<button class="btn btn-primary" data-action="new-category">${icon('plus')}Add category</button>`)}<section class="card"><div id="category-table"></div></section>`;$('#category-table').innerHTML=cats.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Category</th><th>Type</th><th>Created</th><th></th></tr></thead><tbody>${cats.map(r=>`<tr><td style="font-weight:650">${esc(r.name)}</td><td>${r.is_default?'Default':'Custom'}</td><td>${formatDate(r.created_at?.slice(0,10))}</td><td>${!r.is_default?`${iconButton('edit-category','Edit category','pencil',r.id)} ${iconButton('delete-category','Delete category','trash-2',r.id)}`:''}</td></tr>`).join('')}</tbody></table></div>`:empty('No categories yet','Default expense categories are added when your workspace is created.','new-category','Add category');}
async function openCategoryModal(row = null) {
  const html = `<div class="form-grid">${field('name', 'Category name', row?.name || '', 'text', 'required maxlength="60"')}</div>`;
  openModal(row ? 'Edit category' : 'Add category', html, async form => {
    const name = new FormData(form).get('name')?.trim();
    if (!name) throw new Error('Enter a category name.');
    const saved = await saveRow('expense_categories', { name, is_default: false }, row?.id);
    await logActivity(row ? 'category_updated' : 'category_created', 'expense_category', saved.id);
    toast('Category saved.');
    await renderPrivatePage(await requireWorkspace());
  });
}
async function removeRecord(table,id,label){if(!confirm(`Delete this ${label}? This cannot be undone.`))return;const existing=await getRow(table,id),path=table==='invoices'?existing?.original_file_path:existing?.receipt_file_path;await deleteRow(table,id);let cleanupFailed=false;try{if(path&&!(await documentReferenced(path)))await removeDocument(path);}catch{cleanupFailed=true;}await logActivity(`${label.replace(' ','_')}_deleted`,label.replace(' ','_'),id);toast(cleanupFailed?`${label} deleted, but its attached file could not be removed.`:`${label[0].toUpperCase()+label.slice(1)} deleted.`,cleanupFailed?'error':'success');await renderPrivatePage(await requireWorkspace());}

function openModal(title,html,onSubmit){document.querySelector('.modal-backdrop')?.remove();const layer=document.createElement('div');layer.className='modal-backdrop';layer.innerHTML=`<section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><h2 id="modal-title" style="font-size:15px;margin:0">${esc(title)}</h2><button class="top-icon" type="button" data-close-modal aria-label="Close dialog">${icon('x')}</button></div><form id="modal-form"><div class="modal-body">${html}</div><div class="modal-foot"><button class="btn" type="button" data-close-modal>Cancel</button><button class="btn btn-primary" type="submit">Save record</button></div></form></section>`;document.body.append(layer);layer.querySelectorAll('[data-close-modal]').forEach(b=>b.addEventListener('click',()=>layer.remove()));layer.addEventListener('click',e=>{if(e.target===layer)layer.remove();});layer.querySelector('form').addEventListener('submit',async e=>{e.preventDefault();const submit=e.submitter;submit.disabled=true;try{await onSubmit(e.currentTarget);layer.remove();}catch(err){toast(err.message||'Save failed.','error');submit.disabled=false;}});hydrateIcons(layer);layer.querySelector('input,select,textarea')?.focus();}
function showReadModal(title,html){document.querySelector('.modal-backdrop')?.remove();const layer=document.createElement('div');layer.className='modal-backdrop';layer.innerHTML=`<section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><h2 id="modal-title" style="font-size:15px;margin:0">${esc(title)}</h2><button class="top-icon" type="button" data-close-modal aria-label="Close dialog">${icon('x')}</button></div><div class="modal-body">${html}</div><div class="modal-foot"><button class="btn btn-primary" type="button" data-close-modal>Close</button></div></section>`;document.body.append(layer);layer.querySelectorAll('[data-close-modal]').forEach(b=>b.addEventListener('click',()=>layer.remove()));layer.addEventListener('click',e=>{if(e.target===layer)layer.remove();});hydrateIcons(layer);}

async function renderReports(root,ctx){
  root.innerHTML=`${pageHead('Reports','Download workspace summaries and transaction exports.',`<button class="btn btn-primary" data-action="export-report">${icon('download')}Download CSV</button>`)}<div class="toolbar"><select class="select" id="report-type"><option value="summary">Profit and loss summary</option><option value="expense-category">Category-wise expense report</option><option value="vendor">Vendor-wise expense report</option><option value="tax">Tax summary</option><option value="cashflow">Cash flow summary</option><option value="income">Income report</option><option value="monthly-expense">Monthly expense report</option></select><select class="select" id="report-currency">${['INR','USD','GBP','EUR','AED','SGD'].map(c=>`<option ${c===(ctx.workspace.default_currency||'INR')?'selected':''}>${c}</option>`).join('')}</select><input class="input" type="date" id="report-from"><input class="input" type="date" id="report-to"><button class="btn" id="run-report">Update report</button></div><div id="report-summary" class="stat-grid"></div><section class="card"><div class="card-head"><div><h2 id="report-heading" class="card-title">Profit and loss summary</h2><div class="card-kicker">Informational record-keeping report · not a certified accounting statement or tax filing</div></div></div><div id="report-table"></div></section>`;
  $('#run-report').addEventListener('click',()=>drawReport().catch(error=>toast(error.message,'error')));
  $('#report-type').addEventListener('change',()=>drawReport().catch(error=>toast(error.message,'error')));
  $('#report-currency').addEventListener('change',()=>drawReport().catch(error=>toast(error.message,'error')));
  $('#report-from').addEventListener('change',()=>drawReport().catch(error=>toast(error.message,'error')));
  $('#report-to').addEventListener('change',()=>drawReport().catch(error=>toast(error.message,'error')));
  await drawReport();
}
async function drawReport(){
  const currency=$('#report-currency').value;
  const start=$('#report-from').value;
  const end=$('#report-to').value;
  const type=$('#report-type').value;
  const [dailyRows,categoryRows,vendorRows]=await Promise.all([
    workspaceDailyTotals(start,end),
    workspaceExpenseCategoryTotals(start,end),
    workspaceVendorTotals(start,end)
  ]);
  const totalExp=totalForKind(dailyRows,'expense',currency);
  const totalInc=totalForKind(dailyRows,'inflow',currency);
  const cards=[['Income',totalInc],['Expenses',totalExp],['Net cash flow',totalInc-totalExp]];
  $('#report-summary').innerHTML=cards.map(([label,n])=>`<div class="card stat-card"><div class="stat-top">${label}</div><div class="stat-value">${money(n,currency)}</div><div class="stat-note">Selected dates · ${currency}</div></div>`).join('');
  let rows=[];
  let cols=[];
  if(type==='income'){
    const incomeRows=await allRows('financial_transactions',{direction:'inflow'},{dateColumn:'transaction_date',from:start,to:end});
    rows=incomeRows.filter(row=>row.currency===currency);
    cols=[{label:'Date',value:'transaction_date'},{label:'Description',value:'description'},{label:'Amount',value:'amount'},{label:'Currency',value:'currency'}];
  }else if(type==='monthly-expense'){
    const months=new Map();
    for(const row of dailyRows){if(row.kind!=='expense'||row.currency!==currency)continue;const month=String(row.transaction_date).slice(0,7);months.set(month,(months.get(month)||0)+Number(row.amount||0));}
    rows=[...months].sort(([left],[right])=>left.localeCompare(right)).map(([month,amount])=>({month,amount}));
    cols=[{label:'Month',value:'month'},{label:'Expenses',value:'amount'}];
  }else if(type==='cashflow'){
    const months=new Map();
    for(const row of dailyRows){if(!['inflow','expense'].includes(row.kind)||row.currency!==currency)continue;const month=String(row.transaction_date).slice(0,7);if(!months.has(month))months.set(month,{month,income:0,expenses:0});months.get(month)[row.kind==='inflow'?'income':'expenses']+=Number(row.amount||0);}
    rows=[...months.values()].sort((left,right)=>left.month.localeCompare(right.month));
    cols=[{label:'Month',value:'month'},{label:'Income',value:'income'},{label:'Expenses',value:'expenses'}];
  }else if(type==='expense-category'){
    rows=categoryRows.filter(row=>row.currency===currency).map(row=>({category:row.category_name||'Uncategorized',amount:Number(row.total_amount||0),count:Number(row.transaction_count||0)})).sort((a,b)=>b.amount-a.amount);
    cols=[{label:'Category',value:'category'},{label:'Expenses',value:'amount'},{label:'Transactions',value:'count'}];
  }else if(type==='vendor'){
    rows=vendorRows.filter(row=>row.currency===currency).map(row=>({vendor:row.vendor_name||'No vendor',amount:Number(row.total_amount||0),count:Number(row.transaction_count||0)})).sort((a,b)=>b.amount-a.amount);
    cols=[{label:'Vendor',value:'vendor'},{label:'Expenses',value:'amount'},{label:'Transactions',value:'count'}];
  }else if(type==='tax'){
    const expenseRows=await allRows('expenses',{}, {dateColumn:'transaction_date',from:start,to:end});
    rows=expenseRows.filter(row=>row.currency===currency&&Number(row.tax_amount)).map(row=>({date:row.transaction_date,description:row.description,tax:Number(row.tax_amount)}));
    cols=[{label:'Date',value:'date'},{label:'Expense',value:'description'},{label:'Tax recorded',value:'tax'}];
  }else{
    rows=[{type:'Income',amount:totalInc},{type:'Expenses',amount:totalExp},{type:'Net cash flow',amount:totalInc-totalExp}];
    cols=[{label:'Type',value:'type'},{label:`Amount (${currency})`,value:'amount'}];
  }
  const isMoney=label=>/amount|expense|income|tax recorded/i.test(label);
  $('#report-heading').textContent=$('#report-type').selectedOptions[0].textContent;
  $('#report-table').innerHTML=rows.length?`<div class="table-wrap"><table class="data-table"><thead><tr>${cols.map(column=>`<th>${esc(column.label)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${cols.map(column=>`<td>${isMoney(column.label)?money(row[column.value],currency):esc(row[column.value]??'—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:empty('No report data for this period','Add records or update the filters.');
  window.currentReport={rows,cols,type};
}
async function exportReport(){if(!window.currentReport){await drawReport();}const r=window.currentReport;csvDownload(`finora-${r.type}-${new Date().toISOString().slice(0,10)}.csv`,r.rows,r.cols);}
async function exportTable(table) {
  const rows = await allRows(table);
  const columns = table === 'expenses'
    ? [
        { label: 'Date', value: 'transaction_date' },
        { label: 'Description', value: 'description' },
        { label: 'Amount', value: 'amount' },
        { label: 'Currency', value: 'currency' },
        { label: 'Payment method', value: 'payment_method' },
        { label: 'Notes', value: 'notes' }
      ]
    : [
        { label: 'Invoice number', value: 'invoice_number' },
        { label: 'Invoice date', value: 'invoice_date' },
        { label: 'Due date', value: 'due_date' },
        { label: 'Currency', value: 'currency' },
        { label: 'Subtotal', value: 'subtotal' },
        { label: 'Tax', value: 'tax_amount' },
        { label: 'Total', value: 'total_amount' },
        { label: 'Balance due', value: 'balance_due' },
        { label: 'Status', value: row => derivePaymentStatus(row) }
      ];
  csvDownload(`finora-${table}-${new Date().toISOString().slice(0, 10)}.csv`, rows, columns);
}
async function exportAll(){await exportTable('expenses');}
async function renderAnalytics(root,ctx){
  const now=new Date();
  const from=new Date(now.getFullYear(),now.getMonth()-11,1).toISOString().slice(0,10);
  const dailyRows=await workspaceDailyTotals(from,now.toISOString().slice(0,10));
  root.innerHTML=`${pageHead('Analytics','Explore actual records by month and currency. Amounts are never combined across currencies.',`<a class="btn" href="reports.html">${icon('chart-pie')}Open reports</a>`)}<div class="toolbar"><select class="select" id="analytics-currency">${['INR','USD','GBP','EUR','AED','SGD'].map(c=>`<option ${c===(ctx.workspace.default_currency||'INR')?'selected':''}>${c}</option>`).join('')}</select></div><div class="dashboard-grid"><section class="card"><div class="card-head"><div><h2 class="card-title">Monthly income and expenses</h2><div class="card-kicker">Recorded transaction totals</div></div></div><div class="chart-wrap" style="height:360px"><canvas id="analytics-chart"></canvas></div></section><section class="card"><div class="card-head"><div><h2 class="card-title">Expense trends</h2><div class="card-kicker">Monthly recorded expenses</div></div></div><div class="chart-wrap" style="height:360px"><canvas id="trend-chart"></canvas></div></section></div><div class="notice">Analytics are derived from your saved records. No currency conversion is applied. AI-generated suggestions are not accounting advice.</div>`;
  const draw=()=>{
    const currency=$('#analytics-currency').value;
    renderCashflow(dailyRows,currency,'analytics-chart');
    const months=monthlySeries(dailyRows,'expense',currency,{monthCount:12,now});
    makeChart('trend-chart',{type:'line',data:{labels:months.map(month=>month.key.slice(5)),datasets:[{label:'Expenses',data:months.map(month=>month.amount),borderColor:'#348568',backgroundColor:'#34856820',fill:true,tension:.28,pointRadius:3}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{x:{grid:{display:false}},y:{grid:{color:'#edf1ef'}}}}});
  };
  $('#analytics-currency').addEventListener('change',draw);
  draw();
}

function renderSettings(root,ctx){const w=ctx.workspace;root.innerHTML=`${pageHead('Settings','Manage workspace defaults and regional formatting.') }<div class="settings-layout"><nav class="card settings-menu"><a class="active" href="#workspace-settings">Workspace</a><a href="#regional-settings">Regional preferences</a><a href="billing.html">Plan & usage</a></nav><section class="card settings-content"><h2 style="font-size:15px;margin:0 0 3px">Workspace preferences</h2><p class="muted" style="font-size:11px;margin:0 0 18px">These defaults apply to newly created records.</p><form id="settings-form"><div class="form-grid">${field('name','Workspace name',w.name||'','text','required')}${selectField('default_currency','Default currency',w.default_currency||'INR',['INR','USD','GBP','EUR','AED','SGD'].map(x=>({value:x,label:x})))}${field('country','Country',w.country||'','text','placeholder="India, United States…"')}${field('timezone','Timezone',w.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC')}${selectField('date_format','Date format',w.date_format||'medium',[{value:'medium',label:'Locale standard'},{value:'dd/MM/yyyy',label:'DD/MM/YYYY'},{value:'MM/dd/yyyy',label:'MM/DD/YYYY'},{value:'yyyy-MM-dd',label:'YYYY-MM-DD'}])}</div><div style="margin-top:19px"><button class="btn btn-primary" type="submit">Save settings</button></div></form><div class="notice" style="margin-top:23px">Currency conversion is not enabled. Original transaction currencies are preserved and reported separately.</div></section></div>`;$('#settings-form').addEventListener('submit',async e=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.currentTarget).entries());const {data,error}=await supabase.from('workspaces').update(f).eq('id',w.id).select().single();if(error){toast(error.message,'error');return;}ctx.workspace=data;toast('Workspace preferences saved.');});}
function renderProfile(root,ctx){const p=ctx.profile||{};root.innerHTML=`${pageHead('My profile','Update your personal profile details.') }<section class="card settings-content" style="max-width:760px"><form id="profile-form"><div class="form-grid">${field('full_name','Full name',p.full_name||'','text','required')}${field('email','Email address',ctx.user.email||'','email','disabled')}${field('phone','Phone',p.phone||'','tel')}${field('gstin','GSTIN',p.gstin||'')}</div><div style="margin-top:19px"><button class="btn btn-primary" type="submit">Save profile</button></div></form><div style="border-top:1px solid var(--line);margin-top:24px;padding-top:20px"><h2 style="font-size:13px;margin:0 0 5px">Password</h2><p class="muted" style="font-size:11px">Send a password reset link to your account email.</p><button class="btn" id="profile-reset">Send reset link</button></div></section>`;$('#profile-form').addEventListener('submit',async e=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.currentTarget).entries());const {error,data}=await supabase.from('profiles').update({full_name:f.full_name,phone:f.phone||null,gstin:f.gstin||null}).eq('id',ctx.user.id).select().single();if(error){toast(error.message,'error');return;}ctx.profile=data;hydrateProfile(ctx);toast('Profile updated.');});$('#profile-reset').addEventListener('click',async()=>{const {error}=await supabase.auth.resetPasswordForEmail(ctx.user.email,{redirectTo:appUrl('reset-password.html')});if(error)toast(authErrorMessage(error,'recovery'),'error');else toast('Password reset email sent.');});}
async function renderBilling(root,ctx){let sub=null,usage=[];try{const [s,u]=await Promise.all([supabase.from('subscriptions').select('*').eq('workspace_id',ctx.workspace.id).order('created_at',{ascending:false}).limit(1).maybeSingle(),supabase.from('usage_tracking').select('*').eq('workspace_id',ctx.workspace.id).gte('period_start',new Date(new Date().getFullYear(),new Date().getMonth(),1).toISOString().slice(0,10))]);sub=s.data;usage=u.data||[];}catch{}const current=planRows.find(p=>p.id===(sub?.plan_id||'free'))||planRows[0],used=usage.filter(x=>x.metric==='invoice_extractions').reduce((a,x)=>a+Number(x.quantity||0),0);root.innerHTML=`${pageHead('Billing','View plan, usage and subscription status.') }<section class="card" style="padding:20px;margin-bottom:16px"><div class="eyebrow">Current plan</div><div style="display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap;margin-top:6px"><div><h2 style="font-size:22px;margin:0">${esc(current.name)} <span class="badge ${sub?.status||'active'}">${esc(sub?.status||'development mode')}</span></h2><p class="muted" style="font-size:12px;margin:4px 0">${sub?`Renews ${formatDate(sub.current_period_end)}`:'No paid subscription is active.'}</p></div><div style="text-align:right"><strong>${used} / ${current.extractions}</strong><div class="muted" style="font-size:10px">invoice extractions this month</div></div></div><div class="progress-track" style="margin-top:14px"><span style="width:${Math.min(100,used/current.extractions*100)}%"></span></div><p class="muted" style="font-size:10px;margin-bottom:0">Development billing mode does not simulate payment or activate a subscription.</p></section><div class="price-grid">${planRows.map(p=>`<article class="card price-card ${p.id===current.id?'featured':''}"><div class="eyebrow">${esc(p.name)} plan</div><div class="price">${p.monthly?'₹'+p.monthly:'Free'}${p.monthly?'<span style="font-size:11px;font-weight:500;color:#75827d"> / month</span>':''}</div><div class="muted" style="font-size:10px">${p.extractions.toLocaleString()} extractions / month</div><ul>${p.features.map(x=>`<li>${esc(x)}</li>`).join('')}</ul><button class="btn ${p.id===current.id?'':'btn-primary'}" data-action="billing-plan" data-plan="${p.id}">${p.id===current.id?'Current plan':'Choose plan'}</button></article>`).join('')}</div><div class="notice" style="margin-top:18px">Payment integration requires eligible Razorpay or international-provider accounts, configured server-side secrets, signed webhooks, and provider plan identifiers. No card entry or fake success state is exposed here.</div>`;}

function handleAuthPage(){
  const form=$('#auth-form'),message=$('#auth-message'),mode=document.body.dataset.authMode;
  if(!form)return;
  const button=form.querySelector('button[type=submit]');
  const labels={signup:'Create account',login:'Log in',reset:'Save password',recovery:'Send reset link'};
  const showAuthMessage=(text,error=false)=>{message.textContent=text;message.classList.toggle('hidden',!text);message.style.background=error?'#fff6f6':'';message.style.borderColor=error?'#efd8d8':'';message.style.color=error?'#964848':'';message.setAttribute('role',error?'alert':'status');};
  const busy=(value)=>{button.disabled=value;button.setAttribute('aria-busy',String(value));button.textContent=value?'Please wait…':labels[mode]||'Continue';};
  if(!configured){showAuthMessage('Finora authentication is not configured. Please contact support.',true);busy(true);return;}
  if(mode==='login'||mode==='signup'){
    supabase.auth.getSession().then(({data,error})=>{if(!error&&data.session)location.replace(dashboardUrl(new URLSearchParams(location.search).get('next')));}).catch(()=>{});
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(form).entries());
    const validated=mode==='signup'?validateSignup(data):mode==='reset'?validatePasswordReset(data):{valid:form.reportValidity()};
    if(!validated.valid){showAuthMessage(validated.message||'Check the highlighted fields and try again.',true);form.elements.namedItem(validated.field)?.focus();return;}
    if(mode==='signup')Object.assign(data,{full_name:validated.values.fullName,email:validated.values.email,password:validated.values.password});
    if(mode==='reset')data.password=validated.values.password;
    showAuthMessage('');busy(true);
    try{
      let result;
      if(mode==='signup'){
        result=await supabase.auth.signUp({email:data.email,password:data.password,options:{data:{full_name:data.full_name},emailRedirectTo:dashboardUrl()}});
        if(result.error)throw result.error;
        if(isDuplicateSignupResponse(result.data)){showAuthMessage('If an account exists for this email, log in or reset your password. Otherwise, check your inbox for a confirmation link.');return;}
        if(result.data.session){await requireWorkspace();location.replace(dashboardUrl());return;}
        showAuthMessage('Account created. Check your email and confirm your address before logging in.');
      }else if(mode==='login'){
        result=await supabase.auth.signInWithPassword({email:String(data.email||'').trim(),password:data.password});
        if(result.error)throw result.error;
        await requireWorkspace();location.replace(dashboardUrl(new URLSearchParams(location.search).get('next')));return;
      }else if(mode==='recovery'){
        result=await supabase.auth.resetPasswordForEmail(String(data.email||'').trim(),{redirectTo:appUrl('reset-password.html')});
        if(result.error)throw result.error;
        showAuthMessage('If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.');
      }else if(mode==='reset'){
        result=await supabase.auth.updateUser({password:data.password});
        if(result.error)throw result.error;
        showAuthMessage('Password updated. Opening your workspace…');
        await requireWorkspace();location.replace(dashboardUrl());return;
      }
    }catch(err){showAuthMessage(authErrorMessage(err,mode),true);}
    finally{busy(false);}
  });
}
function handleContactPage(){
  const form=$('#contact-form');
  const supportEmail=String(config.supportEmail||'').trim();
  if(!form)return;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)){
    form.hidden=true;
    form.insertAdjacentHTML('beforebegin','<div class="notice" role="status">The support contact is not configured yet. Please check back later.</div>');
    return;
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const fields=new FormData(form);
    const subject=encodeURIComponent(String(fields.get('subject')||''));
    const body=encodeURIComponent('Name: '+fields.get('name')+'\nEmail: '+fields.get('email')+'\n\n'+fields.get('message'));
    location.href='mailto:'+supportEmail+'?subject='+subject+'&body='+body;
  });
}
function renderLandingPrices(){const root=$('#home-pricing');if(root)root.innerHTML=planRows.map((p,i)=>`<article class="card price-card ${i===2?'featured':''}"><div class="eyebrow">${p.name}</div><div class="price">${p.monthly?'₹'+p.monthly:'Free'}${p.monthly?'<span style="font-size:10px;font-weight:500;color:#71817b"> / month</span>':''}</div><div class="muted" style="font-size:10px">${p.extractions} invoice extractions / month</div><ul>${p.features.slice(1,4).map(x=>`<li>${esc(x)}</li>`).join('')}</ul><a class="btn ${i===2?'btn-primary':''}" href="signup.html">Get started</a></article>`).join('');}
function renderPricingPage(){let yearly=false;const draw=()=>{const root=$('#pricing-grid');if(root)root.innerHTML=planRows.map((p,i)=>{const price=yearly?Math.round(p.monthly*10):p.monthly;return `<article class="card price-card ${i===2?'featured':''}"><div class="eyebrow">${esc(p.name)} plan</div><div class="price">${price?'₹'+price:'Free'}${price?`<span style="font-size:11px;font-weight:500;color:#71817b"> / ${yearly?'year':'month'}</span>`:''}</div><div class="muted" style="font-size:10px">${p.extractions.toLocaleString()} invoice extractions / month</div><ul>${p.features.map(x=>`<li>${esc(x)}</li>`).join('')}</ul><a class="btn ${i===2?'btn-primary':''}" href="signup.html">Start with ${esc(p.name)}</a></article>`;}).join('');};draw();$$('[data-cycle]').forEach(b=>b.addEventListener('click',()=>{yearly=b.dataset.cycle==='yearly';$$('[data-cycle]').forEach(x=>x.classList.toggle('active',x===b));draw();}));}
async function askAssistant(question){const answer=$('#assistant-answer');if(!question){question=$('#assistant-question')?.value||'';}if(!question.trim())return;if(!configured){if(answer)answer.textContent='Configure Supabase and deploy the ai-assistant Edge Function to ask questions.';return;}if(answer)answer.textContent='Checking authorized workspace records…';try{const result=await assistantQuestion(question);if(answer)answer.textContent=result.answer||'No response was returned.';}catch(e){if(answer)answer.textContent=e.message;}}
function debounce(fn,ms){let timer;return(...args)=>{clearTimeout(timer);timer=setTimeout(()=>fn(...args),ms);};}

document.addEventListener('DOMContentLoaded',()=>{if(document.body.dataset.authMode==='reset'){const form=$('#auth-form');if(form){const wrap=form.querySelector('div.form-field label');if(wrap)wrap.textContent='New password';} }start().catch(e=>{const root=$('#app-content');if(root)root.innerHTML=`<div class="card">${empty('Unable to load workspace',e.message||'Try again shortly.')}</div>`;});});

