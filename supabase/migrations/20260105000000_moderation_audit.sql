-- Helpr: verification, moderation and the administrative audit workflow.
--
-- This module sits between bill submission (20260102) and settlement
-- (20260106). It gives administrators and moderators the tools to verify a bill
-- before it is funded, to freeze a request or an account while something is
-- investigated, and to record every decision with a reason that can be audited
-- later.
--
-- Rules enforced here:
--   * Only an administrator or moderator may open, change or close a case.
--   * A bill on hold disappears from public discovery and cannot take new
--     contributions, but its history is never deleted.
--   * A request with an active hold or an open high-risk case cannot be
--     approved or opened for funding.
--   * Two live requests can never claim the same issuer invoice.
--   * Suspensions and holds are reversible, recorded, and always carry a reason.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

do $$
begin
  create type public.moderation_case_kind as enum (
    'duplicate_bill',
    'suspect_document',
    'impersonation',
    'fraud_signal',
    'issuer_mismatch',
    'requester_abuse',
    'policy_violation',
    'other'
  );
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.moderation_severity as enum ('low', 'medium', 'high', 'critical');
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.moderation_case_status as enum (
    'open',
    'under_review',
    'awaiting_information',
    'escalated',
    'resolved',
    'dismissed'
  );
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.verification_check_status as enum ('pending', 'passed', 'failed', 'not_applicable');
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.moderation_hold_source as enum ('manual', 'case', 'account_suspension');
exception
  when duplicate_object then null;
end
$$;

-- ---------------------------------------------------------------------------
-- Verification checklist: one reviewer-assessed row per bill request check
-- ---------------------------------------------------------------------------

create table if not exists public.verification_checks (
  id uuid primary key default gen_random_uuid(),
  bill_request_id uuid not null references public.bill_requests(id) on delete cascade,
  check_key text not null check (check_key in (
    'requester_identity',
    'bill_matches_evidence',
    'issuer_confirmed',
    'amount_matches_bill',
    'due_date_plausible',
    'duplicate_scan',
    'recipient_contact_reachable',
    'privacy_review',
    'other'
  )),
  status public.verification_check_status not null default 'pending',
  note text check (note is null or length(trim(note)) <= 1000),
  checked_by uuid references auth.users(id) on delete set null,
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint verification_checks_unique_key unique (bill_request_id, check_key)
);

create index if not exists verification_checks_request_idx
  on public.verification_checks (bill_request_id);

drop trigger if exists verification_checks_touch_updated_at on public.verification_checks;
create trigger verification_checks_touch_updated_at
  before update on public.verification_checks
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Moderation cases: flags raised about a bill request or an account
-- ---------------------------------------------------------------------------

create table if not exists public.moderation_cases (
  id uuid primary key default gen_random_uuid(),
  bill_request_id uuid references public.bill_requests(id) on delete cascade,
  subject_user_id uuid references auth.users(id) on delete set null,
  kind public.moderation_case_kind not null,
  severity public.moderation_severity not null default 'medium',
  status public.moderation_case_status not null default 'open',
  summary text not null check (length(trim(summary)) between 10 and 2000),
  details jsonb not null default '{}'::jsonb,
  opened_by uuid references auth.users(id) on delete set null,
  opened_by_role text not null default 'admin'
    check (opened_by_role in ('admin', 'moderator', 'requester', 'donor', 'system')),
  assigned_to uuid references auth.users(id) on delete set null,
  resolution text check (resolution is null or length(trim(resolution)) between 3 and 2000),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint moderation_cases_has_subject
    check (bill_request_id is not null or subject_user_id is not null),
  constraint moderation_cases_closed_has_decision
    check (
      status not in ('resolved', 'dismissed')
      or (resolved_at is not null and resolution is not null)
    )
);

create index if not exists moderation_cases_bill_idx
  on public.moderation_cases (bill_request_id, created_at desc);

create index if not exists moderation_cases_user_idx
  on public.moderation_cases (subject_user_id, created_at desc);

create index if not exists moderation_cases_status_idx
  on public.moderation_cases (status, severity);

-- A member of the public can only raise one live report per bill.
create unique index if not exists moderation_cases_one_live_report_per_reporter
  on public.moderation_cases (bill_request_id, opened_by)
  where opened_by is not null
    and opened_by_role in ('donor', 'requester')
    and status in ('open', 'under_review', 'awaiting_information', 'escalated');

drop trigger if exists moderation_cases_touch_updated_at on public.moderation_cases;
create trigger moderation_cases_touch_updated_at
  before update on public.moderation_cases
  for each row execute function public.touch_updated_at();

-- Case state machine: a case never moves to another subject and closes with a
-- recorded decision.
create or replace function public.guard_moderation_case()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'open' then
      raise exception 'A moderation case must start as open.';
    end if;
    if new.resolved_at is not null or new.resolved_by is not null or new.resolution is not null then
      raise exception 'A new moderation case cannot start resolved.';
    end if;
    if new.opened_by is null then
      new.opened_by := auth.uid();
    end if;
    return new;
  end if;

  if new.bill_request_id is distinct from old.bill_request_id
     or new.subject_user_id is distinct from old.subject_user_id
     or new.kind is distinct from old.kind
     or new.opened_by is distinct from old.opened_by
     or new.opened_by_role is distinct from old.opened_by_role
     or new.created_at is distinct from old.created_at then
    raise exception 'A moderation case cannot be moved or rewritten.';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'open' and new.status in ('under_review', 'awaiting_information', 'escalated', 'resolved', 'dismissed'))
      or (old.status = 'under_review' and new.status in ('awaiting_information', 'escalated', 'resolved', 'dismissed'))
      or (old.status = 'awaiting_information' and new.status in ('under_review', 'escalated', 'resolved', 'dismissed'))
      or (old.status = 'escalated' and new.status in ('under_review', 'resolved', 'dismissed'))
    ) then
      raise exception 'Moderation case cannot move from % to %.', old.status, new.status;
    end if;

    if new.status in ('resolved', 'dismissed') then
      if new.resolution is null or length(trim(new.resolution)) < 3 then
        raise exception 'Closing a moderation case needs a recorded decision.';
      end if;
      new.resolved_by := coalesce(new.resolved_by, auth.uid());
      new.resolved_at := coalesce(new.resolved_at, now());
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists moderation_cases_guard on public.moderation_cases;
create trigger moderation_cases_guard
  before insert or update on public.moderation_cases
  for each row execute function public.guard_moderation_case();

-- ---------------------------------------------------------------------------
-- Append-only case history
-- ---------------------------------------------------------------------------

create table if not exists public.moderation_case_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.moderation_cases(id) on delete cascade,
  from_status public.moderation_case_status,
  to_status public.moderation_case_status not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null default 'system'
    check (actor_role in ('admin', 'moderator', 'requester', 'donor', 'system')),
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists moderation_case_events_case_idx
  on public.moderation_case_events (case_id, created_at desc);

create or replace function public.freeze_moderation_history()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Moderation history is append-only.';
end;
$$;

drop trigger if exists moderation_case_events_freeze on public.moderation_case_events;
create trigger moderation_case_events_freeze
  before update or delete on public.moderation_case_events
  for each row execute function public.freeze_moderation_history();

create or replace function public.log_moderation_case_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  acting_role text := case
    when public.is_admin() then 'admin'
    else coalesce(new.opened_by_role, 'system')
  end;
begin
  if tg_op = 'INSERT' then
    insert into public.moderation_case_events
      (case_id, from_status, to_status, actor_id, actor_role, details)
    values
      (new.id, null, new.status, auth.uid(), acting_role,
       jsonb_build_object(
         'kind', new.kind,
         'severity', new.severity,
         'bill_request_id', new.bill_request_id,
         'subject_user_id', new.subject_user_id
       ));
    return new;
  end if;

  if new.status is distinct from old.status
     or new.severity is distinct from old.severity
     or new.assigned_to is distinct from old.assigned_to then
    insert into public.moderation_case_events
      (case_id, from_status, to_status, actor_id, actor_role, reason, details)
    values
      (new.id, old.status, new.status, auth.uid(), acting_role,
       new.resolution,
       jsonb_build_object(
         'severity', new.severity,
         'assigned_to', new.assigned_to,
         'resolution', new.resolution
       ));
  end if;

  return new;
end;
$$;

drop trigger if exists moderation_cases_log_event on public.moderation_cases;
create trigger moderation_cases_log_event
  after insert or update on public.moderation_cases
  for each row execute function public.log_moderation_case_event();

-- ---------------------------------------------------------------------------
-- Moderation holds: freeze a bill request without deleting anything
-- ---------------------------------------------------------------------------

create table if not exists public.moderation_holds (
  id uuid primary key default gen_random_uuid(),
  bill_request_id uuid not null references public.bill_requests(id) on delete cascade,
  case_id uuid references public.moderation_cases(id) on delete set null,
  source public.moderation_hold_source not null default 'manual',
  reason text not null check (length(trim(reason)) between 5 and 500),
  active boolean not null default true,
  placed_by uuid references auth.users(id) on delete set null,
  placed_at timestamptz not null default now(),
  released_by uuid references auth.users(id) on delete set null,
  released_at timestamptz,
  release_note text,
  constraint moderation_holds_active_has_no_release
    check (not active or (released_at is null and released_by is null)),
  constraint moderation_holds_released_has_timestamp
    check (active or released_at is not null)
);

create index if not exists moderation_holds_bill_idx
  on public.moderation_holds (bill_request_id, placed_at desc);

-- Only one live hold per bill: a double tap cannot stack holds.
create unique index if not exists moderation_holds_one_active_per_bill
  on public.moderation_holds (bill_request_id)
  where active;

create or replace function public.guard_moderation_hold()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.active is not true then
      raise exception 'A moderation hold must start active.';
    end if;
    if new.released_at is not null or new.released_by is not null then
      raise exception 'A new moderation hold cannot start released.';
    end if;
    if new.placed_by is null then
      new.placed_by := auth.uid();
    end if;
    return new;
  end if;

  if new.bill_request_id is distinct from old.bill_request_id
     or new.case_id is distinct from old.case_id
     or new.source is distinct from old.source
     or new.reason is distinct from old.reason
     or new.placed_by is distinct from old.placed_by
     or new.placed_at is distinct from old.placed_at then
    raise exception 'A moderation hold cannot be rewritten.';
  end if;

  if old.active = false and new.active = true then
    raise exception 'A released hold cannot be reopened. Place a new hold instead.';
  end if;

  if old.active and not new.active then
    new.released_at := coalesce(new.released_at, now());
    new.released_by := coalesce(new.released_by, auth.uid());
  end if;

  return new;
end;
$$;

drop trigger if exists moderation_holds_guard on public.moderation_holds;
create trigger moderation_holds_guard
  before insert or update on public.moderation_holds
  for each row execute function public.guard_moderation_hold();

-- ---------------------------------------------------------------------------
-- Account status history (suspensions and reinstatements)
-- ---------------------------------------------------------------------------

create table if not exists public.account_status_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null check (event in ('suspended', 'reinstated')),
  reason text check (reason is null or length(trim(reason)) between 5 and 500),
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null default 'admin' check (actor_role in ('admin', 'moderator', 'system')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists account_status_events_user_idx
  on public.account_status_events (user_id, created_at desc);

drop trigger if exists account_status_events_freeze on public.account_status_events;
create trigger account_status_events_freeze
  before update or delete on public.account_status_events
  for each row execute function public.freeze_moderation_history();

-- ---------------------------------------------------------------------------
-- Duplicate invoice backstop: one live request per issuer invoice
-- ---------------------------------------------------------------------------

create or replace function public.guard_duplicate_bill_submission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.bill_reference is null or length(trim(new.bill_reference)) = 0 then
    return new;
  end if;

  if new.status in ('draft', 'rejected', 'cancelled', 'closed') then
    return new;
  end if;

  if exists (
    select 1
    from public.bill_requests b
    where b.id <> new.id
      and b.status not in ('draft', 'rejected', 'cancelled', 'closed')
      and b.amount_kobo = new.amount_kobo
      and lower(regexp_replace(coalesce(b.bill_reference, ''), '\s+', '', 'g'))
          = lower(regexp_replace(new.bill_reference, '\s+', '', 'g'))
      and lower(regexp_replace(b.issuer_name, '\s+', '', 'g'))
          = lower(regexp_replace(new.issuer_name, '\s+', '', 'g'))
  ) then
    raise exception 'This issuer invoice has already been submitted to Helpr. A bill can only be funded once.'
      using errcode = '23505';
  end if;

  return new;
end;
$$;

drop trigger if exists bill_requests_guard_duplicate on public.bill_requests;
create trigger bill_requests_guard_duplicate
  before insert or update on public.bill_requests
  for each row execute function public.guard_duplicate_bill_submission();

create unique index if not exists bill_requests_unique_active_invoice
  on public.bill_requests (
    lower(regexp_replace(issuer_name, '\s+', '', 'g')),
    lower(regexp_replace(bill_reference, '\s+', '', 'g')),
    amount_kobo
  )
  where bill_reference is not null
    and length(trim(bill_reference)) > 0
    and status not in ('draft', 'rejected', 'cancelled', 'closed');

-- ---------------------------------------------------------------------------
-- Approval guard: a held or high-risk request cannot be opened for funding
-- ---------------------------------------------------------------------------

create or replace function public.guard_bill_request_moderation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status
     and old.status not in ('funding_in_progress', 'approved')
     and new.status in ('approved', 'funding_in_progress') then
    if exists (
      select 1 from public.moderation_holds h
      where h.bill_request_id = new.id and h.active
    ) then
      raise exception 'This bill request is on moderation hold. Release the hold before approving it.';
    end if;

    if exists (
      select 1 from public.moderation_cases c
      where c.bill_request_id = new.id
        and c.status in ('open', 'under_review', 'awaiting_information', 'escalated')
        and c.severity in ('high', 'critical')
    ) then
      raise exception 'This bill request has an open high-risk moderation case. Resolve it before approving.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists bill_requests_guard_moderation on public.bill_requests;
create trigger bill_requests_guard_moderation
  before update on public.bill_requests
  for each row execute function public.guard_bill_request_moderation();

-- ---------------------------------------------------------------------------
-- A held bill cannot take new funding interest or new contributions
-- ---------------------------------------------------------------------------

create or replace function public.block_funding_of_held_bill()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.moderation_holds h
    where h.bill_request_id = new.bill_request_id and h.active
  ) then
    raise exception 'This bill request is on hold while our team reviews it.'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists contributions_block_held_bill on public.contributions;
create trigger contributions_block_held_bill
  before insert on public.contributions
  for each row execute function public.block_funding_of_held_bill();

drop trigger if exists contribution_intents_block_held_bill on public.contribution_intents;
create trigger contribution_intents_block_held_bill
  before insert on public.contribution_intents
  for each row execute function public.block_funding_of_held_bill();

-- ---------------------------------------------------------------------------
-- Public discovery view: held bills and suspended accounts never appear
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
  where b.status in ('approved', 'funding_in_progress', 'fully_funded', 'payment_processing')
    and p.suspended_at is null
    and not exists (
      select 1 from public.moderation_holds h
      where h.bill_request_id = b.id and h.active
    );

revoke all on public.public_bill_requests from anon;
grant select on public.public_bill_requests to authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.verification_checks enable row level security;
alter table public.moderation_cases enable row level security;
alter table public.moderation_case_events enable row level security;
alter table public.moderation_holds enable row level security;
alter table public.account_status_events enable row level security;

-- Verification checks: administrators and moderators only.
create policy "verification_checks admin all"
  on public.verification_checks for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Cases: administrators see everything; a member of the public sees only the
-- report they raised.
create policy "moderation_cases read admin or opener"
  on public.moderation_cases for select
  to authenticated
  using (public.is_admin() or opened_by = auth.uid());

create policy "moderation_cases admin insert"
  on public.moderation_cases for insert
  to authenticated
  with check (public.is_admin());

create policy "moderation_cases admin update"
  on public.moderation_cases for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "moderation_case_events read admin or opener"
  on public.moderation_case_events for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.moderation_cases c
      where c.id = moderation_case_events.case_id
        and c.opened_by = auth.uid()
    )
  );

-- Holds: the requester sees that their own bill is on hold, with the reason.
create policy "moderation_holds read admin or owner"
  on public.moderation_holds for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.bill_requests b
      where b.id = moderation_holds.bill_request_id
        and b.requester_id = auth.uid()
    )
  );

create policy "moderation_holds admin insert"
  on public.moderation_holds for insert
  to authenticated
  with check (public.is_admin());

create policy "moderation_holds admin update"
  on public.moderation_holds for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Account status: admins read all; a member reads their own suspension history.
create policy "account_status_events read admin"
  on public.account_status_events for select
  to authenticated
  using (public.is_admin());

create policy "account_status_events read own"
  on public.account_status_events for select
  to authenticated
  using (user_id = auth.uid());

create policy "account_status_events admin insert"
  on public.account_status_events for insert
  to authenticated
  with check (public.is_admin());

-- Table privileges: history is never deleted, and clients never write events.
revoke all on public.verification_checks from anon;
revoke delete on public.verification_checks from authenticated;
grant select, insert, update on public.verification_checks to authenticated;

revoke all on public.moderation_cases from anon;
revoke delete on public.moderation_cases from authenticated;
grant select, insert, update on public.moderation_cases to authenticated;

revoke all on public.moderation_case_events from anon;
revoke insert, update, delete on public.moderation_case_events from authenticated;
grant select on public.moderation_case_events to authenticated;

revoke all on public.moderation_holds from anon;
revoke delete on public.moderation_holds from authenticated;
grant select, insert, update on public.moderation_holds to authenticated;

revoke all on public.account_status_events from anon;
revoke insert, update, delete on public.account_status_events from authenticated;
grant select on public.account_status_events to authenticated;

-- ---------------------------------------------------------------------------
-- Moderation actions: holds
-- ---------------------------------------------------------------------------

create or replace function public.place_bill_hold(
  p_bill_request_id uuid,
  p_reason text,
  p_source public.moderation_hold_source default 'manual',
  p_case_id uuid default null
)
returns public.moderation_holds
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_hold public.moderation_holds;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator or moderator may place a bill on hold.';
  end if;

  if v_reason is null or length(v_reason) < 5 then
    raise exception 'A hold needs a recorded reason.';
  end if;

  if not exists (select 1 from public.bill_requests b where b.id = p_bill_request_id) then
    raise exception 'Bill request not found.';
  end if;

  select * into v_hold
    from public.moderation_holds h
   where h.bill_request_id = p_bill_request_id and h.active;

  if found then
    return v_hold;
  end if;

  insert into public.moderation_holds (bill_request_id, case_id, source, reason, placed_by)
  values (p_bill_request_id, p_case_id, p_source, left(v_reason, 480), auth.uid())
  returning * into v_hold;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'bill_request.hold_placed',
    'bill_requests',
    p_bill_request_id,
    v_reason,
    jsonb_build_object('hold_id', v_hold.id, 'source', p_source, 'case_id', p_case_id)
  );

  return v_hold;
end;
$$;

revoke all on function public.place_bill_hold(uuid, text, public.moderation_hold_source, uuid) from public;
revoke all on function public.place_bill_hold(uuid, text, public.moderation_hold_source, uuid) from anon;
grant execute on function public.place_bill_hold(uuid, text, public.moderation_hold_source, uuid) to authenticated;

create or replace function public.release_bill_hold(
  p_hold_id uuid,
  p_note text default null
)
returns public.moderation_holds
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_row public.moderation_holds;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only an administrator or moderator may release a hold.';
  end if;

  select * into updated_row from public.moderation_holds where id = p_hold_id for update;
  if not found then
    raise exception 'Moderation hold not found.';
  end if;

  if not updated_row.active then
    return updated_row;
  end if;

  update public.moderation_holds
     set active = false,
         released_by = auth.uid(),
         released_at = now(),
         release_note = v_note
   where id = p_hold_id
  returning * into updated_row;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'bill_request.hold_released',
    'bill_requests',
    updated_row.bill_request_id,
    v_note,
    jsonb_build_object('hold_id', updated_row.id, 'source', updated_row.source)
  );

  return updated_row;
end;
$$;

revoke all on function public.release_bill_hold(uuid, text) from public;
revoke all on function public.release_bill_hold(uuid, text) from anon;
grant execute on function public.release_bill_hold(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Moderation actions: cases
-- ---------------------------------------------------------------------------

create or replace function public.open_moderation_case(
  p_kind public.moderation_case_kind,
  p_summary text,
  p_bill_request_id uuid default null,
  p_subject_user_id uuid default null,
  p_severity public.moderation_severity default 'medium',
  p_details jsonb default '{}'::jsonb,
  p_hold boolean default false
)
returns public.moderation_cases
language plpgsql
security definer
set search_path = public
as $$
declare
  v_summary text := nullif(trim(coalesce(p_summary, '')), '');
  created public.moderation_cases;
  v_hold public.moderation_holds;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator or moderator may open a moderation case.';
  end if;

  if v_summary is null or length(v_summary) < 10 then
    raise exception 'A moderation case needs a clear summary.';
  end if;

  if p_bill_request_id is null and p_subject_user_id is null then
    raise exception 'A moderation case must concern a bill request or an account.';
  end if;

  if p_bill_request_id is not null
     and not exists (select 1 from public.bill_requests b where b.id = p_bill_request_id) then
    raise exception 'Bill request not found.';
  end if;

  insert into public.moderation_cases
    (bill_request_id, subject_user_id, kind, severity, summary, details, opened_by, opened_by_role)
  values
    (p_bill_request_id, p_subject_user_id, p_kind, p_severity, v_summary,
     coalesce(p_details, '{}'::jsonb), auth.uid(), 'admin')
  returning * into created;

  if p_hold and p_bill_request_id is not null then
    select * into v_hold from public.place_bill_hold(
      p_bill_request_id,
      'Moderation case opened: ' || left(v_summary, 300),
      'case'::public.moderation_hold_source,
      created.id
    );
  end if;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'moderation_case.opened',
    'moderation_cases',
    created.id,
    v_summary,
    jsonb_build_object(
      'kind', p_kind,
      'severity', p_severity,
      'bill_request_id', p_bill_request_id,
      'subject_user_id', p_subject_user_id,
      'hold_placed', p_hold
    )
  );

  return created;
end;
$$;

revoke all on function public.open_moderation_case(
  public.moderation_case_kind, text, uuid, uuid, public.moderation_severity, jsonb, boolean
) from public;
revoke all on function public.open_moderation_case(
  public.moderation_case_kind, text, uuid, uuid, public.moderation_severity, jsonb, boolean
) from anon;
grant execute on function public.open_moderation_case(
  public.moderation_case_kind, text, uuid, uuid, public.moderation_severity, jsonb, boolean
) to authenticated;

create or replace function public.advance_moderation_case(
  target uuid,
  p_status public.moderation_case_status,
  p_note text default null,
  p_severity public.moderation_severity default null,
  p_assigned_to uuid default null,
  p_resolution text default null
)
returns public.moderation_cases
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_row public.moderation_cases;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_resolution text := nullif(trim(coalesce(p_resolution, p_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only an administrator or moderator may change a moderation case.';
  end if;

  select * into updated_row from public.moderation_cases where id = target for update;
  if not found then
    raise exception 'Moderation case not found.';
  end if;

  if p_status in ('resolved', 'dismissed')
     and v_resolution is null
     and updated_row.resolution is null then
    raise exception 'Closing a moderation case needs a recorded decision.';
  end if;

  update public.moderation_cases
     set status = p_status,
         severity = coalesce(p_severity, severity),
         assigned_to = coalesce(p_assigned_to, assigned_to, auth.uid()),
         resolution = coalesce(v_resolution, resolution),
         resolved_by = case
           when p_status in ('resolved', 'dismissed') then coalesce(resolved_by, auth.uid())
           else resolved_by
         end,
         resolved_at = case
           when p_status in ('resolved', 'dismissed') then coalesce(resolved_at, now())
           else resolved_at
         end
   where id = target
  returning * into updated_row;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'moderation_case.' || p_status::text,
    'moderation_cases',
    target,
    coalesce(v_note, v_resolution),
    jsonb_build_object(
      'severity', updated_row.severity,
      'assigned_to', updated_row.assigned_to,
      'bill_request_id', updated_row.bill_request_id,
      'subject_user_id', updated_row.subject_user_id
    )
  );

  return updated_row;
end;
$$;

revoke all on function public.advance_moderation_case(
  uuid, public.moderation_case_status, text, public.moderation_severity, uuid, text
) from public;
revoke all on function public.advance_moderation_case(
  uuid, public.moderation_case_status, text, public.moderation_severity, uuid, text
) from anon;
grant execute on function public.advance_moderation_case(
  uuid, public.moderation_case_status, text, public.moderation_severity, uuid, text
) to authenticated;

-- ---------------------------------------------------------------------------
-- Verification checklist entry
-- ---------------------------------------------------------------------------

create or replace function public.record_verification_check(
  p_bill_request_id uuid,
  p_check_key text,
  p_status public.verification_check_status,
  p_note text default null
)
returns public.verification_checks
language plpgsql
security definer
set search_path = public
as $$
declare
  saved public.verification_checks;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only an administrator or moderator may record a verification check.';
  end if;

  if p_status = 'failed' and (v_note is null or length(v_note) < 3) then
    raise exception 'A failed check needs a short note explaining why.';
  end if;

  if not exists (select 1 from public.bill_requests b where b.id = p_bill_request_id) then
    raise exception 'Bill request not found.';
  end if;

  insert into public.verification_checks
    (bill_request_id, check_key, status, note, checked_by, checked_at)
  values (
    p_bill_request_id,
    p_check_key,
    p_status,
    v_note,
    auth.uid(),
    case when p_status = 'pending' then null else now() end
  )
  on conflict (bill_request_id, check_key) do update
     set status = excluded.status,
         note = coalesce(excluded.note, public.verification_checks.note),
         checked_by = auth.uid(),
         checked_at = excluded.checked_at
  returning * into saved;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'bill_request.verification_check',
    'bill_requests',
    p_bill_request_id,
    v_note,
    jsonb_build_object('check_key', p_check_key, 'status', p_status)
  );

  return saved;
end;
$$;

revoke all on function public.record_verification_check(uuid, text, public.verification_check_status, text) from public;
revoke all on function public.record_verification_check(uuid, text, public.verification_check_status, text) from anon;
grant execute on function public.record_verification_check(uuid, text, public.verification_check_status, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Account suspension and reinstatement
-- ---------------------------------------------------------------------------

create or replace function public.suspend_account(
  p_user_id uuid,
  p_reason text
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_profile public.profiles;
  v_bill record;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator or moderator may suspend an account.';
  end if;

  if p_user_id = auth.uid() then
    raise exception 'You cannot suspend your own account.';
  end if;

  if v_reason is null or length(v_reason) < 5 then
    raise exception 'A suspension needs a recorded reason.';
  end if;

  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account not found.';
  end if;

  if v_profile.suspended_at is not null then
    raise exception 'This account is already suspended.';
  end if;

  update public.profiles
     set suspended_at = now(),
         suspension_reason = left(v_reason, 480)
   where id = p_user_id
  returning * into v_profile;

  insert into public.account_status_events (user_id, event, reason, actor_id, actor_role)
  values (p_user_id, 'suspended', left(v_reason, 480), auth.uid(), 'admin');

  -- Freeze every live request from this account so nobody funds a bill that is
  -- under suspicion while the account is suspended.
  for v_bill in
    select b.id
      from public.bill_requests b
     where b.requester_id = p_user_id
       and b.status in ('submitted', 'under_review', 'additional_info_required',
                        'approved', 'funding_in_progress', 'fully_funded', 'payment_processing')
  loop
    if not exists (
      select 1 from public.moderation_holds h
      where h.bill_request_id = v_bill.id and h.active
    ) then
      insert into public.moderation_holds (bill_request_id, source, reason, placed_by)
      values (
        v_bill.id,
        'account_suspension',
        'Account suspended: ' || left(v_reason, 400),
        auth.uid()
      );
    end if;
  end loop;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'account.suspended',
    'profiles',
    p_user_id,
    v_reason,
    jsonb_build_object('email', v_profile.email)
  );

  return v_profile;
end;
$$;

revoke all on function public.suspend_account(uuid, text) from public;
revoke all on function public.suspend_account(uuid, text) from anon;
grant execute on function public.suspend_account(uuid, text) to authenticated;

create or replace function public.reinstate_account(
  p_user_id uuid,
  p_note text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_profile public.profiles;
  v_released integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator or moderator may reinstate an account.';
  end if;

  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account not found.';
  end if;

  if v_profile.suspended_at is null then
    raise exception 'This account is not suspended.';
  end if;

  update public.profiles
     set suspended_at = null,
         suspension_reason = null
   where id = p_user_id
  returning * into v_profile;

  -- Release only the holds that the suspension itself placed. Holds placed by a
  -- reviewer for another reason stay until that reviewer releases them.
  update public.moderation_holds h
     set active = false,
         released_by = auth.uid(),
         released_at = now(),
         release_note = coalesce(v_note, 'Account reinstated.')
   where h.active
     and h.source = 'account_suspension'
     and exists (
       select 1 from public.bill_requests b
       where b.id = h.bill_request_id and b.requester_id = p_user_id
     );

  get diagnostics v_released = row_count;

  insert into public.account_status_events (user_id, event, reason, actor_id, actor_role, details)
  values (
    p_user_id,
    'reinstated',
    coalesce(v_note, 'Account reinstated by our team.'),
    auth.uid(),
    'admin',
    jsonb_build_object('holds_released', v_released)
  );

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'account.reinstated',
    'profiles',
    p_user_id,
    v_note,
    jsonb_build_object('holds_released', v_released)
  );

  return v_profile;
end;
$$;

revoke all on function public.reinstate_account(uuid, text) from public;
revoke all on function public.reinstate_account(uuid, text) from anon;
grant execute on function public.reinstate_account(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Public reporting: any signed-in member can flag a suspicious bill
-- ---------------------------------------------------------------------------

create or replace function public.report_suspicious_bill(
  p_bill_request_id uuid,
  p_kind public.moderation_case_kind,
  p_summary text
)
returns public.moderation_cases
language plpgsql
security definer
set search_path = public
as $$
declare
  v_summary text := nullif(trim(coalesce(p_summary, '')), '');
  v_role text;
  v_open integer;
  created public.moderation_cases;
begin
  if auth.uid() is null then
    raise exception 'Sign in to report a bill.';
  end if;

  if v_summary is null or length(v_summary) < 10 then
    raise exception 'Tell us briefly why this bill looks suspicious (at least 10 characters).';
  end if;

  if not exists (
    select 1 from public.public_bill_requests v where v.id = p_bill_request_id
  ) then
    raise exception 'This bill is not available for public discovery.';
  end if;

  select count(*) into v_open
    from public.moderation_cases c
   where c.opened_by = auth.uid()
     and c.opened_by_role in ('donor', 'requester')
     and c.status in ('open', 'under_review', 'awaiting_information', 'escalated');

  if v_open >= 5 then
    raise exception 'You already have several open reports. Our team will review them before you send more.';
  end if;

  v_role := case
    when exists (select 1 from public.bill_requests b where b.requester_id = auth.uid())
      then 'requester'
    else 'donor'
  end;

  begin
    insert into public.moderation_cases
      (bill_request_id, kind, severity, summary, opened_by, opened_by_role)
    values
      (p_bill_request_id, p_kind, 'medium', left(v_summary, 1900), auth.uid(), v_role)
    returning * into created;
  exception
    when unique_violation then
      raise exception 'You have already reported this bill. Our team is reviewing it.';
  end;

  return created;
end;
$$;

revoke all on function public.report_suspicious_bill(uuid, public.moderation_case_kind, text) from public;
revoke all on function public.report_suspicious_bill(uuid, public.moderation_case_kind, text) from anon;
grant execute on function public.report_suspicious_bill(uuid, public.moderation_case_kind, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Reviewer support: risk signals and the moderation queue
-- ---------------------------------------------------------------------------

create or replace function public.moderation_risk_signals(p_bill_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b public.bill_requests;
  v_duplicates integer := 0;
  v_same_reference integer := 0;
  v_shared_contacts integer := 0;
  v_documents integer := 0;
  v_recent integer := 0;
  v_rejected integer := 0;
  v_suspended boolean := false;
  v_age_hours numeric := null;
  v_score integer := 0;
  v_signals text[] := array[]::text[];
begin
  if not public.is_admin() then
    raise exception 'Only an administrator or moderator may review risk signals.';
  end if;

  select * into b from public.bill_requests where id = p_bill_request_id;
  if not found then
    raise exception 'Bill request not found.';
  end if;

  select count(*) into v_duplicates
    from public.find_possible_duplicate_bills(b.bill_reference, b.issuer_name, b.amount_kobo) d
   where d.id <> b.id;

  if b.bill_reference is not null and length(trim(b.bill_reference)) > 0 then
    select count(*) into v_same_reference
      from public.bill_requests o
     where o.id <> b.id
       and o.status not in ('draft', 'rejected', 'cancelled', 'closed')
       and lower(regexp_replace(coalesce(o.bill_reference, ''), '\s+', '', 'g'))
           = lower(regexp_replace(b.bill_reference, '\s+', '', 'g'));
  end if;

  select count(distinct o.requester_id) into v_shared_contacts
    from public.bill_requests o
   where o.id <> b.id
     and o.requester_id <> b.requester_id
     and (
       (b.recipient_phone is not null and o.recipient_phone = b.recipient_phone)
       or (b.recipient_email is not null
           and lower(coalesce(o.recipient_email, '')) = lower(b.recipient_email))
     );

  select count(*) into v_documents
    from public.bill_documents d
   where d.bill_request_id = b.id;

  select count(*) into v_recent
    from public.bill_requests o
   where o.requester_id = b.requester_id
     and o.created_at > now() - interval '30 days';

  select count(*) into v_rejected
    from public.bill_requests o
   where o.requester_id = b.requester_id
     and o.status = 'rejected';

  select (p.suspended_at is not null),
         round(extract(epoch from (coalesce(b.submitted_at, b.created_at) - p.created_at)) / 3600.0, 1)
    into v_suspended, v_age_hours
    from public.profiles p
   where p.id = b.requester_id;

  if v_duplicates > 0 then
    v_signals := array_append(v_signals, 'duplicate_bill');
    v_score := v_score + 40;
  end if;
  if v_same_reference > 0 then
    v_signals := array_append(v_signals, 'same_bill_reference_elsewhere');
    v_score := v_score + 25;
  end if;
  if v_shared_contacts > 0 then
    v_signals := array_append(v_signals, 'recipient_contact_shared_across_accounts');
    v_score := v_score + 20;
  end if;
  if v_documents = 0 then
    v_signals := array_append(v_signals, 'no_evidence_attached');
    v_score := v_score + 20;
  end if;
  if v_recent >= 4 then
    v_signals := array_append(v_signals, 'many_recent_submissions');
    v_score := v_score + 15;
  end if;
  if v_rejected > 0 then
    v_signals := array_append(v_signals, 'previous_rejection');
    v_score := v_score + 10;
  end if;
  if v_suspended then
    v_signals := array_append(v_signals, 'requester_suspended');
    v_score := v_score + 30;
  end if;
  if v_age_hours is not null and v_age_hours < 24 then
    v_signals := array_append(v_signals, 'account_newer_than_a_day');
    v_score := v_score + 15;
  end if;
  if b.amount_kobo >= 50000000 then
    v_signals := array_append(v_signals, 'high_amount');
    v_score := v_score + 10;
  end if;
  if exists (
    select 1 from public.moderation_holds h
    where h.bill_request_id = b.id and h.active
  ) then
    v_signals := array_append(v_signals, 'on_hold');
  end if;

  return jsonb_build_object(
    'bill_request_id', b.id,
    'requester_id', b.requester_id,
    'status', b.status,
    'amount_kobo', b.amount_kobo,
    'duplicate_matches', v_duplicates,
    'same_reference_matches', v_same_reference,
    'shared_recipient_contacts', v_shared_contacts,
    'documents_attached', v_documents,
    'requester_submissions_30d', v_recent,
    'requester_rejected_total', v_rejected,
    'requester_suspended', v_suspended,
    'requester_age_hours_at_submission', v_age_hours,
    'signals', to_jsonb(v_signals),
    'risk_score', least(v_score, 100)
  );
end;
$$;

revoke all on function public.moderation_risk_signals(uuid) from public;
revoke all on function public.moderation_risk_signals(uuid) from anon;
grant execute on function public.moderation_risk_signals(uuid) to authenticated;

create or replace function public.list_moderation_queue()
returns table (
  bill_request_id uuid,
  requester_id uuid,
  display_name text,
  category public.bill_category,
  amount_kobo bigint,
  funded_kobo bigint,
  status public.bill_request_status,
  submitted_at timestamptz,
  waiting_hours numeric,
  documents integer,
  held boolean,
  open_cases integer,
  fundable boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an administrator or moderator may see the moderation queue.';
  end if;

  return query
  select
    b.id,
    b.requester_id,
    coalesce(nullif(trim(coalesce(b.display_name, '')), ''),
             nullif(trim(coalesce(p.first_name, '')), ''),
             'A neighbour') as display_name,
    b.category,
    b.amount_kobo,
    public.bill_request_funded_kobo(b.id) as funded_kobo,
    b.status,
    b.submitted_at,
    round(extract(epoch from (now() - coalesce(b.submitted_at, b.created_at))) / 3600.0, 1) as waiting_hours,
    (select count(*)::integer from public.bill_documents d where d.bill_request_id = b.id) as documents,
    exists (
      select 1 from public.moderation_holds h
      where h.bill_request_id = b.id and h.active
    ) as held,
    (
      select count(*)::integer from public.moderation_cases c
      where c.bill_request_id = b.id
        and c.status in ('open', 'under_review', 'awaiting_information', 'escalated')
    ) as open_cases,
    (
      not exists (
        select 1 from public.moderation_holds h
        where h.bill_request_id = b.id and h.active
      )
      and not exists (
        select 1 from public.moderation_cases c
        where c.bill_request_id = b.id
          and c.status in ('open', 'under_review', 'awaiting_information', 'escalated')
          and c.severity in ('high', 'critical')
      )
    ) as fundable
  from public.bill_requests b
  left join public.profiles p on p.id = b.requester_id
  where b.status in ('submitted', 'under_review', 'additional_info_required',
                     'approved', 'funding_in_progress', 'fully_funded', 'payment_processing')
  order by
    (exists (select 1 from public.moderation_holds h where h.bill_request_id = b.id and h.active)) desc,
    (
      select count(*) from public.moderation_cases c
      where c.bill_request_id = b.id
        and c.status in ('open', 'under_review', 'awaiting_information', 'escalated')
    ) desc,
    coalesce(b.submitted_at, b.created_at) asc;
end;
$$;

revoke all on function public.list_moderation_queue() from public;
revoke all on function public.list_moderation_queue() from anon;
grant execute on function public.list_moderation_queue() to authenticated;
