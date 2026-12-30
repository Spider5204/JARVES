# JARVES / WorkVault

A browser-based personal workspace powered by **Supabase**. The site is static HTML/CSS/JavaScript and can be hosted on GitHub Pages; Supabase provides authentication, PostgreSQL and private file storage.

## Features in this starter

- Email/password sign-up, sign-in, sign-out and password-reset email.
- Private folders, documents and spreadsheet records.
- Rich-text document editing (basic browser editor).
- Excel-style spreadsheet editor with worksheet tabs, formula bar, cell selection, row/column insertion, clipboard actions, number formats and CSV/XLSX export.
- Import `.xlsx`, `.xls` and `.csv` files into the in-browser spreadsheet editor; edits save back to private Supabase Storage (legacy `.xls` saves as `.xlsx`).
- File upload, download and in-browser PDF preview.
- Search, favourites, rename and delete.
- Row Level Security: each signed-in account can access only its own records and Storage objects.

## 1. Configure the Supabase project

This repository is preconfigured with the project URL and its **publishable** key in `static/config.js`. Publishable keys are intended for browser use. Never add a Supabase secret/service-role key to this repository.

1. Open the [Supabase Dashboard](https://supabase.com/dashboard) and select project `wndgjqiforcokfgmprzs`.
2. Open **SQL Editor → New query**.
3. Open `supabase/schema.sql` in this repository, copy the entire SQL script, paste it into the editor, and click **Run**. This creates `public.workvault_items`, enables RLS, creates the private `workvault-files` Storage bucket, and adds owner-only policies.
4. In **Authentication → URL Configuration**, set the **Site URL** to the deployed website URL:
   `https://spider5204.github.io/JARVES/`
5. Add that same URL to **Redirect URLs**. If you deploy to a different domain or use a local development URL, add that exact URL too.
6. In **Authentication → Providers → Email**, decide whether email confirmation should be required. With confirmation enabled, new users must click the email verification link before signing in.

The SQL script is safe to re-run for the objects it manages (it replaces its named policies and trigger). Keep the bucket private.

## 2. Deploy the website with GitHub Pages

A workflow is included at `.github/workflows/deploy-pages.yml`.

1. Open the repository **Settings → Pages**.
2. Under **Build and deployment**, choose **GitHub Actions** as the source.
3. Open **Actions** and ensure workflows are allowed for this repository.
4. The `Deploy WorkVault to GitHub Pages` workflow runs on each push to `main`. You can also run it manually from the Actions tab.
5. When the deployment finishes successfully, open:
   `https://spider5204.github.io/JARVES/`

If GitHub Actions reports that Pages is not enabled, finish step 2 and re-run the deployment workflow.

## 3. Run locally

You need Python only to serve the static files locally; Flask is not used.

From the repository root:

```bash
python -m http.server 8000
```

Open `http://localhost:8000`. Add this exact URL to Supabase **Authentication → URL Configuration → Redirect URLs** if you use email confirmation or password reset locally.

## File and data model

- `index.html` — website entry point.
- `static/config.js` — Supabase URL, publishable key and bucket name.
- `static/supabase-app.js` — authentication, database, editor and Storage client.
- `static/supabase-style.css` — responsive interface.
- `supabase/schema.sql` — database table, indexes, RLS and private Storage policies.
- `.github/workflows/deploy-pages.yml` — GitHub Pages deployment.

## Important limitations

- The document editor is a basic rich-text editor. It does not provide full Microsoft Word/DOCX compatibility or DOCX import/export.
- The spreadsheet editor is a simple editable grid with CSV export. Excel formulas and XLSX import/export are not implemented.
- PDF files can be previewed. Other supported uploads are downloaded to the device.
- This version is a personal workspace for separate authenticated accounts, not a shared team drive or collaborative editor.
- Uploads are limited in the UI to 100 MB per file, but the Supabase project/plan may enforce a lower global upload limit.
- The site requires an internet connection to load the Supabase JavaScript library and reach Supabase.
- Take backups of important data. GitHub Pages hosts only the frontend; database rows and uploaded file objects live in Supabase.

## Security notes

- RLS is mandatory; do not disable it on `workvault_items` or `storage.objects`.
- Keep `workvault-files` private.
- Never commit a secret/service-role key or database password.
- Set the correct Supabase Site URL and Redirect URLs before using account verification and password reset.
