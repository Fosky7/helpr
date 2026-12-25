-- Helpr: one-time promotion of an administrator account.
--
-- The admin screens (Settlements and the review queue) decide access from the
-- stored profile role, and every server-side policy uses public.is_admin(),
-- which reads public.user_roles. This migration therefore keeps both in step:
--   * public.profiles.role -> 'admin'   (what the app reads to show/hide admin UI)
--   * public.user_roles     -> 'admin'  (what the database policies check)
--
-- The UPDATE below would normally be blocked by the profiles_guard_columns
-- trigger, because a migration runs without an authenticated administrator
-- (auth.uid() is null). The guard is therefore disabled for this single,
-- idempotent statement and immediately re-enabled. Re-running this script
-- changes nothing: rows that are already administrators are left alone.

alter table public.profiles disable trigger profiles_guard_columns;

-- If the account existed before profiles were populated, make sure a row exists.
insert into public.profiles (id, email, role)
select u.id, coalesce(u.email, ''), 'admin'::public.app_role
  from auth.users u
 where lower(u.email) = 'efosa.ighodaro@gmail.com'
   and not exists (select 1 from public.profiles p where p.id = u.id);

update public.profiles
   set role = 'admin'::public.app_role
 where lower(email) = 'efosa.ighodaro@gmail.com'
   and role is distinct from 'admin'::public.app_role;

-- The policies check user_roles, so the same account needs the admin grant.
insert into public.user_roles (user_id, role)
select p.id, 'admin'::public.app_role
  from public.profiles p
 where lower(p.email) = 'efosa.ighodaro@gmail.com'
   and not exists (
     select 1 from public.user_roles r
      where r.user_id = p.id and r.role = 'admin'::public.app_role
   );

alter table public.profiles enable trigger profiles_guard_columns;

-- ---------------------------------------------------------------------------
-- Hardening: administrative review and settlement data stays administrator-only
-- ---------------------------------------------------------------------------
-- These rules already exist from 20260101000000, 20260105000000 and
-- 20260106000000 and are re-asserted here so that the promotion and the access
-- rules ship together: only public.is_admin() may write the review workflow
-- tables or settlement rows, and anonymous clients may read none of them. A
-- requester still sees only their own settlement and their own report, which is
-- what the bill detail screen needs.

revoke all on public.settlements from anon;
revoke all on public.settlement_evidence from anon;
revoke all on public.settlement_events from anon;
revoke all on public.moderation_cases from anon;
revoke all on public.moderation_case_events from anon;
revoke all on public.moderation_holds from anon;
revoke all on public.verification_checks from anon;
revoke all on public.account_status_events from anon;

drop policy if exists "verification_checks admin all" on public.verification_checks;
create policy "verification_checks admin all"
  on public.verification_checks for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "moderation_cases admin insert" on public.moderation_cases;
create policy "moderation_cases admin insert"
  on public.moderation_cases for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "moderation_cases admin update" on public.moderation_cases;
create policy "moderation_cases admin update"
  on public.moderation_cases for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "settlements admin insert" on public.settlements;
create policy "settlements admin insert"
  on public.settlements for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "settlements admin update" on public.settlements;
create policy "settlements admin update"
  on public.settlements for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "settlement_evidence admin insert" on public.settlement_evidence;
create policy "settlement_evidence admin insert"
  on public.settlement_evidence for insert
  to authenticated
  with check (public.is_admin());

-- The review queue function refuses everyone who is not an administrator.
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
    raise exception 'Only an administrator may see the review queue.';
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
