-- Helpr: "swipe to help" interest records.
--
-- A right swipe is an EXPRESSION OF INTEREST only. Nothing in this file can
-- charge a donor: money only moves through the Paystack flow recorded in
-- 20260104000000_paystack_payments.sql, and only after the trusted backend has
-- verified the payment with Paystack.
--
-- This migration is applied before the payments module, so it depends only on
-- accounts (20260101) and bill requests (20260102). The link back to a paid
-- contribution is kept as a plain uuid so either module can be applied first.

do $$
begin
  create type public.contribution_intent_status as enum (
    'open',        -- the donor swiped right and is considering an amount
    'contributed', -- a verified contribution came out of this intent
    'dismissed',   -- the donor closed the panel without giving
    'expired'      -- the bill closed before the donor came back
  );
exception
  when duplicate_object then null;
end
$$;

create table if not exists public.contribution_intents (
  id uuid primary key default gen_random_uuid(),
  donor_id uuid not null references auth.users(id) on delete cascade,
  bill_request_id uuid not null references public.bill_requests(id) on delete cascade,
  -- The amount the donor was considering, as an exact integer number of kobo.
  -- Optional: a swipe alone never fixes an amount.
  amount_kobo bigint check (amount_kobo is null or amount_kobo > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  status public.contribution_intent_status not null default 'open',
  -- Set when a server-verified contribution comes out of this intent.
  contribution_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contribution_intents_contributed_has_contribution
    check (status <> 'contributed' or contribution_id is not null)
);

-- One open intent per donor per bill: repeated right swipes never pile up.
create unique index if not exists contribution_intents_one_open_per_bill
  on public.contribution_intents (donor_id, bill_request_id)
  where status = 'open';

create index if not exists contribution_intents_donor_idx
  on public.contribution_intents (donor_id, created_at desc);

create index if not exists contribution_intents_bill_idx
  on public.contribution_intents (bill_request_id);

drop trigger if exists contribution_intents_touch_updated_at on public.contribution_intents;
create trigger contribution_intents_touch_updated_at
  before update on public.contribution_intents
  for each row execute function public.touch_updated_at();

-- A donor may only open an intent, give up on it, or let it expire. It can never
-- be moved to another donor or another bill, and it can never claim a
-- contribution that does not exist.
create or replace function public.guard_contribution_intent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'open' then
      raise exception 'A contribution intent must start as open.';
    end if;
    if new.amount_kobo is not null and new.amount_kobo <= 0 then
      raise exception 'A contribution amount must be a positive number of kobo.';
    end if;
    if new.contribution_id is not null then
      raise exception 'A new contribution intent cannot point at a contribution.';
    end if;
    return new;
  end if;

  if new.donor_id is distinct from old.donor_id
     or new.bill_request_id is distinct from old.bill_request_id
     or new.currency is distinct from old.currency
     or new.created_at is distinct from old.created_at then
    raise exception 'A contribution intent cannot be moved to another donor or bill.';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'open' and new.status in ('contributed', 'dismissed', 'expired'))
      or (old.status = 'dismissed' and new.status = 'contributed')
    ) then
      raise exception 'Contribution intent cannot move from % to %.', old.status, new.status;
    end if;

    if new.status = 'contributed' and new.contribution_id is null then
      raise exception 'A contributed intent needs the verified contribution it came from.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists contribution_intents_guard on public.contribution_intents;
create trigger contribution_intents_guard
  before insert or update on public.contribution_intents
  for each row execute function public.guard_contribution_intent();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.contribution_intents enable row level security;

create policy "contribution_intents read own or admin"
  on public.contribution_intents for select
  to authenticated
  using (donor_id = auth.uid() or public.is_admin());

create policy "contribution_intents insert own"
  on public.contribution_intents for insert
  to authenticated
  with check (donor_id = auth.uid());

create policy "contribution_intents update own"
  on public.contribution_intents for update
  to authenticated
  using (donor_id = auth.uid() or public.is_admin())
  with check (donor_id = auth.uid() or public.is_admin());

revoke all on public.contribution_intents from anon;
revoke delete on public.contribution_intents from authenticated;
grant select, insert, update on public.contribution_intents to authenticated;

-- ---------------------------------------------------------------------------
-- Swiping right: record (or refresh) the donor's interest in one bill
-- ---------------------------------------------------------------------------

create or replace function public.express_contribution_interest(
  p_bill_request_id uuid,
  p_amount_kobo bigint default null
)
returns public.contribution_intents
language plpgsql
security definer
set search_path = public
as $$
declare
  v_donor uuid := auth.uid();
  v_bill public.bill_requests;
  created public.contribution_intents;
begin
  if v_donor is null then
    raise exception 'Sign in to support a bill.';
  end if;

  if p_bill_request_id is null then
    raise exception 'Choose a bill to support.';
  end if;

  if p_amount_kobo is not null and p_amount_kobo <= 0 then
    raise exception 'A contribution amount must be a positive number of kobo.';
  end if;

  if exists (
    select 1 from public.profiles p
    where p.id = v_donor and p.suspended_at is not null
  ) then
    raise exception 'This account is suspended and cannot support bills.';
  end if;

  select * into v_bill from public.bill_requests where id = p_bill_request_id;
  if not found then
    raise exception 'Bill request not found.';
  end if;

  if v_bill.requester_id = v_donor then
    raise exception 'You cannot contribute to your own bill request.';
  end if;

  if v_bill.status not in ('approved', 'funding_in_progress') then
    raise exception 'This bill request is not open for contributions.';
  end if;

  insert into public.contribution_intents (donor_id, bill_request_id, amount_kobo)
  values (v_donor, p_bill_request_id, p_amount_kobo)
  on conflict (donor_id, bill_request_id) where status = 'open'
  do update
     set amount_kobo = coalesce(excluded.amount_kobo, public.contribution_intents.amount_kobo),
         updated_at = now()
  returning * into created;

  return created;
end;
$$;

revoke all on function public.express_contribution_interest(uuid, bigint) from public;
revoke all on function public.express_contribution_interest(uuid, bigint) from anon;
grant execute on function public.express_contribution_interest(uuid, bigint) to authenticated;

-- Closing the panel without giving. Runs with the caller's rights, so row level
-- security makes sure a donor can only dismiss their own intent.
create or replace function public.dismiss_contribution_interest(p_intent_id uuid)
returns public.contribution_intents
language plpgsql
security invoker
set search_path = public
as $$
declare
  updated_row public.contribution_intents;
begin
  if auth.uid() is null then
    raise exception 'Sign in to update your support list.';
  end if;

  update public.contribution_intents
     set status = 'dismissed'
   where id = p_intent_id
     and donor_id = auth.uid()
     and status = 'open'
  returning * into updated_row;

  if updated_row.id is null then
    raise exception 'Contribution intent not found.';
  end if;

  return updated_row;
end;
$$;

revoke all on function public.dismiss_contribution_interest(uuid) from public;
revoke all on function public.dismiss_contribution_interest(uuid) from anon;
grant execute on function public.dismiss_contribution_interest(uuid) to authenticated;
