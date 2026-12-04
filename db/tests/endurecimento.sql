-- Endurecimento do banco (advisors do Supabase): RLS no catálogo, search_path fixo, chaves primárias e uma policy de SELECT por tabela.
begin;
do $$
declare n int;
begin
  -- 1. catálogo da plataforma: RLS ligada, app_user ainda lê, anon/authenticated não alcançam
  if exists (select 1 from pg_class where oid in ('public.plans'::regclass, 'public.activity_templates'::regclass) and not relrowsecurity) then
    raise exception 'plans/activity_templates sem RLS';
  end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('plans','activity_templates') and 'app_user' = any(roles) and cmd = 'SELECT';
  if n <> 2 then raise exception 'app_user precisa de uma policy de SELECT em cada tabela do catálogo (achou %)', n; end if;

  -- 2. funções sem search_path mutável (as inlináveis, usadas em policies, ficam de fora de propósito: ver 0024)
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'app' and p.proname in ('touch_updated_at','require_platform_admin','clear_profile_on_grant','lock_data_api')
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  if n > 0 then raise exception '% funções ainda sem search_path fixo', n; end if;

  -- 3. toda tabela de public tem chave primária
  select count(*) into n from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
     and not exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisprimary);
  if n > 0 then raise exception '% tabelas sem chave primária', n; end if;

  -- 4. uma policy permissiva de SELECT por papel nessas tabelas
  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('app_users','memberships') and cmd = 'SELECT' and permissive = 'PERMISSIVE';
  if n <> 2 then raise exception 'esperava 1 policy de SELECT em app_users e 1 em memberships (achou %)', n; end if;
end $$;
rollback;
