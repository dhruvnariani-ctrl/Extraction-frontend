# Pagewise Chunk Studio — React frontend

React + TypeScript + Vite frontend for the Pagewise review application. It includes Google sign-in through Supabase Auth, private per-user document workspaces, chunk search/filtering, editing, acceptance, evidence viewing, exports, upload/job polling, and an admin user-role screen.

> This is the frontend project plus its integration contract. It does not replace the Pagewise extraction engine or provide a production backend. The FastAPI backend must enforce ownership and roles on every request. Hiding controls in React is not an authorization boundary.

## 1. Requirements

- Node.js 20 LTS or newer
- npm
- A Supabase project
- A FastAPI backend deployed on Render (or running locally)

## 2. Run locally

```powershell
cd pagewise-review-frontend
Copy-Item .env.example .env.local
notepad .env.local
npm install
npm run dev
```

Set these values in `.env.local`:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY
VITE_API_URL=http://127.0.0.1:8000
```

Open the URL printed by Vite, normally `http://localhost:5173`.

## 3. Configure Google authentication

1. Create/open a project at https://supabase.com.
2. In Supabase Dashboard → Authentication → Providers → Google, enable Google.
3. Create OAuth credentials in Google Cloud Console. Configure the Google OAuth consent screen and add the Supabase callback URL shown in the Supabase provider setup (usually `https://<project-ref>.supabase.co/auth/v1/callback`) as an authorized redirect URI in Google.
4. Paste the Google Client ID and Client Secret into Supabase's Google provider settings.
5. In Supabase → Authentication → URL Configuration, set the Site URL to your local frontend during local development, and add redirect URLs:
   - `http://localhost:5173`
   - `http://127.0.0.1:5173`
   - your eventual Vercel production URL
6. Never put the Google client secret or Supabase service-role key in `.env.local` or frontend code.

## 4. Backend contract

The frontend sends the Supabase access token as `Authorization: Bearer <token>` on every API request. The backend must validate the token (JWT signature/issuer/audience/expiry) and derive the user ID from its `sub` claim. Do not trust a user ID, email, role, or document owner supplied by the browser.

Required endpoints:

| Method | Endpoint | Expected result |
|---|---|---|
| GET | `/api/me` | `{ id, email, role }` |
| GET | `/api/documents` | `[{ name, ... }]` or `{ items: [...] }` |
| GET | `/api/items` | Chunk list or `{ items: [...] }`; only caller's chunks |
| POST | `/api/uploads` | Multipart `file`; returns `{ job_id, message }` |
| GET | `/api/jobs/{id}` | `{ id, status, progress?, error? }` |
| POST | `/api/edit` | `{ doc, key, body, note? }` |
| POST | `/api/accept` | `{ doc, key, note? }` |
| GET | `/api/source?doc=...` | Original file bytes for caller's document |
| GET | `/api/export?doc=...` | JSON file for caller's selected document |
| GET | `/api/export?reviewed=1` | JSON file containing caller's accepted chunks |
| GET | `/api/admin/users` | Admin only; list profiles |
| POST | `/api/admin/users/role` | Admin only; `{ user_id, role: "user" | "admin" }` |

`/api/items` chunk fields used by the UI: `doc`, `key`, `kind`, `validation_status`, `review_status`, `reasons`, `location`, `section`, `text`, `original_text`, `decision`, `history`, `element_ids`, `evidence`, `source_type`, `has_original`.

Evidence can be an absolute signed URL or a backend-relative path. If relative, the frontend prefixes `VITE_API_URL`.

### Backend authorization requirements (critical)

- Every document, chunk, upload, job, source, evidence and export query must be scoped to the authenticated user's `sub` / owner ID.
- A user must not be able to access another user's resource by changing a document name, chunk key, job ID or URL.
- Admin endpoints must require a server-side `admin` role lookup.
- Do not accept `role: "admin"` from a request body or local storage.
- Use a database transaction for edit/accept and record actor ID from verified JWT.
- Restrict CORS to your Vercel production domain and local development origins.
- Validate file extension, MIME type and 100 MB maximum on the server too.
- Keep Supabase service-role credentials only on the backend.
- Use private storage buckets and short-lived signed URLs.

## 5. First admin bootstrap

Do not make the first admin based only on a frontend email check. In the backend deployment, configure a server-side bootstrap allowlist, for example `PAGEWISE_BOOTSTRAP_ADMIN_EMAILS=you@company.com`. On a verified first login, the backend should create/upsert the user's profile and assign `admin` only if the verified JWT email exactly matches that server-side allowlist. Remove/disable bootstrap promotion after confirming the first admin. That admin can then grant/revoke admin access through the protected admin endpoint.

The backend should also prevent removing/demoting the last active admin.

## 6. Deploy frontend to Vercel

1. Push this folder to a Git repository.
2. In Vercel, import the repository.
3. Framework preset: Vite.
4. Root directory: `pagewise-review-frontend` if this is inside a monorepo; otherwise `.`.
5. Add environment variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_API_URL` (your Render API URL)
6. Deploy.
7. Add the Vercel production URL to Supabase Auth → URL Configuration → Redirect URLs.
8. Add the Vercel domain to the backend's CORS allowlist.

## 7. Local backend URL

If FastAPI runs locally on port 8000, use `VITE_API_URL=http://127.0.0.1:8000`. Start the backend separately. The old `review_app.py` server on port 8765 is not a FastAPI API server and does not implement Google auth or ownership isolation; this frontend cannot securely use it as-is.

## 8. Build check

```powershell
npm run build
```

## Notes

- The UI supports document library, review queue, status/kind filters, search, accepted chunk inclusion, edit, accept, review notes, validation reasons, evidence links, history, upload and exports.
- The detail panel includes an authenticated “Open original document” action. The backend `/api/source?doc=...` must stream the original file with its correct MIME type after checking ownership. Browser-native PDF/image preview is supported; DOCX/XLSX/PPTX may download unless the backend supplies a rendered preview.
- For large file uploads, direct multipart upload through FastAPI is the simplest initial integration. For 100 MB files and production scale, prefer a signed/resumable upload to private object storage, then queue extraction.
