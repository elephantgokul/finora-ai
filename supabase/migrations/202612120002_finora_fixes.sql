-- Finora fixes layered on top of 202612120001_finora_core.
-- Aggregate functions are invoker-rights so the existing RLS policies remain authoritative.

create or replace function public.workspace_daily_totals(
  p_workspace_id uuid,
  p_from date default null,
  p_to date default null
)
returns table(transaction_date date, currency text, kind text, amount numeric)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select source.transaction_date, source.currency, source.kind, sum(source.amount)::numeric as amount
  from (
    select e.transaction_date, e.currency, 'expense'::text as kind, e.amount
    from public.expenses e
    where e.workspace_id = p_workspace_id
      and (p_from is null or e.transaction_date >= p_from)
      and (p_to is null or e.transaction_date <= p_to)
    union all
    select t.transaction_date, t.currency, t.direction::text as kind, t.amount
    from public.financial_transactions t
    where t.workspace_id = p_workspace_id
      and (p_from is null or t.transaction_date >= p_from)
      and (p_to is null or t.transaction_date <= p_to)
  ) source
  group by source.transaction_date, source.currency, source.kind
  order by source.transaction_date, source.currency, source.kind;
$$;

create or replace function public.workspace_expense_category_totals(
  p_workspace_id uuid,
  p_from date default null,
  p_to date default null
)
returns table(category_id uuid, category_name text, currency text, total_amount numeric, transaction_count bigint, tax_amount numeric)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select e.category_id, c.name as category_name, e.currency,
    sum(e.amount)::numeric as total_amount,
    count(*)::bigint as transaction_count,
    sum(coalesce(e.tax_amount, 0))::numeric as tax_amount
  from public.expenses e
  left join public.expense_categories c
    on c.id = e.category_id and c.workspace_id = e.workspace_id
  where e.workspace_id = p_workspace_id
    and (p_from is null or e.transaction_date >= p_from)
    and (p_to is null or e.transaction_date <= p_to)
  group by e.category_id, c.name, e.currency
  order by total_amount desc, category_name nulls last;
$$;

create or replace function public.workspace_vendor_totals(
  p_workspace_id uuid,
  p_from date default null,
  p_to date default null
)
returns table(vendor_id uuid, vendor_name text, currency text, total_amount numeric, transaction_count bigint)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select e.vendor_id, v.name as vendor_name, e.currency,
    sum(e.amount)::numeric as total_amount,
    count(*)::bigint as transaction_count
  from public.expenses e
  left join public.vendors v
    on v.id = e.vendor_id and v.workspace_id = e.workspace_id
  where e.workspace_id = p_workspace_id
    and (p_from is null or e.transaction_date >= p_from)
    and (p_to is null or e.transaction_date <= p_to)
  group by e.vendor_id, v.name, e.currency
  order by total_amount desc, vendor_name nulls last;
$$;

create or replace function public.workspace_pending_balances(p_workspace_id uuid)
returns table(currency text, amount numeric)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select i.currency,
    sum(greatest(coalesce(i.balance_due, i.total_amount - i.amount_paid, 0), 0))::numeric as amount
  from public.invoices i
  where i.workspace_id = p_workspace_id
    and i.processing_status = 'verified'
    and i.payment_status <> 'paid'
    and coalesce(i.balance_due, i.total_amount - i.amount_paid, 0) > 0
  group by i.currency
  order by i.currency;
$$;

revoke all on function public.workspace_daily_totals(uuid, date, date) from public, anon;
revoke all on function public.workspace_expense_category_totals(uuid, date, date) from public, anon;
revoke all on function public.workspace_vendor_totals(uuid, date, date) from public, anon;
revoke all on function public.workspace_pending_balances(uuid) from public, anon;
grant execute on function public.workspace_daily_totals(uuid, date, date) to authenticated;
grant execute on function public.workspace_expense_category_totals(uuid, date, date) to authenticated;
grant execute on function public.workspace_vendor_totals(uuid, date, date) to authenticated;
grant execute on function public.workspace_pending_balances(uuid) to authenticated;

create or replace function public.claim_invoice_extraction(
  p_invoice_id uuid,
  p_workspace_id uuid,
  p_stale_before timestamptz,
  p_allow_verified boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  changed integer;
begin
  update public.invoices
  set processing_status = 'processing'
  where id = p_invoice_id
    and workspace_id = p_workspace_id
    and (
      processing_status in ('failed', 'pending_review')
      or (processing_status = 'processing' and updated_at < p_stale_before)
      or (p_allow_verified and processing_status = 'verified')
    );
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

revoke all on function public.claim_invoice_extraction(uuid, uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.claim_invoice_extraction(uuid, uuid, timestamptz, boolean) to service_role;

create or replace function public.refund_usage(p_workspace_id uuid, p_metric text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  changed integer;
  current_period date := date_trunc('month', now())::date;
begin
  update public.usage_tracking
  set quantity = greatest(quantity - 1, 0)
  where workspace_id = p_workspace_id
    and metric = p_metric
    and period_start = current_period
    and quantity > 0;
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

revoke all on function public.refund_usage(uuid, text) from public, anon, authenticated;
grant execute on function public.refund_usage(uuid, text) to service_role;

-- The preflight checked normalized duplicate groups before this migration.
-- Existing records are never deleted or rewritten. If a legacy conflict exists,
-- keep the migration successful, report it, and block new conflicting writes.
drop index if exists public.invoices_number_vendor_uq;

create or replace function public.prevent_invoice_number_conflicts()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.invoice_number is not null and exists (
    select 1
    from public.invoices i
    where i.workspace_id = new.workspace_id
      and i.id <> new.id
      and coalesce(i.vendor_id, '00000000-0000-0000-0000-000000000000'::uuid)
        = coalesce(new.vendor_id, '00000000-0000-0000-0000-000000000000'::uuid)
      and lower(trim(i.invoice_number)) = lower(trim(new.invoice_number))
  ) then
    raise exception 'An invoice with this number already exists for this vendor.'
      using errcode = '23505', constraint = 'invoices_number_vendor_normalized_uq';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_invoice_number_conflicts() from public, anon, authenticated;

drop trigger if exists prevent_invoice_number_conflicts on public.invoices;
create trigger prevent_invoice_number_conflicts
before insert or update of workspace_id, vendor_id, invoice_number on public.invoices
for each row execute function public.prevent_invoice_number_conflicts();

do $$
declare
  duplicate_groups bigint;
begin
  select count(*) into duplicate_groups
  from (
    select workspace_id,
      coalesce(vendor_id, '00000000-0000-0000-0000-000000000000'::uuid) as normalized_vendor,
      lower(trim(invoice_number)) as normalized_number
    from public.invoices
    where invoice_number is not null
    group by workspace_id, normalized_vendor, normalized_number
    having count(*) > 1
  ) duplicates;

  if duplicate_groups = 0 then
    execute 'create unique index if not exists invoices_number_vendor_normalized_uq
      on public.invoices (
        workspace_id,
        coalesce(vendor_id, ''00000000-0000-0000-0000-000000000000''::uuid),
        lower(trim(invoice_number))
      ) where invoice_number is not null';
  else
    raise notice 'Skipped normalized invoice unique index: % duplicate groups remain. No records were changed; resolve the conflicts before creating invoices_number_vendor_normalized_uq.', duplicate_groups;
  end if;
end;
$$;

-- Profile email mirrors auth.users; clients may edit profile fields but never the address.
revoke insert, update, delete on public.profiles from authenticated, anon;
grant select on public.profiles to authenticated;
grant update (full_name, avatar_url, phone, gstin) on public.profiles to authenticated;

drop policy if exists profiles_insert_self on public.profiles;
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
for update to authenticated
using (id = auth.uid())
with check (id = auth.uid());

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.activity_logs'::regclass
      and conname = 'activity_logs_action_allowed_check'
  ) then
    alter table public.activity_logs
      add constraint activity_logs_action_allowed_check
      check (action in (
        'invoice_uploaded', 'invoice_extraction_completed', 'invoice_created_manually',
        'invoice_updated', 'invoice_verified', 'invoice_deleted',
        'expense_created', 'expense_updated', 'expense_deleted',
        'income_recorded', 'income_record_deleted',
        'vendor_created', 'vendor_updated', 'vendor_deleted',
        'category_created', 'category_updated', 'category_deleted'
      )) not valid;
  end if;
end;
$$;

drop policy if exists activity_member_insert on public.activity_logs;
create policy activity_member_insert on public.activity_logs
for insert to authenticated
with check (
  public.is_workspace_member(workspace_id)
  and actor_id = auth.uid()
  and action in (
    'invoice_uploaded', 'invoice_extraction_completed', 'invoice_created_manually',
    'invoice_updated', 'invoice_verified', 'invoice_deleted',
    'expense_created', 'expense_updated', 'expense_deleted',
    'income_recorded', 'income_record_deleted',
    'vendor_created', 'vendor_updated', 'vendor_deleted',
    'category_created', 'category_updated', 'category_deleted'
  )
);

create or replace function public.seed_workspace_defaults(p_workspace_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.expense_categories(workspace_id, name, is_default)
  values
    (p_workspace_id, 'Office Supplies', true),
    (p_workspace_id, 'Travel', true),
    (p_workspace_id, 'Transportation', true),
    (p_workspace_id, 'Food', true),
    (p_workspace_id, 'Software', true),
    (p_workspace_id, 'Marketing', true),
    (p_workspace_id, 'Salaries', true),
    (p_workspace_id, 'Rent', true),
    (p_workspace_id, 'Utilities', true),
    (p_workspace_id, 'Equipment', true),
    (p_workspace_id, 'Taxes', true),
    (p_workspace_id, 'Other', true)
  on conflict (workspace_id, name) do nothing;
end;
$$;

revoke all on function public.seed_workspace_defaults(uuid) from public, anon, authenticated, service_role;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  workspace_id uuid;
  full_name text := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), '');
  workspace_name text := left(coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), 'My'), 100) || '''s workspace';
begin
  insert into public.profiles(id, full_name, email)
  values (new.id, full_name, new.email)
  on conflict (id) do update
    set full_name = excluded.full_name,
        email = excluded.email;

  insert into public.workspaces(name, owner_id)
  values (workspace_name, new.id)
  returning id into workspace_id;

  insert into public.workspace_members(workspace_id, user_id, role)
  values (workspace_id, new.id, 'owner');

  perform public.seed_workspace_defaults(workspace_id);

  insert into public.subscriptions(workspace_id, plan_id, provider, status)
  values (workspace_id, 'free', 'development', 'active');
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

create or replace function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles(id, email)
  values (new.id, new.email)
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

revoke all on function public.sync_profile_email() from public, anon, authenticated;
drop trigger if exists on_auth_user_email_updated on auth.users;
create trigger on_auth_user_email_updated
after update of email on auth.users
for each row when (old.email is distinct from new.email)
execute function public.sync_profile_email();

create or replace function public.ensure_personal_workspace()
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  user_id uuid := auth.uid();
  workspace_id uuid;
  full_name text;
begin
  if user_id is null then
    raise exception 'Authentication required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(user_id::text, 731942));

  insert into public.profiles(id, email)
  select id, email from auth.users where id = user_id
  on conflict (id) do nothing;

  select membership.workspace_id into workspace_id
  from public.workspace_members membership
  where membership.user_id = user_id
  order by membership.joined_at
  limit 1;
  if workspace_id is not null then
    return workspace_id;
  end if;

  select raw_user_meta_data->>'full_name' into full_name
  from auth.users where id = user_id;

  insert into public.workspaces(name, owner_id)
  values (left(coalesce(nullif(trim(full_name), ''), 'My'), 100) || '''s workspace', user_id)
  returning id into workspace_id;

  insert into public.workspace_members(workspace_id, user_id, role)
  values (workspace_id, user_id, 'owner');

  perform public.seed_workspace_defaults(workspace_id);

  insert into public.subscriptions(workspace_id, plan_id, provider, status)
  values (workspace_id, 'free', 'development', 'active');
  return workspace_id;
end;
$$;

revoke all on function public.ensure_personal_workspace() from public;
grant execute on function public.ensure_personal_workspace() to authenticated;

-- Deleting an account cascades through owned workspaces and their relational data.
-- The delete-account Edge Function removes private Storage objects before deleting auth.users.
do $$
declare
  delete_action "char";
begin
  select confdeltype into delete_action
  from pg_constraint
  where conrelid = 'public.workspaces'::regclass
    and conname = 'workspaces_owner_id_fkey';

  if delete_action is distinct from 'c' then
    alter table public.workspaces drop constraint if exists workspaces_owner_id_fkey;
    alter table public.workspaces
      add constraint workspaces_owner_id_fkey
      foreign key (owner_id) references auth.users(id) on delete cascade;
  end if;
end;
$$;

-- The workspace owner is the sole authority for ownership transfers and owner roles.
create or replace function public.guard_workspace_owner_change()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.owner_id is distinct from old.owner_id
    and current_user not in ('postgres', 'supabase_admin', 'service_role')
    and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Workspace ownership can only change through transfer_workspace_ownership.';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_workspace_owner_change() from public, anon, authenticated;
drop trigger if exists guard_workspace_owner_change on public.workspaces;
create trigger guard_workspace_owner_change
before update of owner_id on public.workspaces
for each row execute function public.guard_workspace_owner_change();

create or replace function public.guard_workspace_member_roles()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  workspace_owner uuid;
  actor_id uuid := auth.uid();
  trusted_server boolean := current_user in ('postgres', 'supabase_admin', 'service_role')
    or coalesce(auth.role(), '') = 'service_role';
begin
  if tg_op = 'DELETE' then
    select owner_id into workspace_owner
    from public.workspaces where id = old.workspace_id;
    if workspace_owner is null and not exists (
      select 1 from public.workspaces where id = old.workspace_id
    ) then
      -- Workspace deletion cascades its memberships; permit that same transaction.
      return old;
    end if;
    if old.user_id = workspace_owner then
      raise exception 'The workspace owner membership cannot be removed.';
    end if;
    if old.role = 'owner' and not trusted_server and actor_id is distinct from workspace_owner then
      raise exception 'Only the workspace owner can change another owner role.';
    end if;
    return old;
  end if;

  select owner_id into workspace_owner
  from public.workspaces where id = new.workspace_id;
  if workspace_owner is null then
    raise exception 'Workspace owner was not found.';
  end if;

  if new.user_id = workspace_owner and new.role <> 'owner' then
    raise exception 'The workspace owner must keep the owner role.';
  end if;

  if tg_op = 'UPDATE' then
    if new.workspace_id is distinct from old.workspace_id or new.user_id is distinct from old.user_id then
      raise exception 'Workspace membership identity cannot be changed.';
    end if;
    if old.role = 'owner' and new.role is distinct from old.role
      and not trusted_server and actor_id is distinct from workspace_owner then
      raise exception 'Only the workspace owner can change an owner role.';
    end if;
  end if;

  if new.role = 'owner' and not trusted_server and actor_id is distinct from workspace_owner then
    raise exception 'Only the workspace owner can grant the owner role.';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_workspace_member_roles() from public, anon, authenticated;
drop trigger if exists guard_workspace_member_roles on public.workspace_members;
create trigger guard_workspace_member_roles
before insert or update or delete on public.workspace_members
for each row execute function public.guard_workspace_member_roles();

drop policy if exists members_insert_admin on public.workspace_members;
create policy members_insert_admin on public.workspace_members
for insert to authenticated
with check (
  public.is_workspace_admin(workspace_id)
  and (role <> 'owner' or exists (
    select 1 from public.workspaces w
    where w.id = workspace_id and w.owner_id = auth.uid()
  ))
);

drop policy if exists members_update_admin on public.workspace_members;
create policy members_update_admin on public.workspace_members
for update to authenticated
using (public.is_workspace_admin(workspace_id))
with check (public.is_workspace_admin(workspace_id));

drop policy if exists members_delete_admin on public.workspace_members;
create policy members_delete_admin on public.workspace_members
for delete to authenticated
using (
  public.is_workspace_admin(workspace_id)
  and user_id <> (select w.owner_id from public.workspaces w where w.id = workspace_id)
);

create or replace function public.transfer_workspace_ownership(
  p_workspace_id uuid,
  p_new_owner_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_owner uuid;
  target_member uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  select owner_id into current_owner
  from public.workspaces where id = p_workspace_id for update;
  if current_owner is null or current_owner <> auth.uid() then
    raise exception 'Only the current workspace owner can transfer ownership.';
  end if;
  if p_new_owner_id is null or p_new_owner_id = current_owner then
    raise exception 'Choose another existing workspace member as the new owner.';
  end if;
  select user_id into target_member
  from public.workspace_members
  where workspace_id = p_workspace_id and user_id = p_new_owner_id
  for update;
  if target_member is null then
    raise exception 'The new owner must already be a workspace member.';
  end if;

  update public.workspaces set owner_id = p_new_owner_id where id = p_workspace_id;
  update public.workspace_members set role = 'owner'
  where workspace_id = p_workspace_id and user_id = p_new_owner_id;
  update public.workspace_members set role = 'admin'
  where workspace_id = p_workspace_id and user_id = current_owner;
end;
$$;

revoke all on function public.transfer_workspace_ownership(uuid, uuid) from public, anon;
grant execute on function public.transfer_workspace_ownership(uuid, uuid) to authenticated;

comment on function public.transfer_workspace_ownership(uuid, uuid) is
  'Atomically transfers workspace ownership from auth.uid() to an existing member; verify with two users from different workspaces.';

create or replace function public.valid_workspace_document_path(p_workspace_id uuid, p_path text)
returns boolean
language sql
immutable
parallel safe
set search_path = public, pg_temp
as $$
  select p_workspace_id is not null
    and p_path is not null
    and position('..' in p_path) = 0
    and position('//' in p_path) = 0
    and position(chr(92) in p_path) = 0
    and p_path ~* (
      '^' || p_workspace_id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' ||
      '/[0-9a-f-]{36}-[A-Za-z0-9._-]+$'
    );
$$;

revoke all on function public.valid_workspace_document_path(uuid, text) from public, anon;
grant execute on function public.valid_workspace_document_path(uuid, text) to authenticated, service_role;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invoices'::regclass
      and conname = 'invoices_original_file_path_format_check'
  ) then
    alter table public.invoices
      add constraint invoices_original_file_path_format_check
      check (original_file_path is null or public.valid_workspace_document_path(workspace_id, original_file_path))
      not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.expenses'::regclass
      and conname = 'expenses_receipt_file_path_format_check'
  ) then
    alter table public.expenses
      add constraint expenses_receipt_file_path_format_check
      check (receipt_file_path is null or public.valid_workspace_document_path(workspace_id, receipt_file_path))
      not valid;
  end if;
end;
$$;

alter table public.invoices validate constraint invoices_original_file_path_format_check;
alter table public.expenses validate constraint expenses_receipt_file_path_format_check;

-- Workspace members can read files; only their uploader or a workspace admin can update/delete.
drop policy if exists finance_files_read_member on storage.objects;
create policy finance_files_read_member on storage.objects
for select to authenticated
using (
  storage.objects.bucket_id = 'financial-documents'
  and exists (
    select 1 from public.workspaces w
    where w.id::text = split_part(storage.objects.name, '/', 1)
      and public.valid_workspace_document_path(w.id, storage.objects.name)
      and public.is_workspace_member(w.id)
  )
);

drop policy if exists finance_files_insert_member on storage.objects;
create policy finance_files_insert_member on storage.objects
for insert to authenticated
with check (
  storage.objects.bucket_id = 'financial-documents'
  and exists (
    select 1 from public.workspaces w
    where w.id::text = split_part(storage.objects.name, '/', 1)
      and public.valid_workspace_document_path(w.id, storage.objects.name)
      and public.is_workspace_member(w.id)
      and split_part(storage.objects.name, '/', 2) = auth.uid()::text
  )
);

drop policy if exists finance_files_update_member on storage.objects;
create policy finance_files_update_member on storage.objects
for update to authenticated
using (
  storage.objects.bucket_id = 'financial-documents'
  and exists (
    select 1 from public.workspaces w
    where w.id::text = split_part(storage.objects.name, '/', 1)
      and public.valid_workspace_document_path(w.id, storage.objects.name)
      and public.is_workspace_member(w.id)
      and (split_part(storage.objects.name, '/', 2) = auth.uid()::text or public.is_workspace_admin(w.id))
  )
)
with check (
  storage.objects.bucket_id = 'financial-documents'
  and exists (
    select 1 from public.workspaces w
    where w.id::text = split_part(storage.objects.name, '/', 1)
      and public.valid_workspace_document_path(w.id, storage.objects.name)
      and public.is_workspace_member(w.id)
      and (split_part(storage.objects.name, '/', 2) = auth.uid()::text or public.is_workspace_admin(w.id))
  )
);

drop policy if exists finance_files_delete_member on storage.objects;
create policy finance_files_delete_member on storage.objects
for delete to authenticated
using (
  storage.objects.bucket_id = 'financial-documents'
  and exists (
    select 1 from public.workspaces w
    where w.id::text = split_part(storage.objects.name, '/', 1)
      and public.valid_workspace_document_path(w.id, storage.objects.name)
      and public.is_workspace_member(w.id)
      and (split_part(storage.objects.name, '/', 2) = auth.uid()::text or public.is_workspace_admin(w.id))
  )
);

-- Keep stored payment states factual; overdue is derived from due date and balance.
update public.invoices
set payment_status = case
  when coalesce(balance_due, total_amount - amount_paid, 0) <= 0 then 'paid'
  when amount_paid > 0 then 'partially_paid'
  else 'unpaid'
end
where payment_status = 'overdue';

do $$
declare
  existing_definition text;
begin
  select pg_get_constraintdef(oid) into existing_definition
  from pg_constraint
  where conrelid = 'public.invoices'::regclass
    and conname = 'invoices_payment_status_check';

  if existing_definition is null or position('overdue' in existing_definition) > 0 then
    alter table public.invoices drop constraint if exists invoices_payment_status_check;
    alter table public.invoices
      add constraint invoices_payment_status_check
      check (payment_status in ('unpaid', 'partially_paid', 'paid'));
  end if;
end;
$$;
