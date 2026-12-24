-- Helpr: Paystack checkout and server-side payment verification.
--
-- Paystack is the ONLY payment gateway. Both tables below refuse any other
-- provider at the database level, and the secret key never lives here: it is
-- held only by the backend functions that call Paystack.
--
-- Money rules enforced here:
--   * NGN only; every amount is an exact integer number of kobo.
--   * The amount sent to Paystack must equal the amount the donor confirmed.
--   * A contribution is only "paid_verified" after authoritative server-side
--     verification; a client success screen is never the authority.
--   * A repeated webhook or callback is recognised by a unique dedupe key and
--     can never be processed twice.
--   * Retrying a failed payment reuses the same contribution and reuses an open
--     Paystack attempt, so a donor is never charged twice by accident.

do $$
begin
  create type public.contribution_status as enum (
    'initiated',          -- pending record created, no Paystack attempt yet
    'awaiting_payment',   -- donor sent to Paystack checkout
    'paid_verified',      -- server confirmed the money with Paystack
    'settlement_pending', -- waiting for payout to the verified bill issuer
    'settled',            -- contribution applied against the bill
    'failed',             -- payment did not complete
    'refund_pending',     -- a refund decision is in progress
    'refunded',           -- money returned to the donor
    'under_investigation' -- frozen by an administrator
  );
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.payment_attempt_status as enum (
    'initialized', -- reference generated, checkout not yet attached
    'pending',     -- checkout URL issued, donor is paying
    'paid',        -- verified with Paystack
    'failed',      -- Paystack reported failure / abandoned
    'expired'      -- attempt was closed without payment
  );
exception
  when duplicate_object then null;
end
$$;

-- ---------------------------------------------------------------------------
-- Configurable payment limits and suggested amounts (never hard-coded in app)
-- ---------------------------------------------------------------------------

create table if not exists public.payment_settings (
  id boolean primary key default true check (id),
  currency text not null default 'NGN' check (currency = 'NGN'),
  min_contribution_kobo bigint not null default 10000 check (min_contribution_kobo > 0),
  max_contribution_kobo bigint not null default 50000000 check (max_contribution_kobo > 0),
  -- Suggested chips shown on the contribution panel (₦2,000 ... ₦50,000).
  suggested_amounts_kobo bigint[] not null
    default array[200000, 500000, 1000000, 2500000, 5000000]::bigint[],
  -- Optional fee disclosed to the donor before payment (basis points + flat).
  -- Default is zero: Helpr absorbs the Paystack fee unless configured otherwise.
  donor_fee_bps integer not null default 0 check (donor_fee_bps between 0 and 1000),
  donor_fee_flat_kobo bigint not null default 0 check (donor_fee_flat_kobo >= 0),
  updated_at timestamptz not null default now(),
  constraint payment_settings_min_max check (max_contribution_kobo >= min_contribution_kobo),
  constraint payment_settings_suggestions
    check (coalesce(array_length(suggested_amounts_kobo, 1), 0) between 1 and 8)
);

insert into public.payment_settings (id) values (true) on conflict (id) do nothing;

drop trigger if exists payment_settings_touch_updated_at on public.payment_settings;
create trigger payment_settings_touch_updated_at
  before update on public.payment_settings
  for each row execute function public.touch_updated_at();

alter table public.payment_settings enable row level security;

create policy "payment_settings read signed in"
  on public.payment_settings for select
  to authenticated
  using (true);

create policy "payment_settings admin update"
  on public.payment_settings for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

revoke all on public.payment_settings from anon;
revoke insert, delete on public.payment_settings from authenticated;
grant select, update on public.payment_settings to authenticated;

-- The fee the donor will see before confirming a given contribution amount.
create or replace function public.contribution_fee_kobo(p_amount_kobo bigint)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_amount_kobo is null or p_amount_kobo <= 0 then 0
    else coalesce((
      select ceil(p_amount_kobo::numeric * s.donor_fee_bps / 10000)::bigint
             + s.donor_fee_flat_kobo
      from public.payment_settings s
      where s.id
    ), 0)
  end;
$$;

revoke all on function public.contribution_fee_kobo(bigint) from public;
revoke all on function public.contribution_fee_kobo(bigint) from anon;
grant execute on function public.contribution_fee_kobo(bigint) to authenticated;
grant execute on function public.contribution_fee_kobo(bigint) to service_role;

-- ---------------------------------------------------------------------------
-- Contributions: the donor's promise to pay, plus its auditable history
-- ---------------------------------------------------------------------------

create table if not exists public.contributions (
  id uuid primary key default gen_random_uuid(),
  -- The bill request is created by the bill module; the link is a plain uuid so
  -- either module can be applied first.
  bill_request_id uuid not null,
  donor_id uuid references auth.users(id) on delete set null,
  -- Amount credited to the bill, in kobo.
  amount_kobo bigint not null check (amount_kobo > 0),
  -- Fee disclosed to the donor before payment; informational, never silent.
  fee_kobo bigint not null default 0 check (fee_kobo >= 0),
  -- Exactly what Paystack is asked to charge. Immutable once created.
  total_charged_kobo bigint generated always as (amount_kobo + fee_kobo) stored,
  currency text not null default 'NGN' check (currency = 'NGN'),
  provider text not null default 'paystack' check (provider = 'paystack'),
  status public.contribution_status not null default 'initiated',
  -- A double submit with the same key returns the original row, never a second.
  idempotency_key text not null unique default gen_random_uuid()::text,
  paid_at timestamptz,
  verified_at timestamptz,
  settled_at timestamptz,
  refunded_kobo bigint not null default 0
    check (refunded_kobo >= 0 and refunded_kobo <= amount_kobo),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contributions_verified_has_timestamp check (
    status not in ('paid_verified', 'settlement_pending', 'settled', 'refund_pending', 'refunded')
    or verified_at is not null
  ),
  constraint contributions_settled_has_timestamp
    check (status <> 'settled' or settled_at is not null)
);

create index if not exists contributions_bill_idx
  on public.contributions (bill_request_id, status);

create index if not exists contributions_donor_idx
  on public.contributions (donor_id, created_at desc);

create index if not exists contributions_status_idx
  on public.contributions (status);

drop trigger if exists contributions_touch_updated_at on public.contributions;
create trigger contributions_touch_updated_at
  before update on public.contributions
  for each row execute function public.touch_updated_at();

-- State machine guard: a contribution never changes its bill, donor or amount.
create or replace function public.guard_contribution()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'initiated' then
      raise exception 'A contribution must start as initiated.';
    end if;
    if new.verified_at is not null or new.settled_at is not null or new.refunded_kobo <> 0 then
      raise exception 'A new contribution cannot start verified, settled or refunded.';
    end if;
    return new;
  end if;

  if new.bill_request_id is distinct from old.bill_request_id
     or new.donor_id is distinct from old.donor_id
     or new.amount_kobo is distinct from old.amount_kobo
     or new.fee_kobo is distinct from old.fee_kobo
     or new.currency is distinct from old.currency
     or new.provider is distinct from old.provider
     or new.idempotency_key is distinct from old.idempotency_key
     or new.created_at is distinct from old.created_at then
    raise exception 'A contribution cannot be moved or have its amount changed.';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'initiated'
        and new.status in ('awaiting_payment', 'paid_verified', 'failed', 'under_investigation'))
      or (old.status = 'awaiting_payment'
        and new.status in ('paid_verified', 'failed', 'under_investigation'))
      or (old.status = 'failed'
        and new.status in ('awaiting_payment', 'paid_verified', 'under_investigation'))
      or (old.status = 'paid_verified'
        and new.status in ('settlement_pending', 'refund_pending', 'under_investigation'))
      or (old.status = 'settlement_pending'
        and new.status in ('settled', 'paid_verified', 'refund_pending', 'under_investigation'))
      or (old.status = 'settled'
        and new.status in ('under_investigation'))
      or (old.status = 'refund_pending'
        and new.status in ('refunded', 'paid_verified', 'under_investigation'))
      or (old.status = 'refunded'
        and new.status in ('under_investigation'))
      or (old.status = 'under_investigation'
        and new.status in ('paid_verified', 'failed', 'settlement_pending', 'settled',
                           'refund_pending', 'refunded'))
    ) then
      raise exception 'Contribution cannot move from % to %.', old.status, new.status;
    end if;

    if new.status in ('paid_verified', 'settlement_pending', 'settled', 'refund_pending', 'refunded')
       and new.verified_at is null then
      new.verified_at := now();
    end if;

    if new.status = 'settled' and new.settled_at is null then
      new.settled_at := now();
    end if;

    if new.status = 'refunded' and new.refunded_kobo = 0 then
      new.refunded_kobo := new.amount_kobo;
    end if;

    if new.status = 'paid_verified' then
      new.failure_reason := null;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists contributions_guard_transition on public.contributions;
create trigger contributions_guard_transition
  before insert or update on public.contributions
  for each row execute function public.guard_contribution();

-- Append-only contribution history.
create table if not exists public.contribution_events (
  id uuid primary key default gen_random_uuid(),
  contribution_id uuid not null references public.contributions(id) on delete cascade,
  from_status public.contribution_status,
  to_status public.contribution_status not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null default 'system'
    check (actor_role in ('donor', 'admin', 'moderator', 'system')),
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists contribution_events_contribution_idx
  on public.contribution_events (contribution_id, created_at desc);

create or replace function public.freeze_contribution_history()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Contribution history is append-only.';
end;
$$;

drop trigger if exists contribution_events_freeze on public.contribution_events;
create trigger contribution_events_freeze
  before update or delete on public.contribution_events
  for each row execute function public.freeze_contribution_history();

create or replace function public.log_contribution_event()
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
    insert into public.contribution_events
      (contribution_id, from_status, to_status, actor_id, actor_role, details)
    values
      (new.id, null, new.status, auth.uid(), acting_role,
       jsonb_build_object(
         'amount_kobo', new.amount_kobo,
         'fee_kobo', new.fee_kobo,
         'total_charged_kobo', new.total_charged_kobo,
         'bill_request_id', new.bill_request_id
       ));
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.contribution_events
      (contribution_id, from_status, to_status, actor_id, actor_role, reason, details)
    values
      (new.id, old.status, new.status, auth.uid(), acting_role, new.failure_reason,
       jsonb_build_object('amount_kobo', new.amount_kobo, 'refunded_kobo', new.refunded_kobo));
  end if;

  return new;
end;
$$;

drop trigger if exists contributions_log_event on public.contributions;
create trigger contributions_log_event
  after insert or update on public.contributions
  for each row execute function public.log_contribution_event();

-- ---------------------------------------------------------------------------
-- Paystack payment attempts: one contribution may be retried with a new
-- reference, but never becomes a second contribution.
-- ---------------------------------------------------------------------------

create table if not exists public.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  contribution_id uuid not null references public.contributions(id) on delete cascade,
  provider text not null default 'paystack' check (provider = 'paystack'),
  -- Paystack allows only alphanumeric, '-', '.', '=' and '_' in a reference.
  reference text not null unique check (reference ~ '^[A-Za-z0-9._=-]{8,100}$'),
  amount_kobo bigint not null check (amount_kobo > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  status public.payment_attempt_status not null default 'initialized',
  access_code text,
  -- Only a genuine Paystack checkout page may be stored and opened by the app.
  authorization_url text check (
    authorization_url is null
    or authorization_url ~ '^https://([a-z0-9-]+\.)*paystack\.com(/|$)'
  ),
  paystack_transaction_id text unique,
  channel text,
  gateway_response text,
  paid_at timestamptz,
  verified_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_attempts_paid_has_evidence
    check (status <> 'paid' or (paid_at is not null and paystack_transaction_id is not null))
);

create index if not exists payment_attempts_contribution_idx
  on public.payment_attempts (contribution_id, created_at desc);

create index if not exists payment_attempts_open_idx
  on public.payment_attempts (contribution_id)
  where status in ('initialized', 'pending');

drop trigger if exists payment_attempts_touch_updated_at on public.payment_attempts;
create trigger payment_attempts_touch_updated_at
  before update on public.payment_attempts
  for each row execute function public.touch_updated_at();

create or replace function public.guard_payment_attempt()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  expected bigint;
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'initialized' then
      raise exception 'A payment attempt must start as initialized.';
    end if;
    select c.total_charged_kobo into expected
      from public.contributions c where c.id = new.contribution_id;
    if expected is null then
      raise exception 'Contribution not found.';
    end if;
    if new.amount_kobo is distinct from expected then
      raise exception 'The amount sent to Paystack (%) must match the confirmed total (%).',
        new.amount_kobo, expected;
    end if;
    return new;
  end if;

  if new.contribution_id is distinct from old.contribution_id
     or new.reference is distinct from old.reference
     or new.amount_kobo is distinct from old.amount_kobo
     or new.currency is distinct from old.currency
     or new.provider is distinct from old.provider
     or new.created_at is distinct from old.created_at then
    raise exception 'A payment attempt reference and amount cannot be changed.';
  end if;

  if old.paystack_transaction_id is not null
     and new.paystack_transaction_id is distinct from old.paystack_transaction_id then
    raise exception 'A verified Paystack transaction cannot be replaced.';
  end if;

  if old.status = 'paid'
     and (new.status is distinct from old.status
          or new.paid_at is distinct from old.paid_at
          or new.gateway_response is distinct from old.gateway_response
          or new.channel is distinct from old.channel) then
    raise exception 'A verified payment cannot be changed.';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'initialized' and new.status in ('pending', 'paid', 'failed', 'expired'))
      or (old.status = 'pending' and new.status in ('paid', 'failed', 'expired'))
      or (old.status in ('failed', 'expired') and new.status = 'paid')
    ) then
      raise exception 'Payment attempt cannot move from % to %.', old.status, new.status;
    end if;

    if new.status = 'paid' then
      new.paid_at := coalesce(new.paid_at, now());
      new.verified_at := coalesce(new.verified_at, now());
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists payment_attempts_guard_transition on public.payment_attempts;
create trigger payment_attempts_guard_transition
  before insert or update on public.payment_attempts
  for each row execute function public.guard_payment_attempt();

-- ---------------------------------------------------------------------------
-- Payment events: every webhook and verification call is recorded once.
-- The raw Paystack payload (which contains card metadata) is never stored; only
-- a SHA-256 digest and the fields Helpr actually needs are kept.
-- ---------------------------------------------------------------------------

create table if not exists public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'paystack' check (provider = 'paystack'),
  -- Unique: a repeated webhook delivery or replayed callback cannot be processed
  -- a second time.
  dedupe_key text not null unique check (length(trim(dedupe_key)) between 4 and 200),
  source text not null check (source in ('webhook', 'verify', 'reconcile')),
  event_type text,
  reference text,
  amount_kobo bigint check (amount_kobo is null or amount_kobo > 0),
  payload_sha256 text check (payload_sha256 is null or payload_sha256 ~ '^[a-f0-9]{64}$'),
  outcome text not null default 'received'
    check (outcome in ('received', 'processed', 'ignored', 'rejected')),
  detail jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create index if not exists payment_events_reference_idx
  on public.payment_events (reference, received_at desc);

create index if not exists payment_events_received_idx
  on public.payment_events (received_at desc);

create or replace function public.guard_payment_event_update()
returns trigger
language plpgsql
as $$
begin
  if new.provider is distinct from old.provider
     or new.dedupe_key is distinct from old.dedupe_key
     or new.source is distinct from old.source
     or new.event_type is distinct from old.event_type
     or new.reference is distinct from old.reference
     or new.amount_kobo is distinct from old.amount_kobo
     or new.payload_sha256 is distinct from old.payload_sha256
     or new.received_at is distinct from old.received_at then
    raise exception 'A recorded payment event cannot be rewritten.';
  end if;

  if old.outcome <> 'received' and new.outcome is distinct from old.outcome then
    raise exception 'A payment event outcome is final.';
  end if;

  return new;
end;
$$;

drop trigger if exists payment_events_guard_update on public.payment_events;
create trigger payment_events_guard_update
  before update on public.payment_events
  for each row execute function public.guard_payment_event_update();

create or replace function public.freeze_payment_event()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Payment events cannot be deleted.';
end;
$$;

drop trigger if exists payment_events_freeze on public.payment_events;
create trigger payment_events_freeze
  before delete on public.payment_events
  for each row execute function public.freeze_payment_event();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.contributions enable row level security;
alter table public.contribution_events enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.payment_events enable row level security;

-- A donor reads their own contributions; administrators read everything.
-- Writing happens only through the backend functions below (service role).
create policy "contributions read own or admin"
  on public.contributions for select
  to authenticated
  using (donor_id = auth.uid() or public.is_admin());

create policy "contribution_events read own or admin"
  on public.contribution_events for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.contributions c
      where c.id = contribution_events.contribution_id
        and c.donor_id = auth.uid()
    )
  );

create policy "payment_attempts read own or admin"
  on public.payment_attempts for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.contributions c
      where c.id = payment_attempts.contribution_id
        and c.donor_id = auth.uid()
    )
  );

create policy "payment_events admin read"
  on public.payment_events for select
  to authenticated
  using (public.is_admin());

-- Table privileges: clients can never create, change or delete payment records.
revoke all on public.contributions from anon;
revoke insert, update, delete on public.contributions from authenticated;
grant select on public.contributions to authenticated;

revoke all on public.contribution_events from anon;
revoke insert, update, delete on public.contribution_events from authenticated;
grant select on public.contribution_events to authenticated;

revoke all on public.payment_attempts from anon;
revoke insert, update, delete on public.payment_attempts from authenticated;
grant select on public.payment_attempts to authenticated;

revoke all on public.payment_events from anon;
revoke insert, update, delete on public.payment_events from authenticated;
grant select on public.payment_events to authenticated;

-- ---------------------------------------------------------------------------
-- Backend functions (service role only: called by the Paystack edge functions)
-- ---------------------------------------------------------------------------

-- Step 1: create the pending contribution after validating limits server-side.
create or replace function public.create_contribution(
  p_donor_id uuid,
  p_bill_request_id uuid,
  p_amount_kobo bigint,
  p_idempotency_key text default null
)
returns public.contributions
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.payment_settings;
  existing public.contributions;
  created public.contributions;
  v_key text;
  v_fee bigint;
begin
  if p_donor_id is null then
    raise exception 'A contribution needs a donor.';
  end if;
  if p_bill_request_id is null then
    raise exception 'A contribution needs a bill request.';
  end if;
  if p_amount_kobo is null or p_amount_kobo <= 0 then
    raise exception 'A contribution amount must be a positive number of kobo.';
  end if;

  if not exists (select 1 from public.profiles p where p.id = p_donor_id) then
    raise exception 'Donor account not found.';
  end if;

  if exists (
    select 1 from public.profiles p
    where p.id = p_donor_id and p.suspended_at is not null
  ) then
    raise exception 'This account is suspended and cannot contribute.';
  end if;

  select * into s from public.payment_settings where id;
  if s.id is null then
    raise exception 'Payment settings are missing.';
  end if;

  if p_amount_kobo < s.min_contribution_kobo then
    raise exception 'The smallest contribution is % kobo.', s.min_contribution_kobo;
  end if;
  if p_amount_kobo > s.max_contribution_kobo then
    raise exception 'The largest single contribution is % kobo.', s.max_contribution_kobo;
  end if;

  v_key := nullif(trim(coalesce(p_idempotency_key, '')), '');

  if v_key is not null then
    select * into existing from public.contributions where idempotency_key = v_key;
    if found then
      if existing.donor_id is distinct from p_donor_id
         or existing.bill_request_id is distinct from p_bill_request_id
         or existing.amount_kobo is distinct from p_amount_kobo then
        raise exception 'This idempotency key was already used for a different contribution.';
      end if;
      return existing;
    end if;
  else
    v_key := gen_random_uuid()::text;
  end if;

  v_fee := public.contribution_fee_kobo(p_amount_kobo);

  insert into public.contributions
    (bill_request_id, donor_id, amount_kobo, fee_kobo, idempotency_key)
  values
    (p_bill_request_id, p_donor_id, p_amount_kobo, v_fee, v_key)
  returning * into created;

  return created;
exception
  when unique_violation then
    select * into existing from public.contributions where idempotency_key = v_key;
    if found then
      return existing;
    end if;
    raise;
end;
$$;

revoke all on function public.create_contribution(uuid, uuid, bigint, text) from public;
revoke all on function public.create_contribution(uuid, uuid, bigint, text) from anon;
revoke all on function public.create_contribution(uuid, uuid, bigint, text) from authenticated;
grant execute on function public.create_contribution(uuid, uuid, bigint, text) to service_role;

-- Step 2: get a fresh Paystack reference for the contribution. A double tap
-- reuses the open attempt instead of creating a second charge.
create or replace function public.start_payment_attempt(p_contribution_id uuid)
returns public.payment_attempts
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.contributions;
  attempt public.payment_attempts;
  v_reference text;
begin
  select * into c from public.contributions where id = p_contribution_id for update;
  if not found then
    raise exception 'Contribution not found.';
  end if;

  if c.status in ('paid_verified', 'settlement_pending', 'settled', 'refund_pending', 'refunded') then
    raise exception 'This contribution has already been paid.';
  end if;

  if c.status = 'under_investigation' then
    raise exception 'This contribution is under investigation and cannot be paid.';
  end if;

  select * into attempt
    from public.payment_attempts a
   where a.contribution_id = c.id
     and a.status in ('initialized', 'pending', 'paid')
   order by a.created_at desc
   limit 1;

  if found then
    if attempt.status = 'paid' then
      raise exception 'This contribution has already been paid.';
    end if;
    return attempt;
  end if;

  v_reference := 'hlp_' || replace(gen_random_uuid()::text, '-', '');

  insert into public.payment_attempts (contribution_id, reference, amount_kobo, status)
  values (c.id, v_reference, c.total_charged_kobo, 'initialized')
  returning * into attempt;

  if c.status in ('initiated', 'failed') then
    update public.contributions
       set status = 'awaiting_payment',
           failure_reason = null
     where id = c.id;
  end if;

  return attempt;
end;
$$;

revoke all on function public.start_payment_attempt(uuid) from public;
revoke all on function public.start_payment_attempt(uuid) from anon;
revoke all on function public.start_payment_attempt(uuid) from authenticated;
grant execute on function public.start_payment_attempt(uuid) to service_role;

-- Step 3: store the checkout details Paystack returned for an initialized
-- transaction.
create or replace function public.attach_paystack_checkout(
  p_reference text,
  p_access_code text,
  p_authorization_url text
)
returns public.payment_attempts
language plpgsql
security definer
set search_path = public
as $$
declare
  attempt public.payment_attempts;
begin
  if p_reference is null or p_access_code is null or p_authorization_url is null then
    raise exception 'The checkout response is incomplete.';
  end if;

  if p_authorization_url !~ '^https://([a-z0-9-]+\.)*paystack\.com(/|$)' then
    raise exception 'Only a Paystack checkout URL may be stored.';
  end if;

  update public.payment_attempts
     set access_code = p_access_code,
         authorization_url = p_authorization_url,
         status = case
           when status = 'initialized' then 'pending'::public.payment_attempt_status
           else status
         end
   where reference = p_reference
     and status in ('initialized', 'pending')
  returning * into attempt;

  if attempt.id is null then
    select * into attempt from public.payment_attempts where reference = p_reference;
    if not found then
      raise exception 'Payment attempt not found.';
    end if;
  end if;

  return attempt;
end;
$$;

revoke all on function public.attach_paystack_checkout(text, text, text) from public;
revoke all on function public.attach_paystack_checkout(text, text, text) from anon;
revoke all on function public.attach_paystack_checkout(text, text, text) from authenticated;
grant execute on function public.attach_paystack_checkout(text, text, text) to service_role;

-- Step 4: confirm a payment from authoritative server-side verification
-- (Paystack verify endpoint or a signature-checked webhook). Safe to call more
-- than once: an already verified reference never changes.
create or replace function public.confirm_payment_success(
  p_reference text,
  p_transaction_id text,
  p_amount_kobo bigint,
  p_paid_at timestamptz default null,
  p_channel text default null,
  p_gateway_response text default null
)
returns public.payment_attempts
language plpgsql
security definer
set search_path = public
as $$
declare
  attempt public.payment_attempts;
  c public.contributions;
begin
  if p_reference is null or p_transaction_id is null then
    raise exception 'A Paystack reference and transaction id are required.';
  end if;
  if p_amount_kobo is null or p_amount_kobo <= 0 then
    raise exception 'A verified payment needs a positive amount.';
  end if;

  select * into attempt
    from public.payment_attempts
   where reference = p_reference
   for update;

  if not found then
    raise exception 'Unknown payment reference.';
  end if;

  if p_amount_kobo <> attempt.amount_kobo then
    raise exception 'The verified amount (%) does not match the confirmed amount (%).',
      p_amount_kobo, attempt.amount_kobo;
  end if;

  if attempt.status = 'paid' then
    if attempt.paystack_transaction_id is distinct from p_transaction_id then
      raise exception 'This reference was already verified with another transaction.';
    end if;
    return attempt;
  end if;

  update public.payment_attempts
     set status = 'paid',
         paystack_transaction_id = p_transaction_id,
         paid_at = coalesce(p_paid_at, now()),
         verified_at = now(),
         channel = coalesce(p_channel, channel),
         gateway_response = p_gateway_response,
         failure_reason = null
   where id = attempt.id
  returning * into attempt;

  select * into c from public.contributions where id = attempt.contribution_id for update;

  if c.status in ('paid_verified', 'settlement_pending', 'settled', 'refund_pending', 'refunded') then
    return attempt;
  end if;

  update public.contributions
     set status = 'paid_verified',
         verified_at = coalesce(verified_at, now()),
         paid_at = coalesce(attempt.paid_at, now()),
         failure_reason = null
   where id = c.id;

  return attempt;
end;
$$;

revoke all on function public.confirm_payment_success(text, text, bigint, timestamptz, text, text) from public;
revoke all on function public.confirm_payment_success(text, text, bigint, timestamptz, text, text) from anon;
revoke all on function public.confirm_payment_success(text, text, bigint, timestamptz, text, text) from authenticated;
grant execute on function public.confirm_payment_success(text, text, bigint, timestamptz, text, text) to service_role;

-- Step 5: record a failed or abandoned attempt. A verified payment is never
-- un-paid, and the contribution stays reusable for a retry.
create or replace function public.mark_payment_failed(
  p_reference text,
  p_reason text default null
)
returns public.payment_attempts
language plpgsql
security definer
set search_path = public
as $$
declare
  attempt public.payment_attempts;
  v_reason text := coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Payment was not completed.');
begin
  select * into attempt
    from public.payment_attempts
   where reference = p_reference
   for update;

  if not found then
    raise exception 'Unknown payment reference.';
  end if;

  if attempt.status in ('paid', 'failed', 'expired') then
    return attempt;
  end if;

  update public.payment_attempts
     set status = 'failed',
         failure_reason = v_reason
   where id = attempt.id
  returning * into attempt;

  update public.contributions
     set status = 'failed',
         failure_reason = v_reason
   where id = attempt.contribution_id
     and status in ('initiated', 'awaiting_payment');

  return attempt;
end;
$$;

revoke all on function public.mark_payment_failed(text, text) from public;
revoke all on function public.mark_payment_failed(text, text) from anon;
revoke all on function public.mark_payment_failed(text, text) from authenticated;
grant execute on function public.mark_payment_failed(text, text) to service_role;

-- Step 6: claim an incoming webhook or verification event. Returns the new event
-- id the first time a key is seen, and NULL for a repeated delivery.
create or replace function public.claim_payment_event(
  p_dedupe_key text,
  p_source text,
  p_event_type text,
  p_reference text,
  p_amount_kobo bigint,
  p_payload_sha256 text,
  p_detail jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  created uuid;
begin
  if p_dedupe_key is null or length(trim(p_dedupe_key)) < 4 then
    raise exception 'A payment event needs a dedupe key.';
  end if;

  insert into public.payment_events
    (dedupe_key, source, event_type, reference, amount_kobo, payload_sha256, outcome, detail)
  values
    (trim(p_dedupe_key), p_source, p_event_type, p_reference, p_amount_kobo,
     p_payload_sha256, 'received', coalesce(p_detail, '{}'::jsonb))
  on conflict (dedupe_key) do nothing
  returning id into created;

  return created;
end;
$$;

revoke all on function public.claim_payment_event(text, text, text, text, bigint, text, jsonb) from public;
revoke all on function public.claim_payment_event(text, text, text, text, bigint, text, jsonb) from anon;
revoke all on function public.claim_payment_event(text, text, text, text, bigint, text, jsonb) from authenticated;
grant execute on function public.claim_payment_event(text, text, text, text, bigint, text, jsonb) to service_role;

-- Step 7: record what happened to a claimed event.
create or replace function public.finish_payment_event(
  p_event_id uuid,
  p_outcome text,
  p_detail jsonb default null
)
returns public.payment_events
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_row public.payment_events;
begin
  if p_outcome is null or p_outcome not in ('processed', 'ignored', 'rejected') then
    raise exception 'Unknown payment event outcome.';
  end if;

  update public.payment_events
     set outcome = p_outcome,
         processed_at = now(),
         detail = coalesce(p_detail, detail)
   where id = p_event_id
     and outcome = 'received'
  returning * into updated_row;

  if updated_row.id is null then
    select * into updated_row from public.payment_events where id = p_event_id;
    if not found then
      raise exception 'Payment event not found.';
    end if;
  end if;

  return updated_row;
end;
$$;

revoke all on function public.finish_payment_event(uuid, text, jsonb) from public;
revoke all on function public.finish_payment_event(uuid, text, jsonb) from anon;
revoke all on function public.finish_payment_event(uuid, text, jsonb) from authenticated;
grant execute on function public.finish_payment_event(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Funding total, recalculated from verified contributions only
-- ---------------------------------------------------------------------------

create or replace function public.bill_request_funded_kobo(p_bill_request_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(c.amount_kobo), 0)::bigint
  from public.contributions c
  where c.bill_request_id = p_bill_request_id
    and c.status in ('paid_verified', 'settlement_pending', 'settled');
$$;

revoke all on function public.bill_request_funded_kobo(uuid) from public;
revoke all on function public.bill_request_funded_kobo(uuid) from anon;
grant execute on function public.bill_request_funded_kobo(uuid) to authenticated;
grant execute on function public.bill_request_funded_kobo(uuid) to service_role;
