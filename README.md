# MAXS READY — Admin-Controlled Menu

## Menu source of truth
The Admin panel is the controller of the menu.

- Categories and items are not hardcoded in the customer menu page.
- Local testing: Admin saves menu data to this browser's local storage; the customer menu reads the same saved data.
- Online: Admin saves menu data through `/api/site?action=save`; the server stores it in Supabase; `/api/menu` and `/api/landing` read the same records.
- Call Center can read the same menu source through its API layer.

## Admin menu controls
The Admin > المنيو والطلب panel controls:

- Add/edit/delete categories.
- Arabic and English category names.
- Category icon.
- Category active/inactive.
- Category ordering.
- Add/edit/delete menu items.
- Arabic and English item names.
- Description / ingredients.
- Item image upload/remove.
- Base price.
- Single / Double / Magnum prices.
- Custom sizes with extra prices and active/inactive state.
- Custom flavors with extra prices and active/inactive state.
- Item active/inactive.
- Item ordering.

## Local test
```bash
node server.js
```
Then open `http://localhost:3000/`.

For a local menu test, open Admin, edit the menu, press Save, then open Menu in the same browser.

## Vercel
Set these environment variables in Vercel:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `MAXS_TOKEN_SECRET`

Do not put the Supabase service-role key in frontend HTML/JavaScript.

## Supabase
Run `supabase/schema.sql` in the Supabase SQL Editor before using the online database.
**`schema.sql` is the only file a new project needs** - every dated migration in `supabase/` is already merged into its end (safe to re-run). The dated files are kept only as history for projects that ran them one by one; do not run them again.

Supabase is storage/database only. Admin remains the control panel and source of business configuration.

## Security setup (required)
- `MAXS_TOKEN_SECRET` must be a random string of 24+ characters (e.g. `openssl rand -hex 32`).
  If it is missing on Vercel, logins are disabled on purpose (no public default secret anymore).
- Run the last block of `supabase/schema.sql` (`rate_limits` + `rate_limit_hit`) so rate limiting is shared across instances.
  Until it is run, the old per-instance limiter is used as a fallback.
- Copy `maxs-undersea-bg.jpg` into `public/shared/assets/`.

## Security update (2026-09-30) - see PATCH_NOTES_SECURITY_2026-09-30.md
- Run the RLS + `rate_limit_peek` blocks at the end of `supabase/schema.sql` (first make sure `SUPABASE_SERVICE_ROLE_KEY` on Vercel is the **service_role** key).
- Customer private data now needs the customer token (given on first order / after "verify" with phone + order number + total).
- Deploy from THIS folder only (it is already linked to the Vercel project `maxs-site-ready`):
  1. `node scripts/stamp.js`  -> prints `build: xxxx`
  2. `vercel --prod`
  3. open `https://YOUR-SITE/version.json` -> `build` must be the same value.
  Do not upload files one by one: partial uploads are how old and new code get mixed.

## Customer account access (current behaviour)
Points, discounts and saved data need the account password (login -> 90-day token). Order tracking, autofill hints, complaints, ratings
and push subscriptions still work with the phone number alone (owner decision). Full addresses / second phone are never returned to a
phone-only lookup. See `PATCH_NOTES_ACCOUNT_PASSWORD_2026-09-30.md` (already included in `supabase/schema.sql`).
Note: `PATCH_NOTES_SECURITY_2026-09-30.md` describes the older token-by-order-proof design.

## Ratings, accounts screen, domain
(Already included in `supabase/schema.sql`.) See `PATCH_NOTES_RATINGS_ACCOUNTS_2026-10-01.md` and `DOMAIN_CHECKLIST.md`.
The menu header rating is computed from customers' order ratings (hidden under 5 ratings); it is no longer typed in the admin.


## Storage buckets
- `maxs-media` (public): menu / offer / landing pictures.
- `maxs-private` (private): receipts, review screenshots, complaint media. Served only through 24h signed links (`MAXS_MEDIA_SIGN_SECONDS`, default 86400). See PATCH_NOTES_PRIVATE_MEDIA_2026-10-08.md.
- `maxs-backups` (private): database backups.

## Notes folder
Every `PATCH_NOTES_*.md` (one per change) lives in `docs/`. `README.md` and `DOMAIN_CHECKLIST.md` stay at the project root.
