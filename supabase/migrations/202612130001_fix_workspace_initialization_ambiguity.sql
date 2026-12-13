-- Use distinct PL/pgSQL variable names for workspace/user identifiers.
-- CREATE OR REPLACE keeps existing function ownership, security-definer behavior,
-- trigger bindings, and policies intact.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_workspace_id uuid;
  v_full_name text := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), '');
  v_workspace_name text := left(coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), 'My'), 100) || '''s workspace';
begin
  insert into public.profiles(id, full_name, email)
  values (new.id, v_full_name, new.email)
  on conflict (id) do update
    set full_name = excluded.full_name,
        email = excluded.email;

  insert into public.workspaces as inserted_workspace(name, owner_id)
  values (v_workspace_name, new.id)
  returning inserted_workspace.id into v_workspace_id;

  insert into public.workspace_members(workspace_id, user_id, role)
  values (v_workspace_id, new.id, 'owner');

  perform public.seed_workspace_defaults(v_workspace_id);

  insert into public.subscriptions(workspace_id, plan_id, provider, status)
  values (v_workspace_id, 'free', 'development', 'active');
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

create or replace function public.ensure_personal_workspace()
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace_id uuid;
  v_full_name text;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 731942));

  insert into public.profiles(id, email)
  select auth_user.id, auth_user.email
  from auth.users as auth_user
  where auth_user.id = v_user_id
  on conflict (id) do nothing;

  select membership.workspace_id
  into v_workspace_id
  from public.workspace_members as membership
  where membership.user_id = v_user_id
  order by membership.joined_at
  limit 1;

  if v_workspace_id is not null then
    return v_workspace_id;
  end if;

  select auth_user.raw_user_meta_data->>'full_name'
  into v_full_name
  from auth.users as auth_user
  where auth_user.id = v_user_id;

  insert into public.workspaces as inserted_workspace(name, owner_id)
  values (
    left(coalesce(nullif(trim(v_full_name), ''), 'My'), 100) || '''s workspace',
    v_user_id
  )
  returning inserted_workspace.id into v_workspace_id;

  insert into public.workspace_members(workspace_id, user_id, role)
  values (v_workspace_id, v_user_id, 'owner');

  perform public.seed_workspace_defaults(v_workspace_id);

  insert into public.subscriptions(workspace_id, plan_id, provider, status)
  values (v_workspace_id, 'free', 'development', 'active');
  return v_workspace_id;
end;
$$;

revoke all on function public.ensure_personal_workspace() from public;
grant execute on function public.ensure_personal_workspace() to authenticated;
