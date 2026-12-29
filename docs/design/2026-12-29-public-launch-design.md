# KedaDone (Signal Board): public launch design

Date: 2026-12-29. Status: draft for John's approval.

## Intent
Turn Signal Board from a personal PWA into an app anyone can install from
Google Play: own account, own private data, built to last.

## Decided by John
- Public app on Google Play.
- Backend on Supabase.
- Every user has their own personal data.
- AI assistant works without the user supplying a key.
- Assistant is general purpose: no topic limits added by us, only the model's own.
- Free daily allowance per user; paid plan above it.

## Approaches considered
- Supabase (picked): accounts, Postgres, per-user row rules, server functions.
- Firebase: similar, but non-SQL data and harder to move away from.
- Own server (FastAPI + Postgres): full control, but John patches and monitors it.

## Design (Claude's calls unless listed above)
1. Accounts: email + password and Google sign-in (Supabase Auth).
2. Data: the app keeps working offline from the phone; when signed in it syncs
   the whole board to one row per user (`boards`), guarded by a version number.
   Splitting into per-task tables is a later step, not part of v1.
3. Privacy: row level security on every table; a user can only read and write
   their own rows. Deleting the account deletes all rows (cascade).
4. Assistant: the app calls a Supabase server function. The function checks the
   user's sign-in, counts the message against today's allowance
   (`consume_ai_message`), then calls the AI provider with a key stored only on
   the server. The key never reaches the phone. Existing code uses the
   Anthropic API, so v1 keeps that provider.
5. Paid plan: a Google Play subscription. The server verifies the purchase and
   writes `subscriptions`; the client can read but never write it.
6. Android: wrap the existing web app with Capacitor; scheduled local
   notifications so reminders fire when the app is closed.
7. Languages: Arabic and English, as today.

## Name, allowance and pricing (decided by John, 2026-12-29)
- App name: KedaDone. Free to download on Google Play.
- Assistant allowance: 10 messages a day free, 100 a day on the paid plan.
- Egypt: 59 EGP a month, 590 EGP a year.
- Other countries: $2.99 a month, $29.99 a year (Claude's suggestion, not yet confirmed).
- Model: Claude Haiku 5.5 (Claude's call, on cost).
- Allowances and model are server settings; they change without an app update.

## Name check (2026-12-29)
- Google Play search for "KedaDone" (Egypt store): no app with that or a similar name.
- Web search: one unrelated use, "KEDADONE" rechargeable batteries sold in Mexico.
- Not checked: trademark registers. Not a legal clearance.

## Non-goals for v1
iOS, team sharing, web payments.

## Build order (each step testable on its own)
1. Schema on a Supabase test project; verify user A cannot read user B.
2. Sign-in + sync in the app.
3. Assistant server function + allowance.
4. Android wrapper + reminders.
5. Subscription.
6. Privacy policy, account deletion page, store listing, closed test.
