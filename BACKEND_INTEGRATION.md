# Backend integration checklist

The React application expects a FastAPI service. The legacy `pagewise.review_app` is a local `ThreadingHTTPServer` that serves an embedded HTML page and stores review state on disk. It is not a safe multi-user backend. Keep the extraction package, but put a new API/auth/persistence layer in front of it.

## Identity and roles

1. Verify Supabase JWT using the project's JWKS (or supported Supabase JWT verification library); validate signature, issuer, audience and expiry.
2. Extract `sub` and verified `email` from the token.
3. Upsert `profiles(id, email, role)` server-side.
4. Assign initial admin only when email is in server-side `PAGEWISE_BOOTSTRAP_ADMIN_EMAILS`.
5. For all routes, derive owner from verified identity. Never take owner_id from client JSON.
6. Admin routes query the profile role in PostgreSQL; do not trust JWT user metadata for role.
7. Protect last-admin invariant when changing roles.

## Suggested Supabase SQL

Run in Supabase SQL Editor (adapt naming to existing schema):

```sql
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  role text not null default 'user' check (role in ('user','admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  filename text not null,
  storage_path text not null,
  status text not null default 'uploaded',
  created_at timestamptz not null default now()
);

create table if not exists public.extraction_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  status text not null default 'queued',
  progress integer not null default 0 check (progress between 0 and 100),
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create table if not exists public.chunks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  chunk_key text not null,
  content jsonb not null,
  review_status text,
  decision text,
  updated_at timestamptz not null default now(),
  unique(document_id, chunk_key)
);

create table if not exists public.review_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  chunk_key text not null,
  action text not null check (action in ('EDIT','ACCEPT')),
  body text,
  note text,
  actor_id uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.documents enable row level security;
alter table public.extraction_jobs enable row level security;
alter table public.chunks enable row level security;
alter table public.review_events enable row level security;

create policy "users read own profile" on public.profiles
  for select to authenticated using (id = auth.uid());
create policy "users read own documents" on public.documents
  for select to authenticated using (owner_id = auth.uid());
create policy "users read own jobs" on public.extraction_jobs
  for select to authenticated using (owner_id = auth.uid());
create policy "users read own chunks" on public.chunks
  for select to authenticated using (owner_id = auth.uid());
create policy "users read own review events" on public.review_events
  for select to authenticated using (owner_id = auth.uid());
```

The FastAPI service may use a server-only database connection or Supabase service role after verifying the caller and explicitly adding owner predicates. If using service role, RLS is bypassed, so owner filtering in API code is mandatory. Do not expose service-role key to React.

Storage buckets should be private. Store originals and generated evidence under owner/document prefixes such as `{owner_id}/{document_id}/...`. The backend should issue signed URLs only after checking ownership.

- `GET /api/source?doc=...` streams the original file after checking ownership.
- `GET /api/export?...` returns only the authenticated caller's selected or accepted chunks.
- `GET /api/admin/users` and `POST /api/admin/users/role` require an admin role checked from the server-side `profiles` table.

## Job processing

- `/api/uploads` validates and stores the source, creates a document and job owned by the caller, then returns promptly.
- A Render background worker claims queued jobs with a transaction (`FOR UPDATE SKIP LOCKED`), downloads source to a temporary work directory, runs existing `pagewise.pipeline.process_file`, uploads output assets, persists chunks, then marks job complete.
- Worker retries must be idempotent. Use unique `(document_id, chunk_key)` and replace/upsert output only for the same document/job.
- Keep extraction in the worker, not the API request process.
