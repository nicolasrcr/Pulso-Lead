-- O Pulso-Lead só acessa o banco pela Edge Function (papel app_user). A Data API do Supabase (anon/authenticated) não usa nada em public.
create or replace function app.lock_data_api() returns void language plpgsql as $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    continue when not exists (select 1 from pg_roles where rolname = r);
    execute format('revoke all on all tables in schema public from %I', r);
    execute format('revoke all on all sequences in schema public from %I', r);
    execute format('alter default privileges in schema public revoke all on tables from %I', r);
    execute format('alter default privileges in schema public revoke all on sequences from %I', r);
  end loop;
end $$;
revoke all on function app.lock_data_api() from public;
select app.lock_data_api();
