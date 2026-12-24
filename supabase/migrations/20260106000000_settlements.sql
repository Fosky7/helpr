-- Helpr: settlement to verified bill issuers.
--
-- Helpr never sends unrestricted cash to a requester. Money leaves the platform
-- only to a VERIFIED BILL ISSUER (DISCO, hospital, school, water board, landlord's
-- agent...) after an administrator has reviewed the evidence, and only once the
-- bill request is fully funded. A funded bill is never the same thing as a settled
-- bill: this table is the authority for what was actually paid to the issuer.

do $$
begin
  create type public.settlement_status as enum (
    'pending',    -- fully funded; waiting for an administrator to review the payout
    'approved',   -- payout authorised, transfer not yet sent
    'processing', -- transfer handed to Paystack, outcome not yet confirmed
    'paid_out',   -- issuer confirmed the bill is settled (evidence recorded)
    'failed',     -- transfer failed; may be retried or refunded
    'cancelled'   -- bill no longer eligible for settlement
  );
exception
  when duplicate_object then null;
end
$$;

-- ---------------------------------------------------------------------------
-- Verified bill issuers (the only parties the platform ever pays)
-- ---------------------------------------------------------------------------

create table if not exists public.bill_issuers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 160),
  category text not null check (category in ('electricity', 'healthcare', 'education', 'water', 'rent', 'other')),
  -- Paystack transfer recipient (kept server-side; never exposed to clients).
  paystack_recipient_code text,
  bank_name text,
  -- Only the last four digits of the destination account are kept here.
  account_last4 text check (account_last4 is null or account_last4 ~ '^[0-9]{4}$'),
  verified boolean not null default false,
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bill_issuers_verified_has_timestamp check (not verified or verified_at is not null)
);

create index if not exists bill_issuers_category_idx on public.bill_issuers (category) where active;
create unique index if not exists bill_issuers_recipient_code_idx
  on public.bill_issuers (paystack_recipient_code)
  where paystack_recipient_code is not null;

drop trigger if exists bill_issuers_touch_updated_at on public.bill_issuers;
create trigger bill_issuers_touch_updated_at
  before update on public.bill_issuers
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Settlements: one payout record per bill request
-- ---------------------------------------------------------------------------

create table if not exists public.settlements (
  id uuid primary key default gen_random_uuid(),
  -- A bill request can only ever produce one settlement, so a double tap or a
  -- duplicated webhook cannot pay an issuer twice.
  bill_request_id uuid not null unique,
  requester_id uuid references auth.users(id) on delete set null,
  issuer_id uuid not null references public.bill_issuers(id),
  amount_kobo bigint not null check (amount_kobo > 0),
  status public.settlement_status not null default 'pending',
  -- Paystack transfer identifiers, unique so a retried request is idempotent.
  transfer_reference text unique,
  transfer_code text unique,
  paystack_transfer_id text,
  idempotency_key text not null unique default gen_random_uuid()::text,
  failure_reason text,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  paid_out_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint settlements_paid_out_has_timestamp check (status <> 'paid_out' or paid_out_at is not null)
);

create index if not exists settlements_status_idx on public.settlements (status);
create index if not exists settlements_requester_idx on public.settlements (requester_id);
create index if not exists settlements_issuer_idx on public.settlements (issuer_id);

drop trigger if exists settlements_touch_updated_at on public.settlements;
create trigger settlements_touch_updated_at
  before update on public.settlements
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Evidence of settlement (issuer receipt, confirmation, transfer proof)
-- ---------------------------------------------------------------------------

create table if not exists public.settlement_evidence (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.settlements(id) on delete cascade,
  -- Path inside the private storage bucket; never a public URL.
  storage_path text not null check (length(trim(storage_path)) > 0),
  kind text not null default 'receipt' check (kind in ('receipt', 'issuer_confirmation', 'transfer_proof', 'other')),
  note text,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists settlement_evidence_settlement_idx
  on public.settlement_evidence (settlement_id);

-- ---------------------------------------------------------------------------
-- Append-only settlement history
-- ---------------------------------------------------------------------------

create table if not exists public.settlement_events (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.settlements(id) on delete cascade,
  from_status public.settlement_status,
  to_status public.settlement_status not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null default 'system' check (actor_role in ('admin', 'moderator', 'issuer', 'requester', 'system')),
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists settlement_events_settlement_idx
  on public.settlement_events (settlement_id, created_at desc);

-- ---------------------------------------------------------------------------
-- State machine guard: amounts are immutable, transitions are ordered
-- ---------------------------------------------------------------------------

create or replace function public.guard_settlement_transition()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'pending' then
      raise exception 'A settlement must start as pending.';
    end if;
    return new;
  end if;

  if new.bill_request_id is distinct from old.bill_request_id then
    raise exception 'A settlement cannot be moved to another bill request.';
  end if;

  if new.issuer_id is distinct from old.issuer_id then
    raise exception 'A settlement issuer cannot be changed after it is created.';
  end if;

  if new.amount_kobo is distinct from old.amount_kobo then
    raise exception 'A settlement amount cannot be changed after it is created.';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'pending' and new.status in ('approved', 'cancelled'))
      or (old.status = 'approved' and new.status in ('processing', 'cancelled'))
      or (old.status = 'processing' and new.status in ('paid_out', 'failed'))
      or (old.status = 'failed' and new.status in ('approved', 'cancelled'))
    ) then
      raise exception 'Settlement cannot move from % to %.', old.status, new.status;
    end if;

    if new.status = 'approved' then
      new.approved_by := coalesce(new.approved_by, auth.uid());
      new.approved_at := coalesce(new.approved_at, now());
    end if;

    if new.status = 'paid_out' and new.paid_out_at is null then
      new.paid_out_at := now();
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists settlements_guard_transition on public.settlements;
create trigger settlements_guard_transition
  before insert or update on public.settlements
  for each row execute function public.guard_settlement_transition();

-- Every state change is recorded. The history is never rewritten.
create or replace function public.log_settlement_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  acting_role text := case when public.is_admin() then 'admin' else 'system' end;
begin
  if tg_op = 'INSERT' then
    insert into public.settlement_events
      (settlement_id, from_status, to_status, actor_id, actor_role, details)
    values
      (new.id, null, new.status, auth.uid(), acting_role,
       jsonb_build_object('amount_kobo', new.amount_kobo, 'issuer_id', new.issuer_id));
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.settlement_events
      (settlement_id, from_status, to_status, actor_id, actor_role, reason, details)
    values
      (new.id, old.status, new.status, auth.uid(), acting_role,
       new.failure_reason,
       jsonb_build_object(
         'amount_kobo', new.amount_kobo,
         'transfer_reference', new.transfer_reference,
         'transfer_code', new.transfer_code
       ));
  end if;

  return new;
end;
$$;

drop trigger if exists settlements_log_event on public.settlements;
create trigger settlements_log_event
  after insert or update on public.settlements
  for each row execute function public.log_settlement_event();

-- Break glass guard: history rows may never be edited or deleted.
create or replace function public.freeze_settlement_history()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Settlement history is append-only.';
end;
$$;

drop trigger if exists settlement_events_freeze on public.settlement_events;
create trigger settlement_events_freeze
  before update or delete on public.settlement_events
  for each row execute function public.freeze_settlement_history();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.bill_issuers enable row level security;
alter table public.settlements enable row level security;
alter table public.settlement_evidence enable row level security;
alter table public.settlement_events enable row level security;

-- Issuers: administrators only. Donors never see account details.
create policy "bill_issuers admin read"
  on public.bill_issuers for select
  to authenticated
  using (public.is_admin());

create policy "bill_issuers admin insert"
  on public.bill_issuers for insert
  to authenticated
  with check (public.is_admin());

create policy "bill_issuers admin update"
  on public.bill_issuers for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Settlements: the requester may read their own record; only admins change it.
create policy "settlements read own or admin"
  on public.settlements for select
  to authenticated
  using (requester_id = auth.uid() or public.is_admin());

create policy "settlements admin insert"
  on public.settlements for insert
  to authenticated
  with check (public.is_admin());

create policy "settlements admin update"
  on public.settlements for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Evidence: readable by the requester of that settlement and by admins; added
-- only by admins (or the trusted backend, which runs as the service role).
create policy "settlement_evidence read own or admin"
  on public.settlement_evidence for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.settlements s
      where s.id = settlement_evidence.settlement_id
        and s.requester_id = auth.uid()
    )
  );

create policy "settlement_evidence admin insert"
  on public.settlement_evidence for insert
  to authenticated
  with check (public.is_admin());

-- Events: readable by admins and by the requester of that settlement. Rows are
-- written only by the security definer triggers above.
create policy "settlement_events read own or admin"
  on public.settlement_events for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.settlements s
      where s.id = settlement_events.settlement_id
        and s.requester_id = auth.uid()
    )
  );

revoke all on public.settlement_events from anon;
revoke insert, update, delete on public.settlement_events from authenticated;
grant select on public.settlement_events to authenticated;

revoke all on public.settlement_evidence from anon;
revoke update, delete on public.settlement_evidence from authenticated;
grant select, insert on public.settlement_evidence to authenticated;

revoke all on public.settlements from anon;
revoke delete on public.settlements from authenticated;
grant select, insert, update on public.settlements to authenticated;

revoke all on public.bill_issuers from anon;
revoke delete on public.bill_issuers from authenticated;
grant select, insert, update on public.bill_issuers to authenticated;

-- ---------------------------------------------------------------------------
-- Safe issuer directory for signed-in users (no account or bank details)
-- ---------------------------------------------------------------------------

create or replace function public.list_bill_issuers()
returns table (id uuid, name text, category text)
language sql
stable
security definer
set search_path = public
as $$
  select b.id, b.name, b.category
  from public.bill_issuers b
  where b.active and b.verified
  order by b.name;
$$;

revoke all on function public.list_bill_issuers() from public;
revoke all on function public.list_bill_issuers() from anon;
grant execute on function public.list_bill_issuers() to authenticated;

-- ---------------------------------------------------------------------------
-- Administrator approvals
-- Sending the actual money happens in a backend function that holds the
-- Paystack secret key; this only records the decision.
-- ---------------------------------------------------------------------------

create or replace function public.approve_settlement(target uuid, note text default null)
returns public.settlements
language plpgsql
security definer
set search_path = public
as $$
declare
  rec public.settlements;
  updated_row public.settlements;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator may approve a settlement.';
  end if;

  select * into rec from public.settlements where id = target for update;
  if not found then
    raise exception 'Settlement not found.';
  end if;

  if rec.status not in ('pending', 'failed') then
    raise exception 'Only a pending or failed settlement may be approved.';
  end if;

  if not exists (
    select 1 from public.bill_issuers b
    where b.id = rec.issuer_id and b.verified and b.active
  ) then
    raise exception 'The bill issuer for this settlement is not verified and active.';
  end if;

  update public.settlements
     set status = 'approved',
         approved_by = auth.uid(),
         approved_at = now(),
         failure_reason = null
   where id = target
   returning * into updated_row;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'settlement.approved',
    'settlements',
    target,
    note,
    jsonb_build_object('amount_kobo', updated_row.amount_kobo, 'issuer_id', updated_row.issuer_id)
  );

  return updated_row;
end;
$$;

revoke all on function public.approve_settlement(uuid, text) from public;
revoke all on function public.approve_settlement(uuid, text) from anon;
grant execute on function public.approve_settlement(uuid, text) to authenticated;
