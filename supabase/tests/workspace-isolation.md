# Workspace isolation and role verification

Run this checklist in a non-production test workspace after applying
`202612120002_finora_fixes.sql`. Use two real authenticated test accounts:

- **User A** owns Workspace A.
- **User B** owns a separate Workspace B. Add B to Workspace A as a member or
  admin only for the role-management checks below.

Keep the accounts' access tokens separate. Execute each request through the
application or Supabase REST API using that account's own bearer token; do not
use the service-role key for these checks.

## Workspace data isolation

1. Create one invoice and one expense in each workspace.
2. As A, confirm A can read A's rows and cannot read B's rows by ID.
3. As B before being added to Workspace A, confirm B cannot read, update, or
   delete any Workspace A row.
4. After adding B to Workspace A, confirm the intended member access works for
   that workspace only. B must still have no access to Workspace B's records
   through Workspace A's identifiers.

## Role and ownership rules

While B is an admin in Workspace A, attempt each operation using B's token:

- Change `workspaces.owner_id` to B: rejected.
- Change A's membership role or delete A's owner membership: rejected.
- Promote B or another member to `owner`: rejected.
- Add or change ordinary `member`/`admin` roles: allowed only within the
  existing admin policy.

Then, as owner A, call
`transfer_workspace_ownership(workspace_id, B_user_id)` where B is already a
member. Verify B becomes the owner, A becomes an admin, and the workspace data
remains attached to the same workspace. A non-owner must not be able to call
the transfer RPC successfully.

## Storage ownership rules

Upload one document as A to Workspace A. Confirm A and other members can read
it, but only A or a Workspace A admin can update/delete it. A user outside the
workspace must not be able to read, overwrite, or delete it. Try a malformed
path containing `..`, `//`, or a backslash and confirm both database document
references and Storage writes reject it.

These checks are intentionally performed with normal authenticated sessions so
RLS remains active. Service-role requests bypass RLS and do not verify these
policies.
