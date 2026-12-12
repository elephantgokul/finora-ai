import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json'
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

async function listWorkspaceFiles(admin: ReturnType<typeof createClient>, workspaceId: string) {
  const bucket = admin.storage.from('financial-documents');
  const pendingFolders = [workspaceId];
  const filePaths: string[] = [];

  while (pendingFolders.length) {
    const folder = pendingFolders.pop()!;
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await bucket.list(folder, { limit: 1000, offset });
      if (error) throw new Error('Workspace files could not be enumerated safely.');
      for (const entry of data || []) {
        const path = folder + '/' + entry.name;
        if (!entry.id && entry.metadata == null) pendingFolders.push(path);
        else filePaths.push(path);
      }
      if (!data || data.length < 1000) break;
    }
  }

  return filePaths;
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Authentication required.' }, 401);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return json({ error: 'Account deletion is not configured.' }, 503);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: 'Bearer ' + token } }
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser(token);
  if (authError || !user) return json({ error: 'Authentication failed.' }, 401);

  const admin = createClient(url, serviceKey);
  const { data: memberships, error: membershipError } = await admin
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', user.id);
  if (membershipError) return json({ error: 'Workspace access could not be checked.' }, 503);

  const { data: ownedWorkspaces, error: ownedWorkspaceError } = await admin
    .from('workspaces')
    .select('id,owner_id')
    .eq('owner_id', user.id);
  if (ownedWorkspaceError) return json({ error: 'Workspace ownership could not be checked.' }, 503);

  const workspaceIds = [...new Set([
    ...(memberships || []).map(row => row.workspace_id),
    ...(ownedWorkspaces || []).map(workspace => workspace.id)
  ])];
  const { data: workspaces, error: workspaceError } = workspaceIds.length
    ? await admin.from('workspaces').select('id,owner_id').in('id', workspaceIds)
    : { data: [], error: null };
  if (workspaceError) return json({ error: 'Workspace ownership could not be checked.' }, 503);

  const sharedWorkspaces = (workspaces || []).filter(workspace => workspace.owner_id !== user.id);
  if (sharedWorkspaces.length) {
    return json({
      error: 'Remove this account from shared workspaces and transfer any records that must be retained before deleting it.'
    }, 409);
  }

  try {
    const paths: string[] = [];
    for (const workspace of workspaces || []) {
      paths.push(...await listWorkspaceFiles(admin, workspace.id));
    }
    const bucket = admin.storage.from('financial-documents');
    for (let offset = 0; offset < paths.length; offset += 100) {
      const { error } = await bucket.remove(paths.slice(offset, offset + 100));
      if (error) return json({ error: 'Workspace documents could not be removed; the account was kept.' }, 503);
    }
  } catch (error) {
    console.error('Account document cleanup failed', error instanceof Error ? error.message : 'unknown error');
    return json({ error: 'Workspace documents could not be removed; the account was kept.' }, 503);
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) {
    console.error('Auth account deletion failed after document cleanup', deleteError.message);
    return json({ error: 'Documents were removed, but the account deletion failed. Contact support to complete the request.' }, 500);
  }

  return json({ deleted: true });
});
