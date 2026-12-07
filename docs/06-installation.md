# 06 · Installation

## Requirements

Node.js 20+ and a Supabase project (free tier is fine). Optional: PostgreSQL 15+ client tools to run database tests.

## Steps

1. **Install dependencies**
   ```bash
   npm install
   ```
2. **Create the database**
   Supabase Dashboard → SQL Editor → run each file in `supabase/migrations/` in filename order.
   (With the Supabase CLI: `npx supabase link --project-ref <ref>` then `npx supabase db push`.)
3. **Configure auth**
   Authentication → URL Configuration: set *Site URL* to your app URL and add `<app-url>/auth/callback` to redirect URLs.
   Authentication → Providers → Email: keep enabled. After creating the owner account, turn **Allow new users to sign up** off.
4. **Environment**
   ```bash
   cp .env.example .env.local
   ```
   Fill `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Project Settings → API).
5. **Create the owner account** — either Dashboard → Authentication → Add user (auto-confirm), or set `ALLOW_SIGNUP=true`, sign up at `/login`, then set it back to `false`.
6. **Run**
   ```bash
   npm run dev      # http://localhost:3000
   ```
   The first sign-in creates the organization, workspaces A–D, the initial brands and the provisional village income template.
7. **Enter company details** in Settings (tax ID, address, VAT status). Nothing is pre-filled.

## Deploy

Vercel (or any Node host): set the same environment variables, `npm run build`, `npm start`. Add the production URL to Supabase auth redirect URLs.
