-- anon/authenticated (Data API do Supabase) não leem nem escrevem nada em public.
begin;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
grant all on all tables in schema public to anon, authenticated;
select app.lock_data_api();
do $$
declare n int;
begin
  select count(*) into n from pg_class c, unnest(array['anon','authenticated']) r
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m')
     and has_table_privilege(r, c.oid, 'select,insert,update,delete');
  if n > 0 then raise exception 'Data API ainda alcança % relações', n; end if;
  if not has_table_privilege('app_user', 'public.plans', 'select') then raise exception 'app_user perdeu acesso'; end if;
end $$;
rollback;
