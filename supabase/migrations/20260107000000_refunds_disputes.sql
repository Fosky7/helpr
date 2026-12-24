-- Helpr: refunds and disputes.
--
-- Money already collected through Paystack is never "edited away". A refund is a
-- recorded decision with its own status machine and append-only history, and a
-- dispute keeps the original contribution and payment evidence intact. Donors may
-- open a request; only an administrator may approve, reject, resolve or close.

do $$
begin
  create type public.refund_status as enum (
    'requested',    -- donor or system opened a refund request
    'under_review', -- an administrator is investigating
    'approved',     -- refund authorised, not yet handed to Paystack
    'processing',   -- Paystack refund submitted, outcome not confirmed
    'completed',    -- Paystack confirmed the money went back to the donor
    'rejected',     -- refund refused; reason recorded
    'cancelled'     -- withdrawn or no longer applicable
  );
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.dispute_status as enum (
    'open',
    'under_review',
    'awaiting_information',
    'resolved',
    'closed',
    'withdrawn'
  );
exception
  when duplicate_object then null;
end
$$;

-- ---------------------------------------------------------------------------
-- Shared append-only guard for financial history tables
-- ---------------------------------------------------------------------------

create or replace function public.freeze_append_only_history()
returns trigger
language plpgsql
as $$
begin
  raise exception 'This history is append-only.';
end;
$$;

-- ---------------------------------------------------------------------------
-- Refund requests
-- ---------------------------------------------------------------------------

create table if not exists public.refund_requests (
  id uuid primary key default gen_random_uuid(),
  -- The contribution being refunded. The contributions table is created by the
  -- payment module, so the link is kept as a plain uuid with a uniqueness rule
  -- below rather than a foreign key that would arrive too early.
  contribution_id uuid,
  bill_request_id uuid not null,
  settlement_id uuid references public.settlements(id) on delete set null,
  donor_id uuid references auth.users(id) on delete set null,
  amount_kobo bigint not null check (amount_kobo > 0),
  reason text not null check (reason in (
    'request_rejected', 'bill_cancelled', 'settlement_failed',
    'duplicate_contribution', 'incorrect_amount', 'suspected_fraud',
    'donor_request', 'other'
  )),
  reason_note text,
  status public.refund_status not null default 'requested',
  requested_by uuid references auth.users(id) on delete set null,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  decision_note text,
  -- Paystack refund identifiers; unique so a retried refund is idempotent.
  paystack_refund_reference text unique,
  paystack_refund_id text,
  idempotency_key text not null unique default gen_random_uuid()::text,
  failure_reason text,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint refund_requests_completed_has_timestamp
    check (status <> 'completed' or refunded_at is not null)
);

create index if not exists refund_requests_bill_idx on public.refund_requests (bill_request_id);
create index if not exists refund_requests_donor_idx on public.refund_requests (donor_id);
create index if not exists refund_requests_status_idx on public.refund_requests (status);
create index if not exists refund_requests_settlement_idx on public.refund_requests (settlement_id);

-- One contribution can only have one live refund request at a time: a double tap
-- cannot open two refunds for the same payment.
create unique index if not exists refund_requests_one_active_per_contribution
  on public.refund_requests (contribution_id)
  where contribution_id is not null and status not in ('rejected', 'cancelled');

drop trigger if exists refund_requests_touch_updated_at on public.refund_requests;
create trigger refund_requests_touch_updated_at
  before update on public.refund_requests
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Refund state machine: amounts are immutable, transitions are ordered
-- ---------------------------------------------------------------------------

create or replace function public.guard_refund_transition()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'requested' then
      raise exception 'A refund request must start as requested.';
    end if;
    if new.amount_kobo is null or new.amount_kobo <= 0 then
      raise exception 'A refund amount must be a positive number of kobo.';
    end if;
    return new;
  end if;

  if new.bill_request_id is distinct from old.bill_request_id then
    raise exception 'A refund cannot be moved to another bill request.';
  end if;

  if new.contribution_id is distinct from old.contribution_id then
    raise exception 'A refund cannot be moved to another contribution.';
  end if;

  if new.donor_id is distinct from old.donor_id then
    raise exception 'The donor of a refund cannot be changed.';
  end if;

  if new.amount_kobo is distinct from old.amount_kobo then
    raise exception 'A refund amount cannot be changed after it is created.';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'requested' and new.status in ('under_review', 'approved', 'rejected', 'cancelled'))
      or (old.status = 'under_review' and new.status in ('approved', 'rejected', 'cancelled'))
      or (old.status = 'approved' and new.status in ('processing', 'cancelled'))
      or (old.status = 'processing' and new.status in ('completed', 'approved'))
    ) then
      raise exception 'Refund cannot move from % to %.', old.status, new.status;
    end if;

    if new.status in ('under_review', 'approved', 'rejected') then
      new.reviewed_by := coalesce(new.reviewed_by, auth.uid());
      new.reviewed_at := coalesce(new.reviewed_at, now());
    end if;

    if new.status = 'completed' and new.refunded_at is null then
      new.refunded_at := now();
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists refund_requests_guard_transition on public.refund_requests;
create trigger refund_requests_guard_transition
  before insert or update on public.refund_requests
  for each row execute function public.guard_refund_transition();

-- ---------------------------------------------------------------------------
-- Append-only refund history
-- ---------------------------------------------------------------------------

create table if not exists public.refund_events (
  id uuid primary key default gen_random_uuid(),
  refund_request_id uuid not null references public.refund_requests(id) on delete cascade,
  from_status public.refund_status,
  to_status public.refund_status not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null default 'system'
    check (actor_role in ('admin', 'moderator', 'donor', 'system')),
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists refund_events_request_idx
  on public.refund_events (refund_request_id, created_at desc);

create or replace function public.log_refund_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  acting_role text := case
    when public.is_admin() then 'admin'
    when auth.uid() is not null then 'donor'
    else 'system'
  end;
begin
  if tg_op = 'INSERT' then
    insert into public.refund_events
      (refund_request_id, from_status, to_status, actor_id, actor_role, reason, details)
    values
      (new.id, null, new.status, auth.uid(), acting_role, new.reason,
       jsonb_build_object('amount_kobo', new.amount_kobo, 'bill_request_id', new.bill_request_id));
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.refund_events
      (refund_request_id, from_status, to_status, actor_id, actor_role, reason, details)
    values
      (new.id, old.status, new.status, auth.uid(), acting_role,
       coalesce(new.failure_reason, new.decision_note),
       jsonb_build_object(
         'amount_kobo', new.amount_kobo,
         'paystack_refund_reference', new.paystack_refund_reference,
         'paystack_refund_id', new.paystack_refund_id
       ));
  end if;

  return new;
end;
$$;

drop trigger if exists refund_requests_log_event on public.refund_requests;
create trigger refund_requests_log_event
  after insert or update on public.refund_requests
  for each row execute function public.log_refund_event();

drop trigger if exists refund_events_freeze on public.refund_events;
create trigger refund_events_freeze
  before update or delete on public.refund_events
  for each row execute function public.freeze_append_only_history();

-- ---------------------------------------------------------------------------
-- Disputes
-- ---------------------------------------------------------------------------

create table if not exists public.disputes (
  id uuid primary key default gen_random_uuid(),
  bill_request_id uuid not null,
  contribution_id uuid,
  refund_request_id uuid references public.refund_requests(id) on delete set null,
  raised_by uuid references auth.users(id) on delete set null,
  raised_by_role text not null default 'donor'
    check (raised_by_role in ('donor', 'requester', 'admin', 'system')),
  category text not null check (category in (
    'payment_not_reflected', 'bill_not_settled', 'wrong_amount',
    'duplicate_charge', 'unauthorised_charge', 'suspect_fraud', 'other'
  )),
  subject text not null check (length(trim(subject)) between 3 and 160),
  description text not null check (length(trim(description)) between 10 and 4000),
  status public.dispute_status not null default 'open',
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  assigned_to uuid references auth.users(id) on delete set null,
  resolution text check (resolution is null or resolution in (
    'refund_full', 'refund_partial', 'no_action', 'bill_settled', 'fraud_confirmed', 'other'
  )),
  resolution_note text,
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint disputes_resolved_has_timestamp
    check (status <> 'resolved' or (resolved_at is not null and resolution is not null)),
  constraint disputes_uuid_hint
    check (contribution_id is null or contribution_id <> id)
);

create index if not exists disputes_bill_idx on public.disputes (bill_request_id);
create index if not exists disputes_raised_by_idx on public.disputes (raised_by);
create index if not exists disputes_status_idx on public.disputes (status);
create index if not exists disputes_assigned_idx on public.disputes (assigned_to);

drop trigger if exists disputes_touch_updated_at on public.disputes;
create trigger disputes_touch_updated_at
  before update on public.disputes
  for each row execute function public.touch_updated_at();

create or replace function public.guard_dispute_transition()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'open' then
      raise exception 'A dispute must start as open.';
    end if;
    return new;
  end if;

  if new.bill_request_id is distinct from old.bill_request_id then
    raise exception 'A dispute cannot be moved to another bill request.';
  end if;

  if new.raised_by is distinct from old.raised_by then
    raise exception 'The author of a dispute cannot be changed.';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'open' and new.status in ('under_review', 'resolved', 'withdrawn'))
      or (old.status = 'under_review' and new.status in ('awaiting_information', 'resolved', 'closed'))
      or (old.status = 'awaiting_information' and new.status in ('under_review', 'resolved', 'withdrawn'))
      or (old.status = 'resolved' and new.status in ('closed'))
    ) then
      raise exception 'Dispute cannot move from % to %.', old.status, new.status;
    end if;

    if new.status = 'resolved' then
      if new.resolution is null then
        raise exception 'A resolved dispute needs a recorded resolution.';
      end if;
      new.resolved_by := coalesce(new.resolved_by, auth.uid());
      new.resolved_at := coalesce(new.resolved_at, now());
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists disputes_guard_transition on public.disputes;
create trigger disputes_guard_transition
  before insert or update on public.disputes
  for each row execute function public.guard_dispute_transition();

-- Append-only dispute history.
create table if not exists public.dispute_events (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  from_status public.dispute_status,
  to_status public.dispute_status not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null default 'system'
    check (actor_role in ('admin', 'moderator', 'user', 'system')),
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists dispute_events_dispute_idx
  on public.dispute_events (dispute_id, created_at desc);

create or replace function public.log_dispute_event()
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
    insert into public.dispute_events
      (dispute_id, from_status, to_status, actor_id, actor_role, details)
    values
      (new.id, null, new.status, auth.uid(), acting_role,
       jsonb_build_object(
         'category', new.category,
         'bill_request_id', new.bill_request_id,
         'contribution_id', new.contribution_id
       ));
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.dispute_events
      (dispute_id, from_status, to_status, actor_id, actor_role, reason, details)
    values
      (new.id, old.status, new.status, auth.uid(), acting_role,
       coalesce(new.resolution_note, new.description),
       jsonb_build_object(
         'resolution', new.resolution,
         'assigned_to', new.assigned_to,
         'priority', new.priority
       ));
  end if;

  return new;
end;
$$;

drop trigger if exists disputes_log_event on public.disputes;
create trigger disputes_log_event
  after insert or update on public.disputes
  for each row execute function public.log_dispute_event();

drop trigger if exists dispute_events_freeze on public.dispute_events;
create trigger dispute_events_freeze
  before update or delete on public.dispute_events
  for each row execute function public.freeze_append_only_history();

-- Conversation on a dispute. Messages are never edited or deleted; internal
-- notes are visible to administrators only.
create table if not exists public.dispute_messages (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_role text not null default 'user'
    check (author_role in ('admin', 'moderator', 'donor', 'requester', 'system')),
  body text not null check (length(trim(body)) between 1 and 4000),
  internal boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists dispute_messages_dispute_idx
  on public.dispute_messages (dispute_id, created_at);

drop trigger if exists dispute_messages_freeze on public.dispute_messages;
create trigger dispute_messages_freeze
  before update or delete on public.dispute_messages
  for each row execute function public.freeze_append_only_history();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.refund_requests enable row level security;
alter table public.refund_events enable row level security;
alter table public.disputes enable row level security;
alter table public.dispute_events enable row level security;
alter table public.dispute_messages enable row level security;

-- Refund requests: a donor reads and opens their own; only admins decide.
create policy "refund_requests read own or admin"
  on public.refund_requests for select
  to authenticated
  using (
    public.is_admin()
    or donor_id = auth.uid()
    or requested_by = auth.uid()
  );

create policy "refund_requests insert own"
  on public.refund_requests for insert
  to authenticated
  with check (
    donor_id = auth.uid()
    and requested_by = auth.uid()
    and status = 'requested'
  );

create policy "refund_requests admin insert"
  on public.refund_requests for insert
  to authenticated
  with check (public.is_admin());

create policy "refund_requests admin update"
  on public.refund_requests for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Refund history: readable by the donor of that refund and by admins. Rows are
-- written only by the security definer trigger above.
create policy "refund_events read own or admin"
  on public.refund_events for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.refund_requests r
      where r.id = refund_events.refund_request_id
        and (r.donor_id = auth.uid() or r.requested_by = auth.uid())
    )
  );

-- Disputes: the person who raised it reads it; only admins change it.
create policy "disputes read own or admin"
  on public.disputes for select
  to authenticated
  using (public.is_admin() or raised_by = auth.uid());

create policy "disputes insert own"
  on public.disputes for insert
  to authenticated
  with check (
    raised_by = auth.uid()
    and raised_by_role in ('donor', 'requester')
    and status = 'open'
  );

create policy "disputes admin insert"
  on public.disputes for insert
  to authenticated
  with check (public.is_admin());

create policy "disputes admin update"
  on public.disputes for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "dispute_events read own or admin"
  on public.dispute_events for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.disputes d
      where d.id = dispute_events.dispute_id
        and d.raised_by = auth.uid()
    )
  );

create policy "dispute_messages read own or admin"
  on public.dispute_messages for select
  to authenticated
  using (
    public.is_admin()
    or (
      not internal
      and exists (
        select 1 from public.disputes d
        where d.id = dispute_messages.dispute_id
          and d.raised_by = auth.uid()
      )
    )
  );

create policy "dispute_messages insert own or admin"
  on public.dispute_messages for insert
  to authenticated
  with check (
    author_id = auth.uid()
    and (
      public.is_admin()
      or (
        not internal
        and exists (
          select 1 from public.disputes d
          where d.id = dispute_messages.dispute_id
            and d.raised_by = auth.uid()
        )
      )
    )
  );

-- Table privileges: original financial records can never be deleted.
revoke all on public.refund_requests from anon;
revoke delete on public.refund_requests from authenticated;
grant select, insert, update on public.refund_requests to authenticated;

revoke all on public.refund_events from anon;
revoke insert, update, delete on public.refund_events from authenticated;
grant select on public.refund_events to authenticated;

revoke all on public.disputes from anon;
revoke delete on public.disputes from authenticated;
grant select, insert, update on public.disputes to authenticated;

revoke all on public.dispute_events from anon;
revoke insert, update, delete on public.dispute_events from authenticated;
grant select on public.dispute_events to authenticated;

revoke all on public.dispute_messages from anon;
revoke update, delete on public.dispute_messages from authenticated;
grant select, insert on public.dispute_messages to authenticated;

-- ---------------------------------------------------------------------------
-- Donor-initiated refund request
-- Runs with the caller's rights, so row level security applies: a donor can only
-- ever open a refund against their own name, and only in the requested state.
-- ---------------------------------------------------------------------------

create or replace function public.request_refund(
  p_bill_request_id uuid,
  p_contribution_id uuid,
  p_amount_kobo bigint,
  p_reason text,
  p_note text default null
)
returns public.refund_requests
language plpgsql
set search_path = public
as $$
declare
  created public.refund_requests;
begin
  if auth.uid() is null then
    raise exception 'Sign in to request a refund.';
  end if;

  if p_amount_kobo is null or p_amount_kobo <= 0 then
    raise exception 'A refund amount must be a positive number of kobo.';
  end if;

  if p_reason is null or p_reason not in (
    'request_rejected', 'bill_cancelled', 'settlement_failed',
    'duplicate_contribution', 'incorrect_amount', 'suspected_fraud',
    'donor_request', 'other'
  ) then
    raise exception 'Unknown refund reason.';
  end if;

  if p_contribution_id is not null and exists (
    select 1 from public.refund_requests r
    where r.contribution_id = p_contribution_id
      and r.status not in ('rejected', 'cancelled')
  ) then
    raise exception 'A refund is already open for this contribution.';
  end if;

  insert into public.refund_requests
    (contribution_id, bill_request_id, donor_id, requested_by, amount_kobo, reason, reason_note)
  values
    (p_contribution_id, p_bill_request_id, auth.uid(), auth.uid(), p_amount_kobo, p_reason,
     nullif(trim(coalesce(p_note, '')), ''))
  returning * into created;

  return created;
end;
$$;

revoke all on function public.request_refund(uuid, uuid, bigint, text, text) from public;
revoke all on function public.request_refund(uuid, uuid, bigint, text, text) from anon;
grant execute on function public.request_refund(uuid, uuid, bigint, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Administrator decisions
-- The money movement itself happens in a backend function holding the Paystack
-- secret key; these functions only record the decision and its audit trail.
-- ---------------------------------------------------------------------------

create or replace function public.decide_refund_request(
  target uuid,
  decision public.refund_status,
  note text default null
)
returns public.refund_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_row public.refund_requests;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator may decide a refund.';
  end if;

  if decision not in ('under_review', 'approved', 'rejected', 'cancelled') then
    raise exception 'A refund decision must be review, approval, rejection or cancellation.';
  end if;

  perform 1 from public.refund_requests where id = target for update;
  if not found then
    raise exception 'Refund request not found.';
  end if;

  update public.refund_requests
     set status = decision,
         decision_note = coalesce(nullif(trim(coalesce(note, '')), ''), decision_note),
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         failure_reason = case when decision = 'approved' then null else failure_reason end
   where id = target
   returning * into updated_row;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'refund.' || decision::text,
    'refund_requests',
    target,
    note,
    jsonb_build_object(
      'amount_kobo', updated_row.amount_kobo,
      'bill_request_id', updated_row.bill_request_id,
      'contribution_id', updated_row.contribution_id
    )
  );

  return updated_row;
end;
$$;

revoke all on function public.decide_refund_request(uuid, public.refund_status, text) from public;
revoke all on function public.decide_refund_request(uuid, public.refund_status, text) from anon;
grant execute on function public.decide_refund_request(uuid, public.refund_status, text) to authenticated;

create or replace function public.resolve_dispute(
  target uuid,
  p_resolution text,
  note text default null
)
returns public.disputes
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_row public.disputes;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator may resolve a dispute.';
  end if;

  if p_resolution is null or p_resolution not in (
    'refund_full', 'refund_partial', 'no_action', 'bill_settled', 'fraud_confirmed', 'other'
  ) then
    raise exception 'Unknown dispute resolution.';
  end if;

  perform 1 from public.disputes where id = target for update;
  if not found then
    raise exception 'Dispute not found.';
  end if;

  update public.disputes
     set status = 'resolved',
         resolution = p_resolution,
         resolution_note = nullif(trim(coalesce(note, '')), ''),
         resolved_by = auth.uid(),
         resolved_at = now()
   where id = target
   returning * into updated_row;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'dispute.resolved',
    'disputes',
    target,
    note,
    jsonb_build_object(
      'resolution', p_resolution,
      'bill_request_id', updated_row.bill_request_id,
      'contribution_id', updated_row.contribution_id
    )
  );

  return updated_row;
end;
$$;

revoke all on function public.resolve_dispute(uuid, text, text) from public;
revoke all on function public.resolve_dispute(uuid, text, text) from anon;
grant execute on function public.resolve_dispute(uuid, text, text) to authenticated;
