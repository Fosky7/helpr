-- Helpr: notifications, push devices and push preferences.
--
-- Notifications are written only by trusted server-side code (security definer
-- triggers and backend functions). A client may read its own notifications and
-- mark them as read, nothing more. Push tokens belong to exactly one account at
-- a time, and a user can switch each notification category on or off.

do $$
begin
  create type public.notification_kind as enum (
    'contribution_received',
    'contribution_verified',
    'bill_fully_funded',
    'request_status',
    'settlement_update',
    'refund_update',
    'dispute_update',
    'account_security',
    'system'
  );
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.notification_delivery_status as enum (
    'queued',    -- waiting for the backend to hand it to Expo push
    'sent',      -- Expo accepted the message
    'failed',    -- delivery attempt failed; may be retried
    'skipped'    -- not sent (empty token, quiet hours, disabled preference)
  );
exception
  when duplicate_object then null;
end
$$;

-- ---------------------------------------------------------------------------
-- Preferences: one row per user, created with the profile
-- ---------------------------------------------------------------------------

create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  -- Master switch for push delivery. In-app notifications are always recorded.
  push_enabled boolean not null default true,
  contributions boolean not null default true,
  request_updates boolean not null default true,
  settlements boolean not null default true,
  refunds boolean not null default true,
  disputes boolean not null default true,
  product_updates boolean not null default false,
  -- Optional quiet hours (0-23, local device time enforced by the backend).
  quiet_hours_start smallint check (quiet_hours_start is null or quiet_hours_start between 0 and 23),
  quiet_hours_end smallint check (quiet_hours_end is null or quiet_hours_end between 0 and 23),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_preferences_quiet_hours_pair
    check ((quiet_hours_start is null) = (quiet_hours_end is null))
);

drop trigger if exists notification_preferences_touch_updated_at on public.notification_preferences;
create trigger notification_preferences_touch_updated_at
  before update on public.notification_preferences
  for each row execute function public.touch_updated_at();

-- Every new profile gets default preferences; the client never inserts one itself.
create or replace function public.create_default_notification_preferences()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notification_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists profiles_default_notification_preferences on public.profiles;
create trigger profiles_default_notification_preferences
  after insert on public.profiles
  for each row execute function public.create_default_notification_preferences();

-- ---------------------------------------------------------------------------
-- Push devices (Expo push tokens)
-- ---------------------------------------------------------------------------

create table if not exists public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  expo_push_token text not null unique
    check (length(trim(expo_push_token)) between 8 and 255),
  platform text not null check (platform in ('android', 'ios')),
  device_id text,
  app_version text,
  active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_devices_user_idx
  on public.push_devices (user_id) where active;

drop trigger if exists push_devices_touch_updated_at on public.push_devices;
create trigger push_devices_touch_updated_at
  before update on public.push_devices
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Notifications (in-app inbox)
-- ---------------------------------------------------------------------------

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  kind public.notification_kind not null,
  title text not null check (length(trim(title)) between 1 and 160),
  body text not null check (length(trim(body)) between 1 and 1000),
  data jsonb not null default '{}'::jsonb,
  bill_request_id uuid,
  contribution_id uuid,
  refund_request_id uuid references public.refund_requests(id) on delete set null,
  dispute_id uuid references public.disputes(id) on delete set null,
  settlement_id uuid references public.settlements(id) on delete set null,
  -- Optional idempotency key so a retried trigger or webhook cannot duplicate a
  -- notification. NULL values are allowed many times over (Postgres unique rule).
  dedupe_key text unique,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_recipient_created_idx
  on public.notifications (recipient_id, created_at desc);

create index if not exists notifications_recipient_unread_idx
  on public.notifications (recipient_id)
  where read_at is null;

-- A notification's content is immutable: the only thing a client may change is
-- marking it as read, and a read notification cannot be un-read by the client.
create or replace function public.guard_notification_update()
returns trigger
language plpgsql
as $$
begin
  if new.recipient_id is distinct from old.recipient_id
     or new.kind is distinct from old.kind
     or new.title is distinct from old.title
     or new.body is distinct from old.body
     or new.data is distinct from old.data
     or new.bill_request_id is distinct from old.bill_request_id
     or new.contribution_id is distinct from old.contribution_id
     or new.refund_request_id is distinct from old.refund_request_id
     or new.dispute_id is distinct from old.dispute_id
     or new.settlement_id is distinct from old.settlement_id
     or new.dedupe_key is distinct from old.dedupe_key
     or new.created_at is distinct from old.created_at then
    raise exception 'A notification can only be marked as read.';
  end if;

  if new.read_at is null then
    new.read_at := old.read_at;
  end if;

  return new;
end;
$$;

drop trigger if exists notifications_guard_update on public.notifications;
create trigger notifications_guard_update
  before update on public.notifications
  for each row execute function public.guard_notification_update();

-- ---------------------------------------------------------------------------
-- Delivery attempts (push dispatch queue and history)
-- ---------------------------------------------------------------------------

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid references public.push_devices(id) on delete set null,
  channel text not null default 'push' check (channel in ('push')),
  status public.notification_delivery_status not null default 'queued',
  attempts integer not null default 0 check (attempts >= 0),
  provider_message_id text,
  error_message text,
  attempted_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notification_deliveries_queued_idx
  on public.notification_deliveries (created_at)
  where status = 'queued';

create index if not exists notification_deliveries_notification_idx
  on public.notification_deliveries (notification_id);

-- One delivery row per notification and device, so a retried dispatch is idempotent.
create unique index if not exists notification_deliveries_once
  on public.notification_deliveries (notification_id, device_id, channel)
  where device_id is not null;

-- ---------------------------------------------------------------------------
-- Category mapping and the single trusted creation entry point
-- ---------------------------------------------------------------------------

create or replace function public.notification_category(p_kind public.notification_kind)
returns text
language sql
immutable
as $$
  select case p_kind
    when 'contribution_received' then 'contributions'
    when 'contribution_verified' then 'contributions'
    when 'bill_fully_funded' then 'request_updates'
    when 'request_status' then 'request_updates'
    when 'settlement_update' then 'settlements'
    when 'refund_update' then 'refunds'
    when 'dispute_update' then 'disputes'
    else 'always'
  end;
$$;

-- Records an in-app notification and, when the recipient allows it, queues one
-- push delivery per active device. Runs as the definer so triggers and backend
-- functions can call it, but it is not executable by app clients.
create or replace function public.create_notification(
  p_recipient uuid,
  p_kind public.notification_kind,
  p_title text,
  p_body text,
  p_data jsonb default '{}'::jsonb,
  p_bill_request_id uuid default null,
  p_contribution_id uuid default null,
  p_refund_request_id uuid default null,
  p_dispute_id uuid default null,
  p_settlement_id uuid default null,
  p_dedupe_key text default null
)
returns public.notifications
language plpgsql
security definer
set search_path = public
as $$
declare
  created public.notifications;
  pref public.notification_preferences;
  allow_push boolean := false;
  category text := public.notification_category(p_kind);
begin
  if p_recipient is null then
    return null;
  end if;

  if length(trim(coalesce(p_title, ''))) = 0 or length(trim(coalesce(p_body, ''))) = 0 then
    raise exception 'A notification needs a title and a body.';
  end if;

  -- Suspended accounts still hear about account security and system notices.
  if p_kind not in ('account_security', 'system') and exists (
    select 1 from public.profiles p
    where p.id = p_recipient and p.suspended_at is not null
  ) then
    return null;
  end if;

  insert into public.notifications
    (recipient_id, kind, title, body, data, bill_request_id, contribution_id,
     refund_request_id, dispute_id, settlement_id, dedupe_key)
  values
    (p_recipient, p_kind, trim(p_title), trim(p_body), coalesce(p_data, '{}'::jsonb),
     p_bill_request_id, p_contribution_id, p_refund_request_id, p_dispute_id,
     p_settlement_id, nullif(trim(coalesce(p_dedupe_key, '')), ''))
  on conflict (dedupe_key) do nothing
  returning * into created;

  if created.id is null then
    -- Already notified with the same dedupe key.
    return null;
  end if;

  select * into pref from public.notification_preferences where user_id = p_recipient;

  allow_push := coalesce(pref.push_enabled, true)
    and case category
      when 'contributions' then coalesce(pref.contributions, true)
      when 'request_updates' then coalesce(pref.request_updates, true)
      when 'settlements' then coalesce(pref.settlements, true)
      when 'refunds' then coalesce(pref.refunds, true)
      when 'disputes' then coalesce(pref.disputes, true)
      else true
    end;

  if allow_push then
    insert into public.notification_deliveries (notification_id, recipient_id, device_id, channel, status)
    select created.id, p_recipient, d.id, 'push', 'queued'
    from public.push_devices d
    where d.user_id = p_recipient and d.active
    on conflict (notification_id, device_id, channel) do nothing;
  end if;

  return created;
end;
$$;

revoke all on function public.create_notification(
  uuid, public.notification_kind, text, text, jsonb, uuid, uuid, uuid, uuid, uuid, text
) from public;
revoke all on function public.create_notification(
  uuid, public.notification_kind, text, text, jsonb, uuid, uuid, uuid, uuid, uuid, text
) from anon;
revoke all on function public.create_notification(
  uuid, public.notification_kind, text, text, jsonb, uuid, uuid, uuid, uuid, uuid, text
) from authenticated;

-- ---------------------------------------------------------------------------
-- Settlement status -> requester notification
-- ---------------------------------------------------------------------------

create or replace function public.notify_settlement_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text;
  v_body text;
begin
  if new.requester_id is null then
    return new;
  end if;

  if tg_op <> 'UPDATE' or new.status is not distinct from old.status then
    return new;
  end if;

  v_title := case new.status
    when 'pending' then 'Your bill is fully funded'
    when 'approved' then 'Your bill payout was approved'
    when 'processing' then 'Your bill payment is on its way'
    when 'paid_out' then 'Your bill has been settled'
    when 'failed' then 'We could not settle your bill yet'
    when 'cancelled' then 'Your bill settlement was cancelled'
    else 'Your bill settlement was updated'
  end;

  v_body := case new.status
    when 'pending' then 'Our team is reviewing the payout to the bill issuer.'
    when 'approved' then 'We have authorised the payment to the verified bill issuer.'
    when 'processing' then 'The transfer is being processed by Paystack.'
    when 'paid_out' then 'The bill issuer has confirmed the bill is settled. Open Helpr to see the details.'
    when 'failed' then 'The transfer to the bill issuer did not go through. Our team is reviewing it.'
    when 'cancelled' then 'This bill is no longer eligible for settlement. Our team will contact you.'
    else 'Open Helpr to follow the settlement journey.'
  end;

  perform public.create_notification(
    new.requester_id,
    'settlement_update'::public.notification_kind,
    v_title,
    v_body,
    jsonb_build_object(
      'settlement_id', new.id,
      'bill_request_id', new.bill_request_id,
      'status', new.status
    ),
    new.bill_request_id,
    null,
    null,
    null,
    new.id,
    'settlement:' || new.id::text || ':' || new.status::text
  );

  return new;
end;
$$;

drop trigger if exists settlements_notify_status on public.settlements;
create trigger settlements_notify_status
  after update on public.settlements
  for each row execute function public.notify_settlement_status_change();

-- ---------------------------------------------------------------------------
-- Refund status -> donor notification
-- ---------------------------------------------------------------------------

create or replace function public.notify_refund_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recipient uuid := coalesce(new.donor_id, new.requested_by);
  v_title text;
  v_body text;
begin
  if v_recipient is null then
    return new;
  end if;

  if tg_op <> 'UPDATE' or new.status is not distinct from old.status then
    return new;
  end if;

  v_title := case new.status
    when 'under_review' then 'Your refund request is being reviewed'
    when 'approved' then 'Your refund was approved'
    when 'processing' then 'Your refund is on its way back to you'
    when 'completed' then 'Your refund has been completed'
    when 'rejected' then 'Your refund request was declined'
    when 'cancelled' then 'Your refund request was cancelled'
    else 'Your refund request was updated'
  end;

  v_body := case new.status
    when 'under_review' then 'Our team is looking into your refund request.'
    when 'approved' then 'We have authorised the refund. It will be submitted to Paystack shortly.'
    when 'processing' then 'Paystack is processing the refund to your original payment method.'
    when 'completed' then 'Paystack confirmed the money was returned to your original payment method.'
    when 'rejected' then coalesce(
      nullif(trim(coalesce(new.decision_note, '')), ''),
      'Open Helpr to see the reason recorded by our team.'
    )
    when 'cancelled' then coalesce(
      nullif(trim(coalesce(new.decision_note, '')), ''),
      'This refund request no longer applies.'
    )
    else 'Open Helpr to follow your refund.'
  end;

  perform public.create_notification(
    v_recipient,
    'refund_update'::public.notification_kind,
    v_title,
    v_body,
    jsonb_build_object(
      'refund_request_id', new.id,
      'bill_request_id', new.bill_request_id,
      'contribution_id', new.contribution_id,
      'status', new.status
    ),
    new.bill_request_id,
    new.contribution_id,
    new.id,
    null,
    new.settlement_id,
    'refund:' || new.id::text || ':' || new.status::text
  );

  return new;
end;
$$;

drop trigger if exists refund_requests_notify_status on public.refund_requests;
create trigger refund_requests_notify_status
  after update on public.refund_requests
  for each row execute function public.notify_refund_status_change();

-- ---------------------------------------------------------------------------
-- Dispute status and conversation -> notifications
-- ---------------------------------------------------------------------------

create or replace function public.notify_dispute_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text;
  v_body text;
begin
  if new.raised_by is null then
    return new;
  end if;

  if tg_op <> 'UPDATE' or new.status is not distinct from old.status then
    return new;
  end if;

  v_title := case new.status
    when 'under_review' then 'Your report is being reviewed'
    when 'awaiting_information' then 'We need more information about your report'
    when 'resolved' then 'Your report has been resolved'
    when 'closed' then 'Your report has been closed'
    when 'withdrawn' then 'Your report was withdrawn'
    else 'Your report was updated'
  end;

  v_body := case new.status
    when 'awaiting_information' then 'Open Helpr to see what our team needs from you.'
    when 'resolved' then coalesce(
      nullif(trim(coalesce(new.resolution_note, '')), ''),
      'Our team recorded a resolution. Open Helpr to see the details.'
    )
    when 'closed' then 'This report is now closed. The original payment history is kept intact.'
    when 'withdrawn' then 'You withdrew this report. You can open a new one if something changes.'
    else 'Open Helpr to follow your report.'
  end;

  perform public.create_notification(
    new.raised_by,
    'dispute_update'::public.notification_kind,
    v_title,
    v_body,
    jsonb_build_object(
      'dispute_id', new.id,
      'bill_request_id', new.bill_request_id,
      'contribution_id', new.contribution_id,
      'status', new.status,
      'resolution', new.resolution
    ),
    new.bill_request_id,
    new.contribution_id,
    new.refund_request_id,
    new.id,
    null,
    'dispute:' || new.id::text || ':' || new.status::text
  );

  return new;
end;
$$;

drop trigger if exists disputes_notify_status on public.disputes;
create trigger disputes_notify_status
  after update on public.disputes
  for each row execute function public.notify_dispute_status_change();

-- A reply from support notifies the person who raised the dispute; a reply from
-- that person notifies the support team. Internal notes notify nobody.
create or replace function public.notify_dispute_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.disputes;
  admin_row record;
begin
  if new.internal then
    return new;
  end if;

  select * into d from public.disputes where id = new.dispute_id;
  if not found then
    return new;
  end if;

  if new.author_role in ('admin', 'moderator') then
    if d.raised_by is not null
       and (new.author_id is null or new.author_id <> d.raised_by) then
      perform public.create_notification(
        d.raised_by,
        'dispute_update'::public.notification_kind,
        'Helpr support replied about your report',
        substring(new.body from 1 for 300),
        jsonb_build_object('dispute_id', d.id, 'bill_request_id', d.bill_request_id),
        d.bill_request_id,
        d.contribution_id,
        d.refund_request_id,
        d.id,
        null,
        'dispute_message:' || new.id::text || ':' || d.raised_by::text
      );
    end if;
  else
    for admin_row in
      select distinct r.user_id
      from public.user_roles r
      where r.role in ('admin', 'moderator')
        and (new.author_id is null or r.user_id <> new.author_id)
    loop
      perform public.create_notification(
        admin_row.user_id,
        'dispute_update'::public.notification_kind,
        'New message on a report',
        substring(new.body from 1 for 300),
        jsonb_build_object('dispute_id', d.id, 'bill_request_id', d.bill_request_id),
        d.bill_request_id,
        d.contribution_id,
        d.refund_request_id,
        d.id,
        null,
        'dispute_message:' || new.id::text || ':' || admin_row.user_id::text
      );
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists dispute_messages_notify on public.dispute_messages;
create trigger dispute_messages_notify
  after insert on public.dispute_messages
  for each row execute function public.notify_dispute_message();

-- ---------------------------------------------------------------------------
-- Device registration and notification actions (callable by signed-in users)
-- ---------------------------------------------------------------------------

-- A push token can only belong to one account. Signing in on a shared phone
-- moves the token to the new account and leaves the old one untouched otherwise.
create or replace function public.register_push_device(
  p_token text,
  p_platform text,
  p_device_id text default null,
  p_app_version text default null
)
returns public.push_devices
language plpgsql
security definer
set search_path = public
as $$
declare
  created public.push_devices;
begin
  if auth.uid() is null then
    raise exception 'Sign in to register a device for notifications.';
  end if;

  if length(trim(coalesce(p_token, ''))) < 8 then
    raise exception 'A valid push token is required.';
  end if;

  if p_platform is null or p_platform not in ('android', 'ios') then
    raise exception 'Unsupported platform.';
  end if;

  delete from public.push_devices
   where expo_push_token = trim(p_token)
     and user_id <> auth.uid();

  insert into public.push_devices
    (user_id, expo_push_token, platform, device_id, app_version, active, last_seen_at)
  values
    (auth.uid(), trim(p_token), p_platform,
     nullif(trim(coalesce(p_device_id, '')), ''),
     nullif(trim(coalesce(p_app_version, '')), ''),
     true, now())
  on conflict (expo_push_token) do update
     set user_id = auth.uid(),
         platform = excluded.platform,
         device_id = coalesce(excluded.device_id, public.push_devices.device_id),
         app_version = coalesce(excluded.app_version, public.push_devices.app_version),
         active = true,
         last_seen_at = now()
  returning * into created;

  return created;
end;
$$;

revoke all on function public.register_push_device(text, text, text, text) from public;
revoke all on function public.register_push_device(text, text, text, text) from anon;
grant execute on function public.register_push_device(text, text, text, text) to authenticated;

create or replace function public.unregister_push_device(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  removed boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Sign in to manage notification devices.';
  end if;

  delete from public.push_devices
   where expo_push_token = trim(coalesce(p_token, ''))
     and user_id = auth.uid();

  removed := found;
  return removed;
end;
$$;

revoke all on function public.unregister_push_device(text) from public;
revoke all on function public.unregister_push_device(text) from anon;
grant execute on function public.unregister_push_device(text) to authenticated;

create or replace function public.mark_notification_read(p_id uuid)
returns public.notifications
language plpgsql
security invoker
set search_path = public
as $$
declare
  updated_row public.notifications;
begin
  if auth.uid() is null then
    raise exception 'Sign in to read notifications.';
  end if;

  update public.notifications
     set read_at = coalesce(read_at, now())
   where id = p_id
     and recipient_id = auth.uid()
  returning * into updated_row;

  if updated_row.id is null then
    raise exception 'Notification not found.';
  end if;

  return updated_row;
end;
$$;

revoke all on function public.mark_notification_read(uuid) from public;
revoke all on function public.mark_notification_read(uuid) from anon;
grant execute on function public.mark_notification_read(uuid) to authenticated;

create or replace function public.mark_all_notifications_read()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  changed integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in to read notifications.';
  end if;

  update public.notifications
     set read_at = now()
   where recipient_id = auth.uid()
     and read_at is null;

  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke all on function public.mark_all_notifications_read() from public;
revoke all on function public.mark_all_notifications_read() from anon;
grant execute on function public.mark_all_notifications_read() to authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.notification_preferences enable row level security;
alter table public.push_devices enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_deliveries enable row level security;

-- Preferences: each user reads and changes only their own.
create policy "notification_preferences read own"
  on public.notification_preferences for select
  to authenticated
  using (user_id = auth.uid());

create policy "notification_preferences insert own"
  on public.notification_preferences for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "notification_preferences update own"
  on public.notification_preferences for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Push devices: each user sees and manages only their own; admins may inspect.
create policy "push_devices read own or admin"
  on public.push_devices for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

create policy "push_devices insert own"
  on public.push_devices for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "push_devices update own"
  on public.push_devices for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "push_devices delete own"
  on public.push_devices for delete
  to authenticated
  using (user_id = auth.uid());

-- Notifications: a user reads their own and may mark them read. Inserting is
-- done only by the security definer entry point above.
create policy "notifications read own or admin"
  on public.notifications for select
  to authenticated
  using (recipient_id = auth.uid() or public.is_admin());

create policy "notifications mark own read"
  on public.notifications for update
  to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

-- Deliveries: administrators only, for troubleshooting push failures.
create policy "notification_deliveries admin read"
  on public.notification_deliveries for select
  to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Table privileges: clients never write notification content or delivery state
-- ---------------------------------------------------------------------------

revoke all on public.notification_preferences from anon;
revoke delete on public.notification_preferences from authenticated;
grant select, insert, update on public.notification_preferences to authenticated;

revoke all on public.push_devices from anon;
grant select, insert, update, delete on public.push_devices to authenticated;

revoke all on public.notifications from anon;
revoke insert, update, delete on public.notifications from authenticated;
grant select, update on public.notifications to authenticated;

revoke all on public.notification_deliveries from anon;
revoke insert, update, delete on public.notification_deliveries from authenticated;
grant select on public.notification_deliveries to authenticated;
