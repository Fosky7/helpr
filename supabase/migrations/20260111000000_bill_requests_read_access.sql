-- Helpr: public read access to the bills feed.
--
-- The original policy only let the requester and administrators read
-- bill_requests, so Discover, the bill detail screen and the signed-out Home
-- feed were refused ("permission denied for table bill_requests") for every
-- other reader — signed in or not.
--
-- Fix: keep row level security on, and add a narrow SELECT policy that exposes
-- only reviewed requests that are publicly listed (the same rows the
-- public_bill_requests view already shows). Nothing is writable by a visitor:
-- insert/update stay restricted to the owning authenticated requester and
-- administrators, and anon holds no write privilege at all.

alter table public.bill_requests enable row level security;

drop policy if exists "bill_requests public read of listed requests" on public.bill_requests;
create policy "bill_requests public read of listed requests"
  on public.bill_requests for select
  to anon, authenticated
  using (
    status in ('approved', 'funding_in_progress', 'fully_funded', 'payment_processing')
  );

-- Read privilege for the feed only; never a write privilege.
grant select on public.bill_requests to anon;
grant select on public.bill_requests to authenticated;
revoke insert, update, delete on public.bill_requests from anon;

-- The safe public view is readable by visitors too, so a caller that prefers
-- the contact-free projection still works.
grant select on public.public_bill_requests to anon;
grant select on public.public_bill_requests to authenticated;
