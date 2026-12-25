-- Helpr: make sure the identity-check table really exists.
--
-- The earlier migration (20260109000000_user_verification.sql) declares
-- public.user_verifications, but the table was never created in the live
-- database, so the Identity check screen failed with
-- "Could not find the table 'public.user_verifications'".
--
-- This migration is deliberately idempotent: it re-creates the table, the
-- supporting enums, history, document pointers, private bucket, RLS policies
-- and the two server functions on a fresh database, and is a no-op on one
-- where they already exist. Nothing here relaxes an existing rule.

-- ---------------------------------------------------------------------------
-- Supporting enums (created only when missing)
-- ---------------------------------------------------------------------------

do $$
begin
  create type public.verification_status as enum (
    'not_started',
    'submitted',
    'under_review',
    'verified',
    'rejected',
    'expired'
  );
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.verification_document_kind as enum (
    'id_front',
    'id_back',
    'selfie',
    'proof_of_address',
    'other'
  );
exception
  when duplicate_object then null;
end
$$;

-- ---------------------------------------------------------------------------
-- One verification record per account
-- ---------------------------------------------------------------------------

create table if not exists public.user_verifications (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status public.verification_status not null default 'not_started',
  id_type text,
  -- Only the last four characters of the document number are ever kept.
  id_last4 text,
  legal_name text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  decision_note text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Columns the screen reads, added when the table existed in an older shape.
alter table public.user_verifications add column if not exists status public.verification_status not null default 'not_started';
alter table public.user_verifications add column if not exists id_type text;
alter table public.user_verifications add column if not exists id_last4 text;
alter table public.user_verifications add column if not exists legal_name text;
alter table public.user_verifications add column if not exists submitted_at timestamptz;
alter table public.user_verifications add column if not exists reviewed_at timestamptz;
alter table public.user_verifications add column if not exists reviewed_by uuid references auth.users(id) on delete set null;
alter table public.user_verifications add column if not exists decision_note text;
alter table public.user_verifications add column if not exists expires_at timestamptz;
alter table public.user_verifications add column if not exists created_at timestamptz not null default now();
alter table public.user_verifications add column if not exists updated_at timestamptz not null default now();

do $$
begin
  alter table public.user_verifications
    add constraint user_verifications_id_type_check
    check (id_type is null or id_type in ('nin', 'bvn', 'passport', 'drivers_license'));
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  alter table public.user_verifications
    add constraint user_verifications_id_last4_check
    check (id_last4 is null or id_last4 ~ '^[A-Za-z0-9]{4}$');
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  alter table public.user_verifications
    add constraint user_verifications_legal_name_check
    check (legal_name is null or length(trim(legal_name)) between 2 and 160);
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  alter table public.user_verifications
    add constraint user_verifications_submitted_has_timestamp
    check (status = 'not_started' or submitted_at is not null);
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  alter table public.user_verifications
    add constraint user_verifications_decided_has_review
    check (status not in ('verified', 'rejected') or reviewed_at is not null);
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  alter table public.user_verifications
    add constraint user_verifications_rejected_has_reason
    check (status <> 'rejected' or length(trim(coalesce(decision_note, ''))) > 0);
exception
  when duplicate_object then null;
end
$$;

create index if not exists user_verifications_status_idx
  on public.user_verifications (status);

drop trigger if exists user_verifications_touch_updated_at on public.user_verifications;
create trigger user_verifications_touch_updated_at
  before update on public.user_verifications
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- State machine: the user may only submit or resubmit; the platform decides
-- ---------------------------------------------------------------------------

create or replace function public.guard_user_verification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('not_started', 'submitted') then
      raise exception 'An identity check must start as not started or submitted.';
    end if;
    if new.reviewed_at is not null or new.reviewed_by is not null or new.decision_note is not null then
      raise exception 'A new identity check cannot start with a decision.';
    end if;
    if new.status = 'submitted' and new.submitted_at is null then
      new.submitted_at := now();
    end if;
    return new;
  end if;

  if new.user_id is distinct from old.user_id then
    raise exception 'An identity check cannot be moved to another account.';
  end if;

  if not public.is_admin() then
    if new.status is distinct from old.status then
      if not (old.status in ('not_started', 'rejected', 'expired') and new.status = 'submitted') then
        raise exception 'Only the platform may verify, reject or expire an identity check.';
      end if;
      new.reviewed_at := null;
      new.reviewed_by := null;
      new.decision_note := null;
      new.expires_at := null;
    else
      if new.reviewed_at is distinct from old.reviewed_at
         or new.reviewed_by is distinct from old.reviewed_by
         or new.decision_note is distinct from old.decision_note
         or new.expires_at is distinct from old.expires_at then
        raise exception 'Only the platform may record a verification decision.';
      end if;
    end if;

    if old.status = 'verified' and (
         new.id_type is distinct from old.id_type
         or new.id_last4 is distinct from old.id_last4
         or new.legal_name is distinct from old.legal_name) then
      raise exception 'A verified identity cannot be edited.';
    end if;
  end if;

  if new.status = 'submitted' and new.status is distinct from old.status then
    new.submitted_at := coalesce(new.submitted_at, now());
  end if;

  if new.status in ('verified', 'rejected') and new.reviewed_at is null then
    new.reviewed_at := now();
    new.reviewed_by := coalesce(new.reviewed_by, auth.uid());
  end if;

  return new;
end;
$$;

drop trigger if exists user_verifications_guard_transition on public.user_verifications;
create trigger user_verifications_guard_transition
  before insert or update on public.user_verifications
  for each row execute function public.guard_user_verification();

-- ---------------------------------------------------------------------------
-- Append-only verification history
-- ---------------------------------------------------------------------------

create table if not exists public.user_verification_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  from_status public.verification_status,
  to_status public.verification_status not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null default 'system'
    check (actor_role in ('user', 'admin', 'moderator', 'system')),
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists user_verification_events_user_idx
  on public.user_verification_events (user_id, created_at desc);

create or replace function public.freeze_verification_history()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Verification history is append-only.';
end;
$$;

drop trigger if exists user_verification_events_freeze on public.user_verification_events;
create trigger user_verification_events_freeze
  before update or delete on public.user_verification_events
  for each row execute function public.freeze_verification_history();

create or replace function public.log_user_verification_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  acting_role text := case
    when public.is_admin() then 'admin'
    when auth.uid() is not null then 'user'
    else 'system'
  end;
begin
  if tg_op = 'INSERT' then
    insert into public.user_verification_events
      (user_id, from_status, to_status, actor_id, actor_role, details)
    values
      (new.user_id, null, new.status, auth.uid(), acting_role,
       jsonb_build_object('id_type', new.id_type));
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.user_verification_events
      (user_id, from_status, to_status, actor_id, actor_role, reason, details)
    values
      (new.user_id, old.status, new.status, auth.uid(), acting_role, new.decision_note,
       jsonb_build_object('id_type', new.id_type, 'expires_at', new.expires_at));
  end if;

  return new;
end;
$$;

drop trigger if exists user_verifications_log_event on public.user_verifications;
create trigger user_verifications_log_event
  after insert or update on public.user_verifications
  for each row execute function public.log_user_verification_event();

-- ---------------------------------------------------------------------------
-- Identity documents: pointers into the private bucket, never public URLs
-- ---------------------------------------------------------------------------

create table if not exists public.user_verification_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null unique check (length(trim(storage_path)) between 3 and 400),
  kind public.verification_document_kind not null default 'id_front',
  mime_type text check (mime_type is null or mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes bigint check (size_bytes is null or (size_bytes > 0 and size_bytes <= 10485760)),
  created_at timestamptz not null default now()
);

create index if not exists user_verification_documents_user_idx
  on public.user_verification_documents (user_id, created_at);

create or replace function public.guard_verification_document()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  owner uuid := new.user_id;
begin
  if owner is null or owner <> auth.uid() then
    if not public.is_admin() then
      raise exception 'Only the account owner or an administrator may attach identity documents.';
    end if;
  end if;

  if position('/' || owner::text || '/', '/' || new.storage_path) = 0
     or position(new.storage_path, owner::text || '/') <> 1 then
    raise exception 'Identity documents must be stored in the account''s own folder.';
  end if;

  return new;
end;
$$;

drop trigger if exists user_verification_documents_guard on public.user_verification_documents;
create trigger user_verification_documents_guard
  before insert on public.user_verification_documents
  for each row execute function public.guard_verification_document();

create or replace function public.freeze_verification_document()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Identity documents cannot be changed once uploaded.';
end;
$$;

drop trigger if exists user_verification_documents_freeze on public.user_verification_documents;
create trigger user_verification_documents_freeze
  before update on public.user_verification_documents
  for each row execute function public.freeze_verification_document();

-- ---------------------------------------------------------------------------
-- Row level security: the owner sees and submits their own record; an
-- administrator (is_admin) sees every record.
-- ---------------------------------------------------------------------------

alter table public.user_verifications enable row level security;
alter table public.user_verification_events enable row level security;
alter table public.user_verification_documents enable row level security;

drop policy if exists "user_verifications read own or admin" on public.user_verifications;
create policy "user_verifications read own or admin"
  on public.user_verifications for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "user_verifications insert own" on public.user_verifications;
create policy "user_verifications insert own"
  on public.user_verifications for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and status in ('not_started', 'submitted')
    and not exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.suspended_at is not null
    )
  );

drop policy if exists "user_verifications update own or admin" on public.user_verifications;
create policy "user_verifications update own or admin"
  on public.user_verifications for update
  to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

drop policy if exists "user_verification_events read own or admin" on public.user_verification_events;
create policy "user_verification_events read own or admin"
  on public.user_verification_events for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "user_verification_documents read own or admin" on public.user_verification_documents;
create policy "user_verification_documents read own or admin"
  on public.user_verification_documents for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "user_verification_documents insert own or admin" on public.user_verification_documents;
create policy "user_verification_documents insert own or admin"
  on public.user_verification_documents for insert
  to authenticated
  with check (user_id = auth.uid() or public.is_admin());

-- Table privileges: history is written by triggers only, and nothing here can
-- be deleted by a signed-in client.
revoke all on public.user_verifications from anon;
revoke delete on public.user_verifications from authenticated;
grant select, insert, update on public.user_verifications to authenticated;

revoke all on public.user_verification_events from anon;
revoke insert, update, delete on public.user_verification_events from authenticated;
grant select on public.user_verification_events to authenticated;

revoke all on public.user_verification_documents from anon;
revoke update, delete on public.user_verification_documents from authenticated;
grant select, insert on public.user_verification_documents to authenticated;

-- ---------------------------------------------------------------------------
-- Private bucket for identity documents
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'identity-documents',
  'identity-documents',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "identity documents upload own folder" on storage.objects;
create policy "identity documents upload own folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'identity-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "identity documents read own folder or admin" on storage.objects;
create policy "identity documents read own folder or admin"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'identity-documents'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

-- ---------------------------------------------------------------------------
-- Account holder submits (or resubmits) an identity check
-- ---------------------------------------------------------------------------

create or replace function public.submit_identity_verification(
  p_id_type text,
  p_id_last4 text,
  p_legal_name text default null
)
returns public.user_verifications
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_type text := lower(trim(coalesce(p_id_type, '')));
  v_last4 text := upper(trim(coalesce(p_id_last4, '')));
  v_name text := nullif(trim(coalesce(p_legal_name, '')), '');
  existing public.user_verifications;
  saved public.user_verifications;
begin
  if v_user is null then
    raise exception 'Sign in to submit an identity check.';
  end if;

  if exists (
    select 1 from public.profiles p where p.id = v_user and p.suspended_at is not null
  ) then
    raise exception 'This account is suspended and cannot start a verification.';
  end if;

  if v_type not in ('nin', 'bvn', 'passport', 'drivers_license') then
    raise exception 'Choose the type of identity document you are providing.';
  end if;

  if v_last4 !~ '^[A-Za-z0-9]{4}$' then
    raise exception 'Enter the last four characters of the document number only.';
  end if;

  select * into existing from public.user_verifications where user_id = v_user for update;

  if found then
    if existing.status in ('submitted', 'under_review') then
      raise exception 'Your identity check is already with our team for review.';
    end if;
    if existing.status = 'verified' then
      raise exception 'Your identity is already verified.';
    end if;

    update public.user_verifications
       set status = 'submitted',
           id_type = v_type,
           id_last4 = v_last4,
           legal_name = coalesce(v_name, legal_name),
           submitted_at = now()
     where user_id = v_user
     returning * into saved;
  else
    insert into public.user_verifications
      (user_id, status, id_type, id_last4, legal_name, submitted_at)
    values
      (v_user, 'submitted', v_type, v_last4, v_name, now())
    returning * into saved;
  end if;

  return saved;
end;
$$;

revoke all on function public.submit_identity_verification(text, text, text) from public;
revoke all on function public.submit_identity_verification(text, text, text) from anon;
grant execute on function public.submit_identity_verification(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Administrator decision, with a recorded reason and audit trail
-- ---------------------------------------------------------------------------

create or replace function public.review_user_verification(
  target uuid,
  decision public.verification_status,
  note text default null,
  valid_until timestamptz default null
)
returns public.user_verifications
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_note text := nullif(trim(coalesce(note, '')), '');
  current_row public.user_verifications;
  updated_row public.user_verifications;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator may review an identity check.';
  end if;

  if decision not in ('under_review', 'verified', 'rejected', 'expired') then
    raise exception 'A verification decision must be review, verified, rejected or expired.';
  end if;

  select * into current_row from public.user_verifications where user_id = target for update;
  if not found then
    raise exception 'Identity check not found.';
  end if;

  if decision in ('verified', 'rejected') and current_row.status not in ('submitted', 'under_review') then
    raise exception 'Only a submitted identity check can be verified or rejected.';
  end if;

  if decision = 'rejected' and clean_note is null then
    raise exception 'A rejection needs a recorded reason.';
  end if;

  update public.user_verifications
     set status = decision,
         decision_note = case when decision in ('rejected', 'expired', 'verified') then clean_note else decision_note end,
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         expires_at = case when decision = 'verified' then valid_until else expires_at end
   where user_id = target
   returning * into updated_row;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'user_verification.' || decision::text,
    'user_verifications',
    target,
    clean_note,
    jsonb_build_object(
      'id_type', updated_row.id_type,
      'id_last4', updated_row.id_last4,
      'expires_at', updated_row.expires_at
    )
  );

  return updated_row;
end;
$$;

revoke all on function public.review_user_verification(uuid, public.verification_status, text, timestamptz) from public;
revoke all on function public.review_user_verification(uuid, public.verification_status, text, timestamptz) from anon;
grant execute on function public.review_user_verification(uuid, public.verification_status, text, timestamptz) to authenticated;
