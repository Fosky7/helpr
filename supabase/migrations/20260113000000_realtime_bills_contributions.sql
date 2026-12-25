-- Helpr: publish the tables the app watches for live updates.
--
-- Progress on a bill must move on every open device without reopening the
-- screen. `bill_requests` (review outcome / settlement), `contributions` and
-- the public `bill_funding_totals` row are added to the Supabase realtime
-- publication. Row level security still decides which rows a subscriber sees.

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['bill_requests', 'contributions', 'bill_funding_totals'] loop
    if exists (
      select 1
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = t
        and c.relkind = 'r'
    ) then
      if not exists (
        select 1
        from pg_publication_tables p
        where p.pubname = 'supabase_realtime'
          and p.schemaname = 'public'
          and p.tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end if;
  end loop;
end;
$$;
