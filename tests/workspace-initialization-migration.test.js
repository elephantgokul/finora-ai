import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(
  new URL('../supabase/migrations/202612130001_fix_workspace_initialization_ambiguity.sql', import.meta.url),
  'utf8'
);

function functionBody(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = migration.match(new RegExp(`create or replace function public\\.${escaped}\\(\\)[\\s\\S]*?\\$\\$;`, 'i'));
  assert.ok(match, `Migration must replace public.${name}()`);
  return match[0];
}

test('workspace repair uses a distinct authenticated user variable and qualified columns', () => {
  const body = functionBody('ensure_personal_workspace');
  assert.match(body, /v_user_id\s+uuid\s*:=\s*auth\.uid\(\)/i);
  assert.match(body, /membership\.user_id\s*=\s*v_user_id/i);
  assert.match(body, /auth_user\.id\s*=\s*v_user_id/i);
  assert.doesNotMatch(body, /\buser_id\s+uuid\b/i);
  assert.match(body, /security definer/i);
  assert.match(body, /set search_path\s*=\s*public,\s*pg_temp/i);
  assert.match(body, /pg_advisory_xact_lock/i);
  assert.match(migration, /grant execute on function public\.ensure_personal_workspace\(\) to authenticated/i);
});

test('signup workspace trigger avoids a workspace_id variable collision', () => {
  const body = functionBody('handle_new_user');
  assert.match(body, /v_workspace_id\s+uuid/i);
  assert.doesNotMatch(body, /\bworkspace_id\s+uuid\b/i);
  assert.match(body, /values\s*\(v_workspace_id,\s*new\.id,\s*'owner'\)/i);
  assert.match(body, /security definer/i);
  assert.match(body, /set search_path\s*=\s*public,\s*pg_temp/i);
  assert.match(migration, /revoke all on function public\.handle_new_user\(\) from public, anon, authenticated/i);
});
