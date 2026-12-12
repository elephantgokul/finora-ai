# Finora AI

Finora AI is a static HTML/Tailwind/vanilla JavaScript SaaS frontend backed by Supabase Auth, PostgreSQL, private Storage and Edge Functions. The source is organized so you can run it locally and deploy the static pages to Vercel.

## Current implementation

- Public product, feature, pricing, about, contact, privacy and terms pages.
- Email/password signup, login, email confirmation, password reset, logout and private-page auth checks through Supabase Auth.
- Multi-workspace-ready database tables and RLS policies. Account creation creates the profile, private personal workspace, membership, default expense categories and Free plan atomically.
- Invoice list, manual entry, private PDF/image upload, duplicate SHA-256 detection, Gemini structured extraction, retry, review and verification workflow.
- Expense CRUD, categories, vendors, income transactions, dashboard charts, original-currency filtering and CSV reports/exports.
- Read-only AI assistant Edge Function that loads only authorized workspace aggregates and passes that bounded fact set to Gemini.
- Subscription, usage, payment-event schema and a payment webhook verifier. Billing checkout is deliberately inactive until provider accounts, product/price IDs and webhook credentials are configured.
- Responsive layout and empty, loading, error, confirmation and toast feedback.

## Requirements

- Node.js 20 or later and npm.
- A Supabase project. For local Supabase development, install the Supabase CLI and Docker Desktop.
- Optional: a Google AI Studio/Gemini API key for invoice extraction and the assistant.
- Optional: eligible Razorpay or Stripe accounts for paid subscriptions. Do not configure payments until the account and regional eligibility are confirmed.

## Run locally

1. Open a terminal in the project folder and install packages:

   ```powershell
   npm install
   ```

2. Copy the environment template and fill in the Supabase project URL and **publishable key** (the legacy anon key is also accepted):

   ```powershell
   Copy-Item .env.example .env
   ```

   Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `.env`. This key is meant for browser clients; database RLS policies are the security boundary. Never put a service-role key, Gemini key, payment secret, or webhook secret in frontend code.

3. Link the database project and apply the migrations:

   ```powershell
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase db push
   ```

   In the Supabase dashboard, set **Authentication → URL Configuration → Site URL** to `http://localhost:4173` and add the local redirect URLs in `supabase/config.toml` to the allow list. Configure email delivery/confirmation for your environment.

4. Build and serve the app:

   ```powershell
   npm run dev
   ```

   Open `http://localhost:4173`. `npm run build` writes the browser config from the Supabase values and compiles Tailwind and the JavaScript bundle. `npm run preview` serves an existing build.

## Configure Gemini extraction and assistant

Gemini is called only from Edge Functions. The default model is `gemini-4-hydrogen`; set `GEMINI_MODEL` to a currently enabled model available to your Gemini account. Google model availability and capabilities can change. Review the [Gemini model list](https://ai.google.dev/gemini-api/docs/models), [structured output guide](https://ai.google.dev/gemini-api/docs/structured-output), and [document processing guide](https://ai.google.dev/gemini-api/docs/document-processing) before production rollout.

Set the Edge Function secrets in Supabase (the Supabase runtime provides its URL and keys automatically; do not copy service credentials into `.env`):

```powershell
npx supabase secrets set GEMINI_API_KEY=YOUR_GEMINI_API_KEY GEMINI_MODEL=gemini-4-hydrogen
```

Deploy the functions:

```powershell
npx supabase functions deploy extract-invoice
npx supabase functions deploy ai-assistant
```

The extraction function validates file ownership, member access, usage limits, MIME type and size; preserves the source in a private bucket; validates returned dates/numbers and flags reconciliation differences; and stores results as `pending_review`. The AI does not mark records verified. Plan quotas are enforced in the Edge Function with an atomic SQL counter.

## Authentication and storage setup

- The migration creates a non-public `financial-documents` bucket with a 15 MB limit for PDF, JPEG, PNG and WebP files.
- Storage object names begin with the workspace UUID and user UUID. RLS policies require workspace membership; the browser uses short-lived signed links for viewing.
- The signup flow stores `full_name` in auth metadata; a database trigger creates the profile, personal workspace, owner membership, default categories and Free plan row in the same transaction. The authenticated workspace RPC safely repairs or returns this setup if needed.
- The production redirect allowlist is set for the GitHub Pages project URL. On hosted Supabase, configure a custom SMTP sender under Authentication settings before sending confirmation or recovery emails to users outside the Supabase organization; the built-in mailer is limited to team addresses and low send volume.
- Test email confirmation and recovery redirects using the local origin above before deployment.

## Deploy to Vercel

1. Push this repository to a private or public GitHub repository; verify no `.env`, API keys or service-role credentials are tracked.
2. Import the repository in Vercel.
3. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` as Vercel build environment variables for each deployment environment.
4. Use `npm run build` as the build command and `.` as the output directory. `vercel.json` includes these defaults.
5. Add the production domain to Supabase Auth’s Site URL and redirect URL allow list. Configure email templates and SMTP.
6. Deploy migrations and functions to the linked Supabase project. Add only server-side keys to Supabase Edge Function secrets.
7. Use a staging Supabase project to verify Auth, RLS, Storage, extraction and browser deep links before production.

## Billing status and provider setup

The app shows configurable Free, Starter, Pro and Business tiers and a development billing state. There is no mock payment action. The webhook function verifies Razorpay HMAC signatures or Stripe timestamped signatures and persists signed events, but it only updates subscriptions already mapped to a workspace/provider subscription ID. Checkout, plan/product ID mapping and cancellation APIs are not enabled. Before enabling paid plans, confirm provider eligibility, configure server-side prices/products, implement the provider’s checkout/cancel adapter, map metadata to a workspace and plan, add webhook URLs, and test duplicates, renewal, failure and cancellation in provider sandbox mode. Set `PAYMENT_PROVIDER` and the provider webhook secret in Supabase. Never activate a subscription from a browser callback.

## Data and reporting notes

- Supported original currencies: INR, USD, GBP, EUR, AED and SGD. Values with different currencies are not added together; charts and reports filter to one currency.
- Income records are entered as transactions. Expenses and invoice payables are separate records so the same invoice is not silently double-counted.
- Analytics are informational record summaries. They are not certified accounting statements, tax returns or legal tax-compliance determinations.
- Privacy and terms pages are marked drafts. Replace them with counsel-reviewed terms, actual operator/contact details, retention practices and market-specific disclosures before accepting customers.

## Critical workflow checks

End-to-end cloud checks require a controlled inbox for confirmation emails and server-side provider accounts for optional features. Verify:

1. Signup, email confirmation, login, logout, reset and unauthenticated redirects.
2. Workspace creation and account A/B access isolation in SQL/API tests.
3. Storage membership restrictions, signed document links, unsupported/oversized uploads and duplicate files.
4. Gemini PDF and image extraction, malformed output handling, quota limits, retry, edits and explicit verification.
5. Expense/category/vendor/income CRUD, filters, original-currency handling, CSV export and mobile layouts.
6. Assistant membership boundary, plan enforcement, usage limits and prompt-injection content in uploaded documents.
7. Payment webhook valid/invalid signature, duplicate events, renewal, failure, cancellation and sandbox subscription mapping.

## Project layout

```text
index.html, pricing.html, features.html, about.html, contact.html, privacy.html, terms.html
login.html, signup.html, forgot-password.html, reset-password.html
dashboard/*.html                  Authenticated application screens
css/input.css                     Tailwind directives and design tokens
js/app.js                         Page rendering, forms and interaction handlers
js/icons.js, js/utils.js           SVG icon set and shared helpers
services/data.js                  Supabase data and upload access
supabase/migrations/*.sql          Schema, indexes, triggers, RLS and Storage policies
supabase/functions/*              Gemini, assistant and signed payment webhook handlers
scripts/build.mjs                  Static app build
```
