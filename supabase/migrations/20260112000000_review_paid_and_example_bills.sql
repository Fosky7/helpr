-- Helpr: marking a reviewed bill as paid (settled) and seeding example bills.
--
-- This migration adds:
--   * `bill_requests.is_example` so the app can tell seeded example bills apart
--     from real submissions (they are real rows, clearly labelled).
--   * `public.mark_bill_paid(...)` so an administrator can record that the
--     verified issuer has been paid, moving the request to `bill_settled`.
--   * A relaxed state guard so an administrator may settle directly from an
--     approved or funded state; requesters still can never self-settle.
--   * `public.bill_funding_totals`: a publicly readable per-bill total that is
--     refreshed by trigger and published to realtime, so live progress can be
--     observed by any signed-in member without weakening privacy on
--     `bill_requests` or `contributions`.

-- ---------------------------------------------------------------------------
-- Example flag
-- ---------------------------------------------------------------------------

alter table public.bill_requests
  add column if not exists is_example boolean not null default false;

create index if not exists bill_requests_example_idx
  on public.bill_requests (is_example) where is_example;

-- ---------------------------------------------------------------------------
-- State machine: allow an administrator to settle an approved/funded bill.
-- Requesters remain locked out of funding and settlement transitions.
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
    -- Seeded example bills are inserted already approved and clearly labelled.
    if new.is_example then
      if new.submitted_at is null then
        new.submitted_at := now();
      end if;
      if new.reviewed_at is null and new.status in ('under_review', 'approved', 'rejected') then
        new.reviewed_at := now();
      end if;
      if new.consent_accepted and new.consent_accepted_at is null then
        new.consent_accepted_at := now();
      end if;
      if new.status = 'fully_funded' and new.funded_at is null then
        new.funded_at := now();
      end if;
      if new.status = 'bill_settled' and new.settled_at is null then
        new.settled_at := now();
      end if;
      return new;
    end if;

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
      or (old.status = 'approved' and new.status in ('funding_in_progress', 'fully_funded', 'bill_settled', 'cancelled'))
      or (old.status = 'funding_in_progress' and new.status in ('fully_funded', 'approved', 'bill_settled', 'cancelled'))
      or (old.status = 'fully_funded' and new.status in ('payment_processing', 'funding_in_progress', 'bill_settled', 'cancelled'))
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

-- ---------------------------------------------------------------------------
-- Mark a bill as paid (settled with the verified issuer)
-- ---------------------------------------------------------------------------

create or replace function public.mark_bill_paid(
  target uuid,
  note text default null
)
returns public.bill_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  rec public.bill_requests;
  updated_row public.bill_requests;
  clean_note text := nullif(trim(coalesce(note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only an administrator may mark a bill as paid.';
  end if;

  select * into rec from public.bill_requests where id = target for update;
  if not found then
    raise exception 'Bill request not found.';
  end if;

  if rec.status = 'bill_settled' then
    return rec;
  end if;

  if rec.status not in ('approved', 'funding_in_progress', 'fully_funded', 'payment_processing') then
    raise exception 'Only an approved or funded bill can be marked as paid.';
  end if;

  update public.bill_requests
     set status = 'bill_settled',
         settled_at = coalesce(settled_at, now()),
         reviewed_by = coalesce(reviewed_by, auth.uid())
   where id = target
  returning * into updated_row;

  insert into public.admin_audit_log (actor_id, action, subject_table, subject_id, reason, details)
  values (
    auth.uid(),
    'bill_request.marked_paid',
    'bill_requests',
    target,
    clean_note,
    jsonb_build_object(
      'amount_kobo', updated_row.amount_kobo,
      'category', updated_row.category,
      'requester_id', updated_row.requester_id,
      'previous_status', rec.status
    )
  );

  return updated_row;
end;
$$;

revoke all on function public.mark_bill_paid(uuid, text) from public;
revoke all on function public.mark_bill_paid(uuid, text) from anon;
grant execute on function public.mark_bill_paid(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Public discovery view: expose the example flag, the live total and settled
-- bills (a paid bill keeps its page and shows its settled state).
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
    b.updated_at,
    b.is_example,
    coalesce(public.bill_request_funded_kobo(b.id), 0) as funded_kobo,
    b.settled_at
  from public.bill_requests b
  left join public.profiles p on p.id = b.requester_id
  where b.status in ('approved', 'funding_in_progress', 'fully_funded',
                     'payment_processing', 'bill_settled')
    and p.suspended_at is null
    and not exists (
      select 1 from public.moderation_holds h
      where h.bill_request_id = b.id and h.active
    );

revoke all on public.public_bill_requests from anon;
grant select on public.public_bill_requests to authenticated;

-- ---------------------------------------------------------------------------
-- Public per-bill funding totals, refreshed by trigger and read by everyone
-- signed in so live progress can move without opening private tables.
-- ---------------------------------------------------------------------------

create table if not exists public.bill_funding_totals (
  bill_request_id uuid primary key references public.bill_requests(id) on delete cascade,
  funded_kobo bigint not null default 0 check (funded_kobo >= 0),
  updated_at timestamptz not null default now()
);

alter table public.bill_funding_totals enable row level security;

drop policy if exists "bill_funding_totals read signed in" on public.bill_funding_totals;
create policy "bill_funding_totals read signed in"
  on public.bill_funding_totals for select
  to authenticated
  using (true);

revoke all on public.bill_funding_totals from anon;
revoke insert, update, delete on public.bill_funding_totals from authenticated;
grant select on public.bill_funding_totals to authenticated;

create or replace function public.refresh_bill_funding_total(p_bill_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_bill_request_id is null then
    return;
  end if;

  if not exists (select 1 from public.bill_requests b where b.id = p_bill_request_id) then
    return;
  end if;

  insert into public.bill_funding_totals (bill_request_id, funded_kobo, updated_at)
  values (p_bill_request_id, coalesce(public.bill_request_funded_kobo(p_bill_request_id), 0), now())
  on conflict (bill_request_id) do update
     set funded_kobo = excluded.funded_kobo,
         updated_at = now();
end;
$$;

revoke all on function public.refresh_bill_funding_total(uuid) from public;
revoke all on function public.refresh_bill_funding_total(uuid) from anon;

create or replace function public.sync_bill_funding_total()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_bill_funding_total(old.bill_request_id);
    return null;
  end if;

  perform public.refresh_bill_funding_total(new.bill_request_id);

  if tg_op = 'UPDATE' and old.bill_request_id is distinct from new.bill_request_id then
    perform public.refresh_bill_funding_total(old.bill_request_id);
  end if;

  return null;
end;
$$;

drop trigger if exists contributions_sync_funding_total on public.contributions;
create trigger contributions_sync_funding_total
  after insert or update or delete on public.contributions
  for each row execute function public.sync_bill_funding_total();

-- ---------------------------------------------------------------------------
-- Example bills: real rows flagged `is_example`, owned by a locked system
-- account that can never sign in. The app also carries a client-side fallback.
-- ---------------------------------------------------------------------------

do $$
declare
  v_owner uuid := '11111111-1111-4111-8111-111111111111';
begin
  if exists (select 1 from public.bill_requests where is_example) then
    return;
  end if;

  begin
    insert into auth.users (
      id, instance_id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at
    )
    values (
      v_owner,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'examples@helpr.ng',
      '',
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"first_name":"Helpr Examples"}'::jsonb,
      now(),
      now()
    )
    on conflict (id) do nothing;
  exception
    when others then
      raise notice 'Helpr example owner account could not be created: %', sqlerrm;
  end;

  if not exists (select 1 from auth.users where id = v_owner) then
    raise notice 'Skipping example bills: owner account unavailable.';
    return;
  end if;

  insert into public.profiles (id, email, first_name)
  values (v_owner, 'examples@helpr.ng', 'Helpr Examples')
  on conflict (id) do nothing;

  insert into public.bill_requests (
    requester_id, display_name, category, amount_kobo, issuer_name, due_date,
    explanation, consent_accepted, status, submitted_at, reviewed_at, reviewed_by,
    is_example
  )
  values
    (
      v_owner, 'Example bill', 'electricity', 1850000, 'Ikeja Electric', current_date + 7,
      'Example bill: this is a ready-made sample showing how a monthly electricity request looks on Helpr. It is clearly marked as an example and is not a real person.',
      true, 'approved', now(), now(), v_owner, true
    ),
    (
      v_owner, 'Example bill', 'healthcare', 4500000, 'St Mary''s Community Clinic', current_date + 3,
      'Example bill: a sample clinic invoice showing how a medical request appears on Helpr. Real requests are submitted by a requester and reviewed by our team.',
      true, 'approved', now(), now(), v_owner, true
    ),
    (
      v_owner, 'Example bill', 'education', 3200000, 'Grace Model College', current_date + 10,
      'Example bill: a sample school fee request used to show how education bills look on Helpr. Examples are labelled so nobody mistakes them for a real appeal.',
      true, 'approved', now(), now(), v_owner, true
    ),
    (
      v_owner, 'Example bill', 'water', 900000, 'Lagos Water Corporation', current_date + 5,
      'Example bill: a sample water board bill that shows how a utility request looks on Helpr. Example bills are marked in the feed and on the bill page.',
      true, 'approved', now(), now(), v_owner, true
    );
end;
$$;

-- Backfill totals for every existing bill (including the seeded examples).
insert into public.bill_funding_totals (bill_request_id, funded_kobo, updated_at)
select b.id, coalesce(public.bill_request_funded_kobo(b.id), 0), now()
  from public.bill_requests b
on conflict (bill_request_id) do nothing;
