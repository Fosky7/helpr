-- Helpr: the donor leaderboard.
--
-- Donations are private rows in `public.contributions` (a donor only reads
-- their own). The leaderboard therefore reads through one read-only function
-- that returns nothing but a rank, a display name, an avatar and a verified
-- total — never an amount-per-bill, a payment reference or an email.

create or replace function public.donor_leaderboard(
  p_limit integer default 50,
  p_viewer uuid default null
)
returns table (
  rank bigint,
  donor_id uuid,
  display_name text,
  avatar_url text,
  total_kobo bigint,
  gifts bigint,
  is_viewer boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with totals as (
    select
      c.donor_id,
      sum(c.amount_kobo)::bigint as total_kobo,
      count(*)::bigint as gifts
    from public.contributions c
    where c.donor_id is not null
      and c.status in ('paid_verified', 'settlement_pending', 'settled')
    group by c.donor_id
  ),
  ranked as (
    select
      row_number() over (order by t.total_kobo desc, t.donor_id asc) as rank,
      t.donor_id,
      coalesce(
        nullif(trim(coalesce(p.display_name, '')), ''),
        nullif(trim(coalesce(p.first_name, '')), ''),
        'A Helpr donor'
      ) as display_name,
      p.avatar_url,
      t.total_kobo,
      t.gifts
    from totals t
    join public.profiles p on p.id = t.donor_id
    where p.suspended_at is null
  )
  select
    r.rank,
    r.donor_id,
    r.display_name,
    r.avatar_url,
    r.total_kobo,
    r.gifts,
    (p_viewer is not null and r.donor_id = p_viewer) as is_viewer
  from ranked r
  where r.rank <= greatest(1, least(coalesce(p_limit, 50), 200))
     or (p_viewer is not null and r.donor_id = p_viewer)
  order by r.rank asc;
$$;

revoke all on function public.donor_leaderboard(integer, uuid) from public;
revoke all on function public.donor_leaderboard(integer, uuid) from anon;
grant execute on function public.donor_leaderboard(integer, uuid) to authenticated;
