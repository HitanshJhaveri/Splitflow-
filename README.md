# SplitFlow — Private Expense Sharing & Management PWA

SplitFlow is a mobile-first, offline-capable expense-sharing application built with React, TypeScript, Vite, Tailwind CSS, Lucide icons, Dexie.js (IndexedDB), and Supabase (PostgreSQL + Row-Level Security + Private Invite-Only Auth).

## What's Inside

- `src/App.tsx` — Complete responsive UI (Home, Groups, Balances, Activity, Profile, People, Reports, Settings, Welcome, and Private Invite-Only Auth).
- `src/lib/finance.ts` — Integer minor-unit calculation engine supporting all 6 split methods and smart debt simplification.
- `src/lib/__tests__/finance.test.ts` — Vitest accuracy test suite.
- `src/lib/db.ts` — Dexie.js IndexedDB offline persistence and mutation queue.
- `src/lib/supabase.ts` — Supabase client, private invite redemption helper, and idempotent offline sync flush.
- `supabase/migrations/001_initial_schema.sql` — PostgreSQL schema with integer `BIGINT` minor units and strict RLS policies.
- `supabase/functions/redeem-invite/index.ts` — Server-side Edge Function for atomic single-use invite redemption.
- `public/manifest.webmanifest` & `vite.config.ts` — Installable PWA configuration with Workbox offline caching.

## 1. Run Locally (Prototype Mode)

```bash
npm install
npm run dev
```

Without `.env.local`, SplitFlow runs in Local Prototype Mode using IndexedDB. Run the financial accuracy tests with:

```bash
npm test
```

## 2. Connect Private Supabase Backend (Phase 4)

1. Create a new Supabase project.
2. In **Supabase Dashboard → Authentication → Providers → Email**, disable **Allow new users to sign up** so strangers cannot register publicly.
3. Run `supabase/migrations/001_initial_schema.sql` in the **SQL Editor** to create all tables and strict Row-Level Security policies.
4. Create a **Private** Storage bucket named `receipts` for receipt attachments.
5. Deploy the single-use invite Edge Function:
   ```bash
   supabase functions deploy redeem-invite
   ```
6. Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.

## 3. Create Your First Admin Account & Invite Members

1. Create your own account once from **Supabase Dashboard → Authentication → Users → Add user**.
2. Sign in to SplitFlow, create a group, and generate a **single-use invite code** (e.g. `SF-GOA-7K2M`).
3. Share that code privately with friends; they choose **Join with invite code** on the login screen, create their account, and the code expires immediately.

## 4. Deploy to Vercel (When Ready)

1. Push this folder to a private GitHub repository.
2. Import the repository in Vercel, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Environment Variables, and deploy. `vercel.json` is pre-configured for SPA routing.

## Phone OTP sign-in (optional activation)

The name-only profile remains active unless `VITE_PHONE_AUTH_ENABLED=true` is set. For verified login, enable the Phone provider and new-user registration in Supabase Auth, configure an SMS provider, and configure server-side SMS rate limits and abuse protection. Set the public Supabase URL and publishable/anon key (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, or existing Vercel `NEXT_PUBLIC_SUPABASE_*` integration variables). Never expose a service-role key. Set `VITE_PHONE_AUTH_ENABLED=true` in the deployment environment, redeploy, and test real SMS verification before rolling out. The signed-in user's name is saved in Supabase user metadata; persisted sessions skip OTP and name on subsequent visits until sign-out or session expiry. Expense ledgers remain local and are isolated by authenticated account ID. Existing unverified ledgers are retained under their original local storage keys, not automatically assigned to a verified account. Phone signup replaces the invite-only login approach when enabled; cross-device expense sync is not implemented.
