# Javed Timesheet

Static GitHub Pages frontend with Supabase Auth, PostgreSQL Row Level Security, protected Edge Functions, and formatted Excel export.

## Website files
- `index.html` — personal monthly timesheet.
- `admin.html` — separate administrator settings page.
- `app.js` — authentication, calendar, KPI calculations, autosave, and exports.
- `styles.css` — responsive navy/white styling and calendar row colors.
- `supabase/migrations/` — database migrations.
- `supabase/functions/` — protected admin functions.

## Important security notes
- The frontend contains only the Supabase project URL and publishable key. A publishable key is designed to be visible in browser code.
- Never put Supabase secret/service-role keys, database passwords, access tokens, or `.env` files in GitHub.
- GitHub Pages is public. Supabase Auth and RLS must protect all timesheet data.
- The `.gitignore` excludes local `node_modules` and `supabase/.temp`.

## Update instructions for the existing Supabase project

The first migration adds `day_status`; the second expands its allowed values. Existing rows are preserved.

1. Open Supabase Dashboard → SQL Editor → New query.
2. If you have NOT already run `202611080001_add_day_status.sql`, run that file first. If you already ran it in the previous setup step, do not run it again.
3. Run `supabase/migrations/202611080002_expand_leave_types.sql`.
4. Confirm the migration reports Success.

The original migration should not be run again on the existing project.

## Deploy the updated admin functions

Deploy the `admin-delete-user` Edge Function from `supabase/functions/admin-delete-user/` to the existing Supabase project. Updating the GitHub Pages files alone does NOT deploy an Edge Function. It supports the newer `SUPABASE_PUBLISHABLE_KEYS` / `SUPABASE_SECRET_KEYS` secrets and the legacy `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` secrets. The function verifies the caller is an active administrator, prevents self-removal and removal of the last active administrator, records an audit event, and permanently deletes the selected Auth account. The database foreign keys cascade that deletion to the profile, role, and timesheet rows.

For example, with the Supabase CLI linked to the project, run:

```sh
supabase functions deploy admin-delete-user
```

After deployment, open Supabase Dashboard → Edge Functions and confirm `admin-delete-user` is listed and deployed. If deployment succeeds but invocation still fails, open Edge Functions → `admin-delete-user` → Logs and check the latest request. The browser error now distinguishes an unreachable function/CORS issue from a function response such as missing server secrets or insufficient admin permissions. The function CORS policy explicitly allows the `x-supabase-api-version` header used by current Supabase clients.

No database migration is needed for this change. Keep all existing Edge Function secrets in Supabase and never add them to this folder or GitHub.

## Publish the updated website

Upload/replace these files in the root of the existing GitHub repository:
- `index.html`
- `admin.html` (new)
- `app.js`
- `styles.css`
- `.gitignore`
- `README.md`
- `supabase/migrations/202611080001_add_day_status.sql` (only if not already run)
- `supabase/migrations/202611080002_expand_leave_types.sql`
- `supabase/functions/admin-export/index.ts`
- `supabase/functions/admin-delete-user/index.ts` (deploy this Edge Function to Supabase)

Do not upload `node_modules`, `.git`, or `supabase/.temp`.

GitHub Pages will redeploy automatically after the commit.

## Included behavior

- Resource is displayed/exported as `Javed`.
- KPI cards show resource, monthly hours against a dynamic target (scheduled working days × 8), public holidays with dates/names, working weekdays against total calendar days, and a leave count with leave dates/types.
- Saturday/Sunday classification takes priority over a holiday.
- Weekday holidays display `Holiday - [holiday name]`.
- Personal, emergency and paternity leave can be selected only on normal working weekdays. Leave days are counted separately and do not reduce the scheduled working-day target.
- Excel exports contain only Date, Resource, Task and Hour, use the website row colors, keep the resource name as Javed, and include a total-hours row at the bottom.
- Admin controls are on `admin.html`; the Admin Settings link is shown only to administrators.
- Each signed-in account loads only its own timesheet, including administrators; administrators can still use the read-only selected-user timesheet viewer.
- Existing invitation, role management, activation/deactivation, and admin export functions remain in the admin page. Admins can permanently remove dormant accounts; removal also deletes that account’s timesheet data.

## Holidays
Admins manage holidays in Admin Settings → Holidays: pick a year, download the template, fill it in and upload it. The upload replaces that year's holidays.

One-time setup: run `supabase/migrations/202612260001_holidays.sql` in the Supabase SQL Editor before publishing the updated website. It creates the table and loads the four 2026 holidays. No Edge Function changes are needed.

## WFO days
The WFO KPI follows the HR cycle: selecting a month counts the 26th of the previous month to the 25th of that month. Other KPIs and Excel exports use the calendar month.

## Password recovery and full-name display (November 2026 update)

- Login pages include a Forgot password link. Supabase sends a recovery email; the user follows the link and sets a new password in the app.
- The recovery redirect uses the current page URL. Ensure Supabase Authentication → URL Configuration → Redirect URLs includes `https://javed217.github.io/javed-timesheet-secure/**`.
- The frontend reads the logged-in user's `profiles.full_name` for the greeting, resource KPI, and own Excel export. Admin exports use each row's profile full name returned by the protected `admin-export` function.
- Existing accounts must have their actual names stored in `public.profiles.full_name`. Update those values in Supabase Table Editor → public → profiles. New invitations already capture Full name in Admin Settings.
- Password recovery emails use the configured Supabase email provider and its sending limits.
