-- Helpr: bill requests and the evidence attached to them.
--
-- A requester describes an essential bill, attaches proof, and submits it. Only
-- an administrator (or moderator) may approve, reject or move a request into a
-- funding state; the requester may only draft, submit, answer a request for more
-- information and cancel their own request.
--
-- Privacy: sensitive fields (contact details, bill reference, account numbers,
-- stored document paths) never leave this table to other users. Public
-- discovery reads the safe `public_bill_requests` view, which carries no
-- contact detail and no evidence.

do $$
begin
  create type public.bill_request_status as enum (
    'draft',
    'submitted',
    'under_review',
    'additional_info_required',
    'approved',
    'rejected',
    'funding_in_progress',
    'fully_funded',
    'payment_processing',
    'bill_settled',
    'closed',
    'cancelled'
  );
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.bill_category as enum (
    'electricity',
    'healthcare',
    'education',
    'water',
    'rent',
    'other'
  );
exception
  when duplicate_object then null;
end
$$;

create table if not exists public.bill_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  -- Name shown on the public card (first name or an approved display name).
  display_name text check (display_name is null or length(trim(display_name)) between 1 and 60),
  category public.bill_category not null,
  -- Everything monetary is an exact integer number of kobo, NGN only.
  amount_kobo bigint not null check (amount_kobo > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  issuer_name text not null check (length(trim(issuer_name)) between 2 and 160),
  -- Private: the bill reference helps an administrator verify with the issuer.
  bill_reference text,
  due_date date,
  -- The dignified explanation shown on the card.
  explanation text not null check (length(trim(explanation)) between 20 and 2000),
  -- Private recipient contact details; never part of the public view.
  recipient_phone text,
  recipient_email text,
  recipient_note text,
  consent_accepted boolean not null default false,
  consent_accepted_at timestamptz,
  status public.bill_request_status not null default 'draft',
  idempotency_key text not null unique default gen_random_uuid()::text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  decision_note text,
  information_request text,
  funded_at timestamptz,
  settled_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bill_requests_submitted_has_timestamp
    check (status = 'draft' or submitted_at is not null),
  constraint bill_requests_settled_has_timestamp
    check (status <> 'bill_settled' or settled_at is not null)
);

create index if not exists bill_requests_requester_idx
  on public.bill_requests (requester_id, created_at desc);

create index if not exists bill_requests_status_idx
  on public.bill_requests (status, created_at desc);

create index if not exists bill_requests_category_idx
  on public.bill_requests (category) where status in ('approved', 'funding_in_progress');

drop trigger if exists bill_requests_touch_updated_at on public.bill_requests;
create trigger bill_requests_touch_updated_at
  before update on public.bill_requests
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- State machine: only an administrator approves, rejects or advances funding;
-- the requester may only submit, resubmit after a query, and cancel early.
-- ---------------------------------------------------------------------------

create or replace function public.guard_bill_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_owner boolean := (new.requester_id = auth.uid());
  editable_states public.bill_request_status[] := array['draft', 'additional_info_required']::public.bill_request_status[];
begin
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'submitted') then
      raise exception 'A bill request must start as a draft or a submission.';
    end if;
    if new.status = 'submitted' and new.submitted_at is null then
      new.submitted_at := now();
    end if;
    if new.consent_accepted and new.consent_accepted_at is null then
      new.consent_accepted_at := now();
    end if;
    return new;
  end if;

  -- A request never changes hands.
  if new.requester_id is distinct from old.requester_id then
    raise exception 'A bill request cannot be moved to another account.';
  end if;

  if new.idempotency_key is distinct from old.idempotency_key
     or new.created_at is distinct from old.created_at
     or new.currency is distinct from old.currency then
    raise exception 'A bill request reference cannot be rewritten.';
  end if;

  -- The amount may only be corrected while the request is still editable.
  if new.amount_kobo is distinct from old.amount_kobo
     and old.status <> all (editable_states) then
    raise exception 'The amount of a submitted bill request cannot be changed.';
  end if;

  -- Once an administrator has settled the bill, the record is history.
  if old.status in ('bill_settled', 'closed', 'cancelled', 'rejected') then
    if new.status is distinct from old.status then
      raise exception 'A closed bill request cannot be reopened.';
    end if;
    if new.amount_kobo is distinct from old.amount_kobo
       or new.explanation is distinct from old.explanation
       or new.issuer_name is distinct from old.issuer_name
       or new.category is distinct from old.category then
      raise exception 'A closed bill request cannot be edited.';
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'draft' and new.status in ('submitted', 'cancelled'))
      or (old.status = 'submitted' and new.status in ('under_review', 'additional_info_required', 'rejected', 'cancelled'))
      or (old.status = 'under_review' and new.status in ('approved', 'rejected', 'additional_info_required', 'cancelled'))
      or (old.status = 'additional_info_required' and new.status in ('submitted', 'under_review', 'rejected', 'cancelled'))
      or (old.status = 'approved' and new.status in ('funding_in_progress', 'fully_funded', 'cancelled'))
      or (old.status = 'funding_in_progress' and new.status in ('fully_funded', 'approved', 'cancelled'))
      or (old.status = 'fully_funded' and new.status in ('payment_processing', 'funding_in_progress', 'cancelled'))
      or (old.status = 'payment_processing' and new.status in ('bill_settled', 'fully_funded'))
      or (old.status = 'bill_settled' and new.status in ('closed'))
      or (old.status = 'rejected' and new.status in ('closed'))
      or (old.status = 'cancelled' and new.status in ('closed'))
    ) then
      raise exception 'Bill request cannot move from % to %.', old.status, new.status;
    end if;

    -- Requester-only moves: submitting and cancelling before review outcome.
    if not public.is_admin() then
      if not is_owner then
        raise exception 'Only the requester or an administrator may change a bill request.';
      end if;
      if not (
        (old.status = 'draft' and new.status in ('submitted', 'cancelled'))
        or (old.status = 'additional_info_required' and new.status = 'submitted')
        or (old.status in ('submitted', 'approved') and new.status = 'cancelled')
        or (old.status = 'funding_in_progress' and new.status = 'cancelled')
      ) then
        raise exception 'Only an administrator may move a bill request to %.', new.status;
      end if;
      -- The requester can never mark their own bill settled or funded.
      if new.status in ('fully_funded', 'payment_processing', 'bill_settled') then
        raise exception 'Only the platform may record funding and settlement.';
      end if;
    end if;

    if new.status = 'submitted' and new.submitted_at is null then
      new.submitted_at := now();
    end if;

    if new.status in ('under_review', 'approved', 'rejected') and new.reviewed_at is null then
      new.reviewed_at := now();
      new.reviewed_by := coalesce(new.reviewed_by, auth.uid());
    end if;

    if new.status in ('approved', 'funding_in_progress', 'fully_funded',
                      'payment_processing', 'bill_settled')
       and not new.consent_accepted then
      raise exception 'A bill request needs the requester''s consent before it is approved.';
    end if;

    if new.status = 'fully_funded' and new.funded_at is null then
      new.funded_at := now();
    end if;

    if new.status = 'bill_settled' and new.settled_at is null then
      new.settled_at := now();
    end if;

    if new.status in ('closed', 'cancelled', 'rejected') and new.closed_at is null then
      new.closed_at := now();
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists bill_requests_guard_transition on public.bill_requests;
create trigger bill_requests_guard_transition
  before insert or update on public.bill_requests
  for each row execute function public.guard_bill_request();

-- ---------------------------------------------------------------------------
-- Append-only history of every status change on a request
-- ---------------------------------------------------------------------------

create table if not exists public.bill_request_events (
  id uuid primary key default gen_random_uuid(),
  bill_request_id uuid not null references public.bill_requests(id) on delete cascade,
  from_status public.bill_request_status,
  to_status public.bill_request_status not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null default 'system'
    check (actor_role in ('requester', 'admin', 'moderator', 'system')),
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists bill_request_events_request_idx
  on public.bill_request_events (bill_request_id, created_at desc);

create or replace function public.log_bill_request_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  acting_role text := case
    when public.is_admin() then 'admin'
    when auth.uid() is not null then 'requester'
    else 'system'
  end;
begin
  if tg_op = 'INSERT' then
    insert into public.bill_request_events
      (bill_request_id, from_status, to_status, actor_id, actor_role, details)
    values
      (new.id, null, new.status, auth.uid(), acting_role,
       jsonb_build_object('category', new.category, 'amount_kobo', new.amount_kobo));
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.bill_request_events
      (bill_request_id, from_status, to_status, actor_id, actor_role, reason, details)
    values
      (new.id, old.status, new.status, auth.uid(), acting_role,
       coalesce(new.decision_note, new.information_request),
       jsonb_build_object('category', new.category, 'amount_kobo', new.amount_kobo));
  end if;

  return new;
end;
$$;

drop trigger if exists bill_requests_log_event on public.bill_requests;
create trigger bill_requests_log_event
  after insert or update on public.bill_requests
  for each row execute function public.log_bill_request_event();

create or replace function public.freeze_bill_history()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Bill request history is append-only.';
end;
$$;

drop trigger if exists bill_request_events_freeze on public.bill_request_events;
create trigger bill_request_events_freeze
  before update or delete on public.bill_request_events
  for each row execute function public.freeze_bill_history();

-- ---------------------------------------------------------------------------
-- Bill documents: pointers to private storage objects, never public URLs
-- ---------------------------------------------------------------------------

create table if not exists public.bill_documents (
  id uuid primary key default gen_random_uuid(),
  bill_request_id uuid not null references public.bill_requests(id) on delete cascade,
  uploaded_by uuid references auth.users(id) on delete set null,
  -- Path inside the private `bill-evidence` bucket, scoped to the owner's folder.
  storage_path text not null unique check (length(trim(storage_path)) between 3 and 400),
  kind text not null default 'bill' check (kind in ('bill', 'invoice', 'verification', 'other')),
  mime_type text check (mime_type is null or mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes bigint check (size_bytes is null or (size_bytes > 0 and size_bytes <= 10485760)),
  note text,
  created_at timestamptz not null default now()
);

create index if not exists bill_documents_request_idx
  on public.bill_documents (bill_request_id, created_at);

-- Evidence is only added while the request can still change.
create or replace function public.guard_bill_document()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  owner uuid;
  request_status public.bill_request_status;
begin
  select b.requester_id, b.status into owner, request_status
    from public.bill_requests b where b.id = new.bill_request_id;

  if owner is null then
    raise exception 'Bill request not found.';
  end if;

  if not public.is_admin() and owner <> auth.uid() then
    raise exception 'Only the requester or an administrator may attach evidence.';
  end if;

  if not public.is_admin()
     and request_status not in ('draft', 'additional_info_required') then
    raise exception 'Evidence cannot be added after the request has been submitted.';
  end if;

  -- The path must live inside the requester's own folder so one account can
  -- never point at another account's uploaded file.
  if position('/' || owner::text || '/' in new.storage_path) = 0 then
    raise exception 'Evidence must be stored in the requester''s own folder.';
  end if;

  if new.uploaded_by is null then
    new.uploaded_by := auth.uid();
  end if;

  return new;
end;
$$;

drop trigger if exists bill_documents_guard_insert on public.bill_documents;
create trigger bill_documents_guard_insert
  before insert on public.bill_documents
  for each row execute function public.guard_bill_document();

-- ---------------------------------------------------------------------------
-- Administrator decisions with a recorded reason and audit trail
-- ---------------------------------------------------------------------------

create or replace function public.review_bill_request(
  target uuid,
  decision public.bill_request_status,
  note text default null
)
returns public.bill_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_row public.bill_requests;
  clean_note text := nullif(trim(coalesce(note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only an administrator may review a bill request.';
  end if;

  if decision not in ('under_review', 'additional_info_required', 'approved', 'rejected') then
    raise exception 'A review decision must be review, more information, approval or rejection.';
  end if;

  if decision in ('rejected') and clean_note is null then
    raise exception 'A rejection needs a recorded reason.';
  end if;

  perform 1 from public.bill_requests where id = target for update;
  if not found then
    raise exception 'Bill request not found.';
  end if;

  update public.bill_requests
     set status = decision,
         decision_note = case when decision in ('approved', 'rejected') then clean_note else decision_note end,
         information_request = case when decision = 'additional_info_required' then clean_note else information_request end,
         reviewed_by = auth.uid(),
         reviewed_at = now()
   where id = target
   returning * into updated_row;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'bill_request.' || decision::text,
    'bill_requests',
    target,
    clean_note,
    jsonb_build_object(
      'amount_kobo', updated_row.amount_kobo,
      'category', updated_row.category,
      'requester_id', updated_row.requester_id
    )
  );

  return updated_row;
end;
$$;

revoke all on function public.review_bill_request(uuid, public.bill_request_status, text) from public;
revoke all on function public.review_bill_request(uuid, public.bill_request_status, text) from anon;
grant execute on function public.review_bill_request(uuid, public.bill_request_status, text) to authenticated;

-- Duplicate detection helper for administrators: the same issuer invoice can
-- only ever be funded once. Normalised so spacing and case do not hide a copy.
create or replace function public.find_possible_duplicate_bills(p_bill_reference text, p_issuer text, p_amount_kobo bigint)
returns table (id uuid, requester_id uuid, status public.bill_request_status, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select b.id, b.requester_id, b.status, b.created_at
  from public.bill_requests b
  where lower(regexp_replace(coalesce(b.bill_reference, ''), '\s+', '', 'g'))
        = lower(regexp_replace(coalesce(p_bill_reference, ''), '\s+', '', 'g'))
    and length(trim(coalesce(p_bill_reference, ''))) > 0
    and lower(regexp_replace(b.issuer_name, '\s+', '', 'g'))
        = lower(regexp_replace(coalesce(p_issuer, ''), '\s+', '', 'g'))
    and b.amount_kobo = p_amount_kobo
    and b.status not in ('draft', 'rejected', 'cancelled', 'closed')
  order by b.created_at desc;
$$;

revoke all on function public.find_possible_duplicate_bills(text, text, bigint) from public;
revoke all on function public.find_possible_duplicate_bills(text, text, bigint) from anon;
grant execute on function public.find_possible_duplicate_bills(text, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.bill_requests enable row level security;
alter table public.bill_documents enable row level security;
alter table public.bill_request_events enable row level security;

-- A signed-in user reads and creates only their own requests; admins read all.
create policy "bill_requests read own or admin"
  on public.bill_requests for select
  to authenticated
  using (requester_id = auth.uid() or public.is_admin());

create policy "bill_requests insert own"
  on public.bill_requests for insert
  to authenticated
  with check (
    requester_id = auth.uid()
    and status in ('draft', 'submitted')
    and not exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is not null
    )
  );

create policy "bill_requests admin insert"
  on public.bill_requests for insert
  to authenticated
  with check (public.is_admin());

create policy "bill_requests update own or admin"
  on public.bill_requests for update
  to authenticated
  using (requester_id = auth.uid() or public.is_admin())
  with check (requester_id = auth.uid() or public.is_admin());

-- Documents: the owner and administrators read them. The insert guard trigger
-- enforces ownership and editability.
create policy "bill_documents read own or admin"
  on public.bill_documents for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.bill_requests b
      where b.id = bill_documents.bill_request_id
        and b.requester_id = auth.uid()
    )
  );

create policy "bill_documents insert own or admin"
  on public.bill_documents for insert
  to authenticated
  with check (
    public.is_admin()
    or exists (
      select 1 from public.bill_requests b
      where b.id = bill_documents.bill_request_id
        and b.requester_id = auth.uid()
    )
  );

-- History: readable by the owner and by administrators, written by triggers only.
create policy "bill_request_events read own or admin"
  on public.bill_request_events for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.bill_requests b
      where b.id = bill_request_events.bill_request_id
        and b.requester_id = auth.uid()
    )
  );

-- Table privileges: original requests and their evidence are never deleted by
-- a client, and history rows are written only by the security definer trigger.
revoke all on public.bill_requests from anon;
revoke delete on public.bill_requests from authenticated;
grant select, insert, update on public.bill_requests to authenticated;

revoke all on public.bill_documents from anon;
revoke update, delete on public.bill_documents from authenticated;
grant select, insert on public.bill_documents to authenticated;

revoke all on public.bill_request_events from anon;
revoke insert, update, delete on public.bill_request_events from authenticated;
grant select on public.bill_request_events to authenticated;

-- ---------------------------------------------------------------------------
-- Safe public discovery view: no contact details, no references, no documents
-- ---------------------------------------------------------------------------

create or replace view public.public_bill_requests
with (security_barrier = true) as
  select
    b.id,
    coalesce(nullif(trim(coalesce(b.display_name, '')), ''),
             nullif(trim(coalesce(p.first_name, '')), ''),
             'A neighbour') as display_name,
    p.avatar_url,
    b.category,
    b.amount_kobo,
    b.currency,
    b.issuer_name,
    b.explanation,
    b.due_date,
    b.status,
    b.submitted_at,
    b.created_at,
    b.updated_at
  from public.bill_requests b
  left join public.profiles p on p.id = b.requester_id
  where b.status in ('approved', 'funding_in_progress', 'fully_funded', 'payment_processing');

revoke all on public.public_bill_requests from anon;
grant select on public.public_bill_requests to authenticated;

-- ---------------------------------------------------------------------------
-- Private evidence bucket (images and PDFs only, 10 MB cap)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bill-evidence',
  'bill-evidence',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Uploads must land in the signed-in user's own folder: <user-id>/<file>.
create policy "bill evidence upload own folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'bill-evidence'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "bill evidence read own folder or admin"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'bill-evidence'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );
