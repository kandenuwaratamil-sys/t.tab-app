# Timetable Management System — Google Apps Script Deployment

This package combines the supplied login page with the existing timetable dashboard and connects it to the Google Spreadsheet configured in `Code.gs`.

## Important hosting change

This version is designed to run as a **Google Apps Script HTML Service web app**. The live application must be opened from the Apps Script deployment URL ending in `/exec`.

It uses `google.script.run` for authenticated client-to-server calls. It will **not run as a working app from GitHub Pages or by opening `Index.html` directly**. Keep GitHub as the source-code backup. If GitHub Pages must remain the live host, use a separate backend/authentication service such as Firebase or Supabase instead.

## Files to create in the Apps Script project

Create these four files with the exact names:

1. `Code.gs` — paste the contents of `Code.gs`.
2. `Index.html` — create an HTML file named `Index` and paste `Index.html`.
3. `Styles.html` — create an HTML file named `Styles` and paste `Styles.html`.
4. `Client.html` — create an HTML file named `Client` and paste `Client.html`.

The plain `app.js` and `styles.css` files are included as readable source copies. Apps Script uses `Client.html` and `Styles.html` for the live app.

## Installation

1. Open the configured Google Spreadsheet:
   `https://docs.google.com/spreadsheets/d/1oR9XzAe4OUxKR-VPkP_BKYIfG2cHuGabEx_V19gGcAc/edit`
2. Select **Extensions → Apps Script**.
3. Replace the existing `Code.gs` with this package's `Code.gs`.
4. Add the three HTML files (`Index`, `Styles`, `Client`) and paste the matching file contents.
5. Save the Apps Script project.
6. In the function selector, choose `setupSheets` and click **Run**.
7. Approve the Google Sheets permissions.
8. Open the Apps Script execution log and copy the one-time temporary administrator password. The initial username is `admin`.
9. If the temporary password was missed, run `resetAdminPasswordFromEditor` from the Apps Script editor and enter a new temporary password.
10. Deploy using **Deploy → New deployment → Web app**:
    - Execute as: **Me**
    - Who has access: preferably **Anyone within your school Google Workspace domain** if available; otherwise select **Anyone** only if you accept that the login page itself is public.
11. Open the deployment URL ending in `/exec`.
12. Sign in as `admin` with the temporary password. The system forces the administrator to set a new password.

If you already have an Apps Script deployment, edit that deployment and select **New version**. The old JSON API code is replaced by the HTML Service app, so the browser should use the new app served from `/exec`.

## User setup

1. Sign in as Administrator.
2. Add the teacher profiles first in **Teachers**.
3. Open **User Accounts → Create User Account**.
4. Create a Principal account, or create a Teacher account and link it to the matching teacher profile.
5. Give the user their temporary password. They must change it at first sign-in.

The application supports these roles:

- **Administrator:** full timetable and school-data management, plus user-account management.
- **Principal:** read-only access to all class and teacher timetables, with print/export.
- **Teacher:** read-only access to their own timetable only.

The server checks permissions as well as the user interface. Teacher data is filtered on the server, and only an Administrator can save the central timetable data or manage user accounts.

## Existing browser data migration

The old application stored data in each browser's Local Storage. After the new Administrator signs in, if the Google Sheet is empty and that same browser contains old timetable data, the app offers a one-time import.

The import is blocked if the central spreadsheet already contains timetable data, settings, activity logs, or a non-zero revision. This prevents an old browser copy from overwriting existing online records.

## Spreadsheet tabs

The setup function creates missing tabs and adds missing columns without clearing existing rows:

- `Classes`
- `Subjects` (includes the `limits` field)
- `Teachers`
- `Timetables`
- `Settings`
- `ActivityLog`
- `Users`
- `DataMeta`

Do not manually delete or rename these tabs. Back up the spreadsheet before making manual structural changes.

## Security and operational notes

- The app uses salted PBKDF2-HMAC-SHA256 password hashes (60,000 iterations), not plaintext passwords.
- User sessions are stored in Apps Script CacheService for up to six hours. Google documents that cache entries may be evicted earlier, so a user may occasionally need to sign in again.
- The Remember Me option stores the session token in that browser's local storage. Use it only on trusted devices.
- The spreadsheet should not be shared with teachers or principals. The Apps Script runs as the owner and returns only the data each role is allowed to see.
- If possible, restrict deployment access to the school's Google Workspace domain.
- This is a small-school Apps Script implementation, not a substitute for a dedicated identity provider or a formal security review for highly sensitive records.

## Validation status

The supplied HTML, CSS, client JavaScript, and Apps Script source were checked for:
- JavaScript syntax errors;
- duplicate HTML IDs;
- JavaScript DOM references missing from the HTML;
- inline HTML handlers without matching JavaScript functions;
- CSS parse errors.

These static checks passed. The project has **not** been run against your live Google Sheet or deployed in your Google account from this environment. Run `setupSheets`, deploy it, and test Administrator, Principal, and Teacher logins before using it with school data.
