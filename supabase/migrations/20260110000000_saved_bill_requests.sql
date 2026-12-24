-- Helpr: bookmarks ("saved for later") on bill requests.
--
-- A signed-in user may bookmark a bill request that already exists. The pair
-- (user_id, bill_request_id) is unique, so saving twice never piles up rows.
-- Access is owner-only and enforced by row level security: a user may read,
-- insert and delete only rows whose user_id is their own id. Bookmarks are
-- never readable by another account, and deleting a bill request removes its
-- bookmarks.

create table if not exists public.saved_bill_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bill_request_id uuid not null references public.bill_requests(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint saved_bill_requests_user_bill_key unique (user_id, bill_request_id)
);

create index if not exists saved_bill_requests_user_idx
  on public.saved_bill_requests (user_id, created_at desc);

create index if not exists saved_bill_requests_bill_idx
  on public.saved_bill_requests (bill_request_id);

-- ---------------------------------------------------------------------------
-- Row level security: owner-only
-- ---------------------------------------------------------------------------

alter table public.saved_bill_requests enable row level security;

drop policy if exists "saved_bill_requests read own" on public.saved_bill_requests;
create policy "saved_bill_requests read own"
  on public.saved_bill_requests for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "saved_bill_requests insert own" on public.saved_bill_requests;
create policy "saved_bill_requests insert own"
  on public.saved_bill_requests for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "saved_bill_requests delete own" on public.saved_bill_requests;
create policy "saved_bill_requests delete own"
  on public.saved_bill_requests for delete
  to authenticated
  using (user_id = auth.uid());

revoke all on public.saved_bill_requests from anon;
grant select, insert, delete on public.saved_bill_requests to authenticated;
