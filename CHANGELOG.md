# Finora AI bug fix changelog

All 13 audit items have implementation changes in this branch. Production
deployment and external-service checks are recorded in the release status at
the end of this file.

## Bug 1 — Edge errors and assistant plan gate

- **Original problem:** Edge Function response bodies were replaced by generic
  errors, and Free users saw an assistant form that could never succeed.
- **Root cause:** `FunctionsHttpError` carries the response body in
  `error.context`; the UI did not read it. The dashboard did not check the
  workspace subscription before rendering the assistant.
- **Fix:** Added a safe response-body error helper and used it for assistant and
  invoice extraction calls. The dashboard now shows the assistant form only for
  active/trialing Pro or Business plans; other users get a billing link. The
  server-side plan check remains in place.
- **Files:** `services/edge-errors.js`, `services/data.js`, `js/app.js`,
  `supabase/functions/ai-assistant/index.ts`, `tests/edge-errors.test.js`.
- **Tests/results:** Error body and fallback tests passed; the full suite passed.
- **Limitations:** No paid subscription or Gemini key is configured in the
  project, so a live assistant answer was not tested.

## Bug 2 — Assistant financial facts and truncation

- **Original problem:** Monthly questions lacked data, large workspaces were
  silently capped, and invoice reminders were unordered.
- **Root cause:** The function queried only the first 2,500 unordered rows and
  supplied aggregate facts without a current-month or monthly breakdown.
- **Fix:** Added ordered pagination with an explicit 25,000-row cap and
  `data_truncated` warning; added current-month income/expenses by currency,
  12-month monthly expense totals and current-month category totals. Upcoming
  and overdue verified invoices are separately filtered, sorted and counted.
  Usage is consumed only after key and facts checks.
- **Files:** `supabase/functions/ai-assistant/index.ts`,
  `supabase/functions/_shared/assistant-facts.js`,
  `supabase/functions/_shared/invoice-status.js`,
  `tests/assistant-facts.test.js`.
- **Tests/results:** Assistant fact and truncation tests passed; TypeScript
  syntax check passed.
- **Limitations:** Assistant usage against Gemini was not tested because the
  project has no `GEMINI_API_KEY` secret. The feature also requires an active
  Pro or Business subscription.

## Bug 3 — Dashboard, report and analytics aggregation

- **Original problem:** Pages fetched thousands of rows to calculate totals,
  while exports silently stopped at a fixed limit.
- **Root cause:** Client-side sums depended on a capped `allRows()` result.
- **Fix:** Added RLS-respecting `SECURITY INVOKER` aggregate RPCs for daily
  income/expense totals, expense category totals, vendor totals and outstanding
  balances. Dashboard recent lists now fetch only their display limits. Other
  all-row reads paginate and emit a visible warning if they exceed the 50,000
  row safety cap.
- **Files:** `supabase/migrations/202612120002_finora_fixes.sql`,
  `services/data.js`, `services/pagination.js`, `services/aggregates.js`,
  `js/app.js`, `tests/pagination.test.js`, `tests/aggregates.test.js`.
- **Tests/results:** Pagination and aggregate tests passed. Migration RPCs use
  invoker rights and retain existing RLS boundaries.
- **Limitations:** A/B workspace tests require the migration to be deployed and
  two authenticated test accounts.

## Bug 4 — Extraction state, retry and quota

- **Original problem:** Re-extraction could overwrite verified records, retries
  were ignored, concurrent calls duplicated work, and failed extraction used
  quota.
- **Root cause:** No status gate or atomic claim existed; quota had no refund
  path.
- **Fix:** Verified invoices are rejected unless explicitly forced; retry is
  restricted to failed or pending-review records; a database conditional claim
  blocks recent in-progress calls. Failed work refunds the extraction quota.
  Uploaded invoices remain available for retry when extraction is unavailable.
- **Files:** `supabase/functions/extract-invoice/index.ts`,
  `supabase/migrations/202612120002_finora_fixes.sql`, `services/data.js`,
  `js/app.js`.
- **Tests/results:** Edge Function TypeScript syntax check passed; upload flow
  preserves the invoice row when extraction fails.
- **Limitations:** Concurrency and quota behavior were not exercised against a
  deployed Edge Function or Gemini account.

## Bug 5 — Normalized duplicate invoice numbers

- **Original problem:** Duplicate invoice numbers could pass when vendor IDs
  were null or number casing/whitespace differed; collisions were generic.
- **Root cause:** The existing unique index treated null vendor IDs as distinct
  and compared invoice numbers case-sensitively.
- **Fix:** The new migration checks for existing normalized duplicates, keeps
  all existing rows, adds the normalized unique index when safe and a trigger
  that rejects conflicting writes. Extraction stores a collision warning and
  safe extracted details for review; manual and review saves return a friendly
  duplicate message.
- **Files:** `supabase/migrations/202612120002_finora_fixes.sql`,
  `supabase/functions/extract-invoice/index.ts`, `services/data.js`.
- **Tests/results:** Production preflight found zero invoice rows and zero
  normalized duplicate groups. The migration does not delete or rewrite
  historical invoices.
- **Limitations:** A live conflicting insert was not attempted. If historical
  normalized duplicates exist when the migration runs, it preserves them,
  reports the count, and the trigger blocks new conflicts until they are
  resolved.

## Bug 6 — Long signup names

- **Original problem:** A valid 120-character full name made the generated
  workspace name exceed the database's 120-character limit and roll back
  signup.
- **Root cause:** The trigger appended `’s workspace` without shortening the
  supplied name.
- **Fix:** Both workspace creation functions cap the name portion at 100
  characters and share an idempotent default-category helper. Profile email
  stays synchronized from `auth.users` and is no longer client-editable.
- **Files:** `supabase/migrations/202612120002_finora_fixes.sql`.
- **Tests/results:** Signup validation tests passed; live Auth settings show
  signups enabled, email confirmation enabled, and the GitHub Pages redirect
  allowlist configured.
- **Limitations:** No controlled test inbox was provided. Custom SMTP is
  disabled in the live project, so Supabase's built-in mailer blocks recipients
  outside the organization team. Configure SMTP before accepting external
  signups.

## Bug 7 — Account deletion for workspace owners

- **Original problem:** The owner foreign key restricted account deletion, and
  deleting a workspace would leave its Storage objects behind.
- **Root cause:** `workspaces.owner_id` used `ON DELETE RESTRICT`; no server-side
  storage cleanup flow existed.
- **Fix:** The migration changes the owner foreign key to `ON DELETE CASCADE`.
  A JWT-authenticated `delete-account` Edge Function removes files from owned
  workspaces before deleting the Auth user and refuses deletion while the user
  belongs to someone else's workspace.
- **Files:** `supabase/migrations/202612120002_finora_fixes.sql`,
  `supabase/functions/delete-account/index.ts`, `supabase/config.toml`,
  `README.md`.
- **Tests/results:** TypeScript syntax check passed; no account was deleted.
- **Limitations:** The project has no self-service deletion UI. If Storage
  cleanup succeeds but Auth deletion then fails, the account remains and its
  files have already been removed; the function reports this partial failure.

## Bug 8 — Payment webhook verification and mapping

- **Original problem:** Stripe subscription statuses, period dates and
  cancellation flags were mapped incorrectly; signature rotation and duplicate
  events were mishandled.
- **Root cause:** The handler used Razorpay field names for Stripe and retained
  only one `v1` signature.
- **Fix:** Added constant-time signature helpers, accepts any matching Stripe
  `v1`, validates timestamp age, maps every provider status explicitly, reads
  provider-specific period fields, ignores unknown workspace metadata with a
  warning, and treats unique event conflicts as idempotent success.
- **Files:** `supabase/functions/payment-webhook/index.ts`,
  `supabase/functions/_shared/webhook.js`, `tests/webhook.test.js`.
- **Tests/results:** Valid/invalid/expired signatures, key rotation, provider
  states and period fields passed; Edge Function TypeScript syntax check passed.
- **Limitations:** No payment-provider secrets or sandbox accounts are
  configured, so no live webhook was sent.

## Bug 9 — Workspace role escalation

- **Original problem:** An admin could alter `owner_id`, promote themselves or
  another member to owner, or remove/demote the owner.
- **Root cause:** Existing policies authorized every admin for unrestricted
  workspace and membership writes.
- **Fix:** Added owner-change and membership-role triggers, tightened member
  policies, and added an ownership-transfer `SECURITY DEFINER` function that
  checks the caller and locks the target membership row. The database test
  checklist describes A/B isolation and ownership verification.
- **Files:** `supabase/migrations/202612120002_finora_fixes.sql`,
  `supabase/tests/workspace-isolation.md`.
- **Tests/results:** SQL policy and trigger behavior was reviewed; the
  documented two-user test matrix was not run.
- **Limitations:** A/B verification requires the migration and two authenticated
  users.

## Bug 10 — Build output and deployment security

- **Original problem:** Vercel published the repository root, and Pages lacked
  HTTP security headers. The Supabase GitHub connection applied migrations but
  did not deploy changed Edge Functions.
- **Root cause:** Deployment targets differed, Pages cannot set response
  headers, and no Supabase CLI deployment workflow or GitHub access-token
  secret existed.
- **Fix:** Build now creates a public-only `dist/` directory used by both
  deployments. Vercel has CSP and security headers; every HTML file has the CSP
  meta policy. The workflow uses the same build command, and README identifies
  GitHub Pages as primary. `frame-ancestors` in a meta policy is ignored by
  browsers and is enforced only by Vercel's response header.
- **Files:** `scripts/build.mjs`, `scripts/serve.mjs`,
  `.github/workflows/main.yml`, `.github/workflows/supabase-functions.yml`,
  `vercel.json`, `.gitignore`, `README.md`, all
  root and dashboard HTML pages.
- **Tests/results:** Production-configured build succeeded and `dist/` contains
  only site HTML, dashboard pages, assets and `.nojekyll`. No Vercel deployment
  was run.
- **Limitations:** GitHub Pages cannot provide `X-Frame-Options` or enforce
  `frame-ancestors`; use Vercel if HTTP-level frame protection is required.
  Edge Function deployment fails early with a clear message until the
  repository Actions secret `SUPABASE_ACCESS_TOKEN` is set. The workflow only
  exposes the token to validation and deployment steps.

## Bug 11 — Storage isolation and path validation

- **Original problem:** Storage update/delete allowed any workspace member and
  extraction accepted traversal paths.
- **Root cause:** Policies used weak workspace-name/path checks and did not
  enforce uploader ownership.
- **Fix:** Added strict UUID-based document paths and table constraints. Storage
  policies explicitly qualify `storage.objects.name` to avoid shadowing by
  `workspaces.name`; members can read, while only the uploader or an admin can
  update/delete. Extraction validates the full path before service-role reads.
- **Files:** `supabase/migrations/202612120002_finora_fixes.sql`,
  `supabase/functions/_shared/paths.js`,
  `supabase/functions/extract-invoice/index.ts`, `services/data.js`,
  `tests/paths.test.js`, `supabase/tests/workspace-isolation.md`.
- **Tests/results:** Valid, cross-workspace, malformed, traversal, repeated
  separator and backslash path tests passed. Production preflight found no
  invoice or expense path records that the new constraints could reject.
- **Limitations:** Live storage uploads/deletes were not tested.

## Bug 12 — Stale stored overdue state

- **Original problem:** Stored `overdue` values could remain stale after due
  dates or payment balances changed.
- **Root cause:** Payment status persisted a time-dependent state.
- **Fix:** Migration normalizes stored overdue rows and removes that value from
  the check constraint. The UI, exports and assistant derive overdue from due
  date, payment state and balance.
- **Files:** `supabase/migrations/202612120002_finora_fixes.sql`,
  `supabase/functions/_shared/invoice-status.js`,
  `supabase/functions/_shared/extraction.js`, `supabase/functions/ai-assistant/index.ts`,
  `services/data.js`, `js/app.js`, `tests/invoice-status.test.js`,
  `tests/extraction.test.js`.
- **Tests/results:** Past-due, same-day, paid, legacy and missing-balance cases
  passed.
- **Limitations:** No production invoices existed at preflight, so there were no
  stored rows to normalize.

## Bug 13 — Correctness and repository hygiene

- **Original problem:** Search wildcards, activity log writes, profile email,
  category/workspace controls, support placeholder, committed build output and
  CSV quoting were unsafe or misleading.
- **Root cause:** `ilike` wildcards were not escaped; database grants and UI
  actions were too broad or misleading; contact email was hardcoded; generated
  bundles were tracked; CSV cells were not escaped.
- **Fix:** Escaped `\\`, `%`, and `_`; constrained activity actions and profile
  email updates; removed the unused category field; labeled workspace switching
  “Coming soon”; made support email a build setting and hid mail flow when unset;
  untracked generated app assets; and added quoted CSV generation. Dense code
  touched in the relevant app functions was reformatted.
- **Files:** `services/data.js`, `supabase/migrations/202612120002_finora_fixes.sql`,
  `js/app.js`, `js/utils.js`, `tests/csv.test.js`, `contact.html`, `.env.example`,
  `.github/workflows/main.yml`, `.gitignore`, `assets/app.js`, `assets/app.css`.
- **Tests/results:** CSV quoting tests passed. Local browser signup loaded with
  no console errors, and an unauthenticated dashboard request redirected to
  login with no console errors.
- **Limitations:** `SUPPORT_EMAIL` is optional and not configured in the GitHub
  repository.

## Verification and deployment status

- `npm ci`: passed; 0 reported package vulnerabilities.
- `npm test`: 36 passed, 0 failed.
- `npm run build` with GitHub Supabase variables and required configuration:
  passed.
- Edge Function TypeScript syntax parse: 4 files passed.
- Local protected-route browser check: unauthenticated access redirected to
  login; no browser console errors.
- Live database preflight before migration `202612120002`: RLS was enabled on
  all 15 application tables; invoice, expense and financial-transaction tables
  were empty; normalized duplicate invoice groups were zero. No destructive
  data cleanup was required.
- Live Auth preflight: signup is enabled, email confirmation is enabled, the
  GitHub Pages Site URL and three redirects are correct, and custom SMTP is
  disabled. The built-in Supabase sender only emails organization team
  addresses and is rate-limited; configure custom SMTP for external users.
- Live Edge Function secrets: no custom secrets are configured. Add
  `GEMINI_API_KEY` to enable extraction and assistant. Payment secrets and
  provider IDs are needed before payment tests.
- **Not tested live:** signup with a real controlled inbox, email confirmation,
  account deletion, invoice upload/Gemini extraction, paid-plan assistant,
  payment provider events, or two-user workspace isolation.
- `202612120002_finora_fixes.sql` was applied through the connected Supabase
  production GitHub integration. The production migration history contains
  both `202612120001 finora_core` and `202612120002 finora_fixes`. A read-only
  catalog check confirmed the aggregate RPC is invoker-rights, the owner
  foreign key cascades, RLS remains enabled on all 15 application tables, and
  the normalized invoice unique index exists.
- GitHub Pages deployment for commit `37d31cf` completed successfully. The
  Supabase Edge Function list still shows only the three older functions; the
  new CI workflow deploys all four after `SUPABASE_ACCESS_TOKEN` is added to
  repository Actions secrets. That secret is not currently configured, so the
  production Edge Function code is not yet released.
