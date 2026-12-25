-- Helpr: notify people who follow (saved) a bill when it is approved or paid.
--
-- Followers are the rows in `saved_bill_requests`. When an administrator
-- approves a submitted bill, or records that the verified issuer has been paid
-- (the bill moves to `bill_settled`), every follower receives one in-app
-- notification through the trusted `create_notification` entry point, with a
-- dedupe key so a retried update can never duplicate it. The requester and the
-- locked example-bill owner are never notified about their own bill.

create or replace function public.notify_followers_bill_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  follower record;
  v_kind public.notification_kind;
  v_title text;
  v_body text;
  v_label text;
begin
  if tg_op <> 'UPDATE' then
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status not in ('approved', 'bill_settled') then
    return new;
  end if;

  -- The example-bill system row and the requester are not followers.
  v_label := coalesce(
    nullif(trim(coalesce(new.issuer_name, '')), ''),
    nullif(trim(coalesce(new.category::text, '')), ''),
    'A bill'
  );

  if new.status = 'approved' then
    v_kind := 'request_status'::public.notification_kind;
    v_title := 'A bill you follow was approved';
    v_body := v_label || ' passed review and is now live on Helpr. You can help towards it or keep watching.';
  else
    v_kind := 'settlement_update'::public.notification_kind;
    v_title := 'A bill you follow has been paid';
    v_body := v_label || ' has been settled with the bill issuer. Thank you for following it.';
  end if;

  for follower in
    select distinct s.user_id
      from public.saved_bill_requests s
     where s.bill_request_id = new.id
       and s.user_id <> new.requester_id
  loop
    perform public.create_notification(
      follower.user_id,
      v_kind,
      v_title,
      v_body,
      jsonb_build_object(
        'bill_request_id', new.id,
        'status', new.status,
        'followed', true
      ),
      new.id,
      null,
      null,
      null,
      null,
      'follower:' || new.id::text || ':' || new.status::text || ':' || follower.user_id::text
    );
  end loop;

  return new;
end;
$$;

revoke all on function public.notify_followers_bill_update() from public;
revoke all on function public.notify_followers_bill_update() from anon;

drop trigger if exists bill_requests_notify_followers on public.bill_requests;
create trigger bill_requests_notify_followers
  after update on public.bill_requests
  for each row execute function public.notify_followers_bill_update();
