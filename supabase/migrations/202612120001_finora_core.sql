-- Finora AI core schema. All user financial records are scoped to workspaces.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '', email text,
  avatar_url text, phone text, gstin text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(), name text not null check (length(trim(name)) between 1 and 120),
  owner_id uuid not null references auth.users(id) on delete restrict,
  default_currency text not null default 'INR' check(default_currency in ('INR','USD','GBP','EUR','AED','SGD')),
  country text, timezone text not null default 'UTC', date_format text not null default 'medium',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check(role in ('owner','admin','member')),
  joined_at timestamptz not null default now(), primary key(workspace_id,user_id)
);

create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp
as $$ select exists(select 1 from public.workspace_members m where m.workspace_id=p_workspace_id and m.user_id=auth.uid()) $$;
create or replace function public.is_workspace_admin(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp
as $$ select exists(select 1 from public.workspace_members m where m.workspace_id=p_workspace_id and m.user_id=auth.uid() and m.role in ('owner','admin')) $$;
revoke all on function public.is_workspace_member(uuid) from public;
revoke all on function public.is_workspace_admin(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to authenticated,service_role;
grant execute on function public.is_workspace_admin(uuid) to authenticated,service_role;

create table if not exists public.vendors (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check(length(trim(name)) between 1 and 200), email text, phone text, address text, tax_id text, country text, website text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,workspace_id)
);
create index if not exists vendors_workspace_name_idx on public.vendors(workspace_id,lower(name));

create table if not exists public.expense_categories (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check(length(trim(name)) between 1 and 60), is_default boolean not null default false,
  created_at timestamptz not null default now(), unique(workspace_id,name), unique(id,workspace_id)
);

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  vendor_id uuid, vendor_name text,
  invoice_number text, invoice_date date, due_date date, currency text default 'INR' check(currency in ('INR','USD','GBP','EUR','AED','SGD')),
  subtotal numeric(14,2) check(subtotal is null or subtotal>=0), discount numeric(14,2) not null default 0 check(discount>=0),
  tax_amount numeric(14,2) check(tax_amount is null or tax_amount>=0), total_amount numeric(14,2) check(total_amount is null or total_amount>=0),
  amount_paid numeric(14,2) not null default 0 check(amount_paid>=0), balance_due numeric(14,2) check(balance_due is null or balance_due>=0),
  payment_status text not null default 'unpaid' check(payment_status in ('unpaid','partially_paid','paid','overdue')),
  processing_status text not null default 'processing' check(processing_status in ('processing','pending_review','verified','failed')),
  original_file_path text, file_sha256 text, file_size bigint check(file_size is null or file_size between 1 and 15728640),
  extraction_data jsonb not null default '{}'::jsonb, verified_at timestamptz,
  created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(id,workspace_id), foreign key(vendor_id,workspace_id) references public.vendors(id,workspace_id) on delete set null (vendor_id)
);
create unique index if not exists invoices_file_hash_uq on public.invoices(workspace_id,file_sha256) where file_sha256 is not null;
create unique index if not exists invoices_number_vendor_uq on public.invoices(workspace_id,vendor_id,invoice_number) where invoice_number is not null;
create index if not exists invoices_workspace_date_idx on public.invoices(workspace_id,invoice_date desc);
create index if not exists invoices_workspace_status_idx on public.invoices(workspace_id,processing_status,payment_status);

create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  invoice_id uuid not null, description text not null default '', quantity numeric(14,4) check(quantity is null or quantity>=0),
  unit_price numeric(14,2) check(unit_price is null or unit_price>=0), tax_rate numeric(7,4) check(tax_rate is null or tax_rate>=0),
  amount numeric(14,2) check(amount is null or amount>=0), created_at timestamptz not null default now(),
  foreign key(invoice_id,workspace_id) references public.invoices(id,workspace_id) on delete cascade
);
create index if not exists invoice_items_workspace_invoice_idx on public.invoice_items(workspace_id,invoice_id);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  vendor_id uuid, category_id uuid, description text not null check(length(trim(description)) between 1 and 500),
  amount numeric(14,2) not null check(amount>0), tax_amount numeric(14,2) check(tax_amount is null or tax_amount>=0),
  currency text not null default 'INR' check(currency in ('INR','USD','GBP','EUR','AED','SGD')),
  transaction_date date not null, payment_method text, receipt_file_path text, notes text,
  is_recurring boolean not null default false, recurrence_interval text check(recurrence_interval is null or recurrence_interval in ('weekly','monthly','quarterly','yearly')),
  source_invoice_id uuid,
  created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(id,workspace_id), foreign key(vendor_id,workspace_id) references public.vendors(id,workspace_id) on delete set null (vendor_id),
  foreign key(category_id,workspace_id) references public.expense_categories(id,workspace_id) on delete set null (category_id),
  foreign key(source_invoice_id,workspace_id) references public.invoices(id,workspace_id) on delete set null (source_invoice_id)
);
create index if not exists expenses_workspace_date_idx on public.expenses(workspace_id,transaction_date desc);
create index if not exists expenses_workspace_category_idx on public.expenses(workspace_id,category_id);
create unique index if not exists expenses_source_invoice_uq on public.expenses(workspace_id,source_invoice_id) where source_invoice_id is not null;

create table if not exists public.financial_transactions (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  direction text not null check(direction in ('inflow','outflow')), description text not null check(length(trim(description)) between 1 and 500),
  amount numeric(14,2) not null check(amount>0), currency text not null check(currency in ('INR','USD','GBP','EUR','AED','SGD')),
  transaction_date date not null, source text not null default 'manual' check(source in ('manual','invoice','import')),
  related_invoice_id uuid, notes text, created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,workspace_id),
  foreign key(related_invoice_id,workspace_id) references public.invoices(id,workspace_id) on delete set null (related_invoice_id)
);
create index if not exists financial_transactions_workspace_date_idx on public.financial_transactions(workspace_id,transaction_date desc);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  plan_id text not null default 'free' check(plan_id in ('free','starter','pro','business')),
  provider text not null default 'development' check(provider in ('development','razorpay','stripe')),
  provider_subscription_id text, status text not null default 'active' check(status in ('trialing','active','past_due','cancelled','incomplete','paused','expired')),
  billing_cycle text check(billing_cycle is null or billing_cycle in ('monthly','yearly')),
  current_period_start timestamptz, current_period_end timestamptz, cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(id,workspace_id)
);
create unique index if not exists subscriptions_provider_id_uq on public.subscriptions(provider,provider_subscription_id) where provider_subscription_id is not null;
create index if not exists subscriptions_workspace_status_idx on public.subscriptions(workspace_id,status,created_at desc);

create table if not exists public.usage_tracking (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  metric text not null check(metric in ('invoice_extractions','assistant_questions')), period_start date not null,
  quantity integer not null default 0 check(quantity>=0), updated_at timestamptz not null default now(), unique(workspace_id,metric,period_start)
);
create table if not exists public.payment_history (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check(provider in ('razorpay','stripe')), provider_event_id text not null, provider_payment_id text,
  status text not null, amount numeric(14,2), currency text, paid_at timestamptz, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), unique(provider,provider_event_id)
);
create index if not exists payment_history_workspace_date_idx on public.payment_history(workspace_id,created_at desc);

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null, action text not null, entity_type text not null, entity_id uuid,
  details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index if not exists activity_logs_workspace_date_idx on public.activity_logs(workspace_id,created_at desc);
create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade, title text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(id,workspace_id)
);
create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
  conversation_id uuid not null, role text not null check(role in ('user','assistant')), content text not null,
  source_summary jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
  foreign key(conversation_id,workspace_id) references public.ai_conversations(id,workspace_id) on delete cascade
);

create or replace function public.set_updated_at() returns trigger language plpgsql set search_path=public,pg_temp as $$ begin new.updated_at=now(); return new; end $$;
do $$ declare t text; begin
  foreach t in array array['profiles','workspaces','vendors','invoices','expenses','financial_transactions','subscriptions','usage_tracking','ai_conversations'] loop
    execute format('drop trigger if exists set_updated_at on public.%I',t);
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()',t);
  end loop;
end $$;

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare wid uuid; full_name text:=coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'),''),'');
begin
  insert into public.profiles(id,full_name,email) values(new.id,full_name,new.email)
    on conflict(id) do update set full_name=excluded.full_name,email=excluded.email;
  insert into public.workspaces(name,owner_id)
    values(coalesce(nullif(full_name,''),'My') || '''s workspace',new.id) returning id into wid;
  insert into public.workspace_members(workspace_id,user_id,role) values(wid,new.id,'owner');
  insert into public.expense_categories(workspace_id,name,is_default) values
    (wid,'Office Supplies',true),(wid,'Travel',true),(wid,'Transportation',true),(wid,'Food',true),(wid,'Software',true),(wid,'Marketing',true),
    (wid,'Salaries',true),(wid,'Rent',true),(wid,'Utilities',true),(wid,'Equipment',true),(wid,'Taxes',true),(wid,'Other',true);
  insert into public.subscriptions(workspace_id,plan_id,provider,status) values(wid,'free','development','active');
  return new;
end $$;
drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile after insert on auth.users for each row execute function public.handle_new_user();
revoke all on function public.handle_new_user() from public,anon,authenticated;

create or replace function public.ensure_personal_workspace() returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); wid uuid;
begin
  if uid is null then raise exception 'Authentication required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 731942));
  insert into public.profiles(id,email) select id,email from auth.users where id=uid on conflict(id) do nothing;
  select workspace_id into wid from public.workspace_members where user_id=uid order by joined_at limit 1;
  if wid is not null then return wid; end if;
  insert into public.workspaces(name,owner_id) select coalesce(nullif(trim(raw_user_meta_data->>'full_name'),''),'My') || '''s workspace',uid from auth.users where id=uid returning id into wid;
  insert into public.workspace_members(workspace_id,user_id,role) values(wid,uid,'owner');
  insert into public.expense_categories(workspace_id,name,is_default) values
    (wid,'Office Supplies',true),(wid,'Travel',true),(wid,'Transportation',true),(wid,'Food',true),(wid,'Software',true),(wid,'Marketing',true),
    (wid,'Salaries',true),(wid,'Rent',true),(wid,'Utilities',true),(wid,'Equipment',true),(wid,'Taxes',true),(wid,'Other',true);
  insert into public.subscriptions(workspace_id,plan_id,provider,status) values(wid,'free','development','active');
  return wid;
end $$;
revoke all on function public.ensure_personal_workspace() from public;
grant execute on function public.ensure_personal_workspace() to authenticated;

create or replace function public.consume_usage(p_workspace_id uuid,p_metric text,p_limit integer)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare p date:=date_trunc('month',now())::date; inserted integer; changed integer;
begin
  if p_limit<1 then return false; end if;
  insert into public.usage_tracking(workspace_id,metric,period_start,quantity) values(p_workspace_id,p_metric,p,1)
    on conflict(workspace_id,metric,period_start) do nothing;
  get diagnostics inserted=row_count;
  if inserted=1 then return true; end if;
  update public.usage_tracking set quantity=quantity+1 where workspace_id=p_workspace_id and metric=p_metric and period_start=p and quantity<p_limit;
  get diagnostics changed=row_count; return changed=1;
end $$;
revoke all on function public.consume_usage(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.consume_usage(uuid,text,integer) to service_role;

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.vendors enable row level security;
alter table public.expense_categories enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;
alter table public.expenses enable row level security;
alter table public.financial_transactions enable row level security;
alter table public.subscriptions enable row level security;
alter table public.usage_tracking enable row level security;
alter table public.payment_history enable row level security;
alter table public.activity_logs enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;

drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles for select to authenticated using(id=auth.uid());
drop policy if exists profiles_insert_self on public.profiles;
create policy profiles_insert_self on public.profiles for insert to authenticated with check(id=auth.uid());
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update to authenticated using(id=auth.uid()) with check(id=auth.uid());

drop policy if exists workspaces_select_member on public.workspaces;
create policy workspaces_select_member on public.workspaces for select to authenticated using(public.is_workspace_member(id));
drop policy if exists workspaces_insert_owner on public.workspaces;
create policy workspaces_insert_owner on public.workspaces for insert to authenticated with check(owner_id=auth.uid());
drop policy if exists workspaces_update_admin on public.workspaces;
create policy workspaces_update_admin on public.workspaces for update to authenticated using(public.is_workspace_admin(id)) with check(public.is_workspace_admin(id));
drop policy if exists workspaces_delete_owner on public.workspaces;
create policy workspaces_delete_owner on public.workspaces for delete to authenticated using(owner_id=auth.uid());

drop policy if exists members_select_member on public.workspace_members;
create policy members_select_member on public.workspace_members for select to authenticated using(public.is_workspace_member(workspace_id));
drop policy if exists members_insert_admin on public.workspace_members;
create policy members_insert_admin on public.workspace_members for insert to authenticated with check(public.is_workspace_admin(workspace_id));
drop policy if exists members_update_admin on public.workspace_members;
create policy members_update_admin on public.workspace_members for update to authenticated using(public.is_workspace_admin(workspace_id)) with check(public.is_workspace_admin(workspace_id));
drop policy if exists members_delete_admin on public.workspace_members;
create policy members_delete_admin on public.workspace_members for delete to authenticated using(public.is_workspace_admin(workspace_id));

do $$ declare t text; begin
 foreach t in array array['vendors','expense_categories','invoices','expenses','financial_transactions'] loop
  execute format('drop policy if exists workspace_member_all on public.%I',t);
  execute format('create policy workspace_member_all on public.%I for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id))',t);
 end loop;
end $$;
drop policy if exists invoice_items_member_all on public.invoice_items;
create policy invoice_items_member_all on public.invoice_items for all to authenticated using(public.is_workspace_member(workspace_id) and exists(select 1 from public.invoices i where i.id=invoice_id and i.workspace_id=invoice_items.workspace_id)) with check(public.is_workspace_member(workspace_id) and exists(select 1 from public.invoices i where i.id=invoice_id and i.workspace_id=invoice_items.workspace_id));

drop policy if exists subscriptions_member_select on public.subscriptions;
create policy subscriptions_member_select on public.subscriptions for select to authenticated using(public.is_workspace_member(workspace_id));
drop policy if exists usage_member_select on public.usage_tracking;
create policy usage_member_select on public.usage_tracking for select to authenticated using(public.is_workspace_member(workspace_id));
drop policy if exists payment_member_select on public.payment_history;
create policy payment_member_select on public.payment_history for select to authenticated using(public.is_workspace_member(workspace_id));
drop policy if exists activity_member_select on public.activity_logs;
create policy activity_member_select on public.activity_logs for select to authenticated using(public.is_workspace_member(workspace_id));
drop policy if exists activity_member_insert on public.activity_logs;
create policy activity_member_insert on public.activity_logs for insert to authenticated with check(public.is_workspace_member(workspace_id) and actor_id=auth.uid());
drop policy if exists conversations_member_all on public.ai_conversations;
create policy conversations_member_all on public.ai_conversations for all to authenticated using(public.is_workspace_member(workspace_id) and user_id=auth.uid()) with check(public.is_workspace_member(workspace_id) and user_id=auth.uid());
drop policy if exists messages_member_all on public.ai_messages;
create policy messages_member_all on public.ai_messages for all to authenticated using(public.is_workspace_member(workspace_id) and exists(select 1 from public.ai_conversations c where c.id=conversation_id and c.workspace_id=ai_messages.workspace_id and c.user_id=auth.uid())) with check(public.is_workspace_member(workspace_id) and exists(select 1 from public.ai_conversations c where c.id=conversation_id and c.workspace_id=ai_messages.workspace_id and c.user_id=auth.uid()));

-- Payment, plan and usage writes are service-role only; authenticated clients have no mutation policies.
revoke insert,update,delete on public.subscriptions,public.payment_history,public.usage_tracking from authenticated,anon;
grant select on public.subscriptions,public.payment_history,public.usage_tracking to authenticated;
grant select,insert,update,delete on public.profiles,public.workspaces,public.workspace_members,public.vendors,public.expense_categories,public.invoices,public.invoice_items,public.expenses,public.financial_transactions,public.activity_logs,public.ai_conversations,public.ai_messages to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('financial-documents','financial-documents',false,15728640,array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=15728640,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists finance_files_read_member on storage.objects;
create policy finance_files_read_member on storage.objects for select to authenticated using(bucket_id='financial-documents' and exists(select 1 from public.workspaces w where w.id::text=split_part(name,'/',1) and public.is_workspace_member(w.id)));
drop policy if exists finance_files_insert_member on storage.objects;
create policy finance_files_insert_member on storage.objects for insert to authenticated with check(bucket_id='financial-documents' and exists(select 1 from public.workspaces w where w.id::text=split_part(name,'/',1) and public.is_workspace_member(w.id)) and split_part(name,'/',2)=auth.uid()::text);
drop policy if exists finance_files_update_member on storage.objects;
create policy finance_files_update_member on storage.objects for update to authenticated using(bucket_id='financial-documents' and exists(select 1 from public.workspaces w where w.id::text=split_part(name,'/',1) and public.is_workspace_member(w.id))) with check(bucket_id='financial-documents' and exists(select 1 from public.workspaces w where w.id::text=split_part(name,'/',1) and public.is_workspace_member(w.id)));
drop policy if exists finance_files_delete_member on storage.objects;
create policy finance_files_delete_member on storage.objects for delete to authenticated using(bucket_id='financial-documents' and exists(select 1 from public.workspaces w where w.id::text=split_part(name,'/',1) and public.is_workspace_member(w.id)));
