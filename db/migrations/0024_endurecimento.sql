-- Endurecimento apontado pelos advisors do Supabase. Nenhuma mudança de comportamento para a aplicação.

-- 1. Catálogo da plataforma com RLS. A Data API já está fechada (0022); a RLS tira a dependência dos grants.
--    app_user continua lendo (grant da 0004); toda linha do catálogo é visível a quem tem sessão da aplicação.
alter table plans enable row level security;
alter table activity_templates enable row level security;
create policy plans_catalogo on plans for select to app_user using (true);
create policy activity_templates_catalogo on activity_templates for select to app_user using (true);

-- 2. search_path fixo nas funções que não entram em policies. As SQL curtas current_user_id, current_project_id e
--    row_visible ficam como estão: com SET na função o planner deixa de inlinar, e elas rodam por linha nas policies.
alter function app.touch_updated_at() set search_path = pg_catalog, pg_temp;
alter function app.require_platform_admin() set search_path = pg_catalog, pg_temp;
alter function app.clear_profile_on_grant() set search_path = pg_catalog, pg_temp;
alter function app.lock_data_api() set search_path = pg_catalog, pg_temp;

-- 3. Chave primária nas duas tabelas de agregados (a unicidade de negócio continua nos índices com coalesce).
alter table usage_counters add column id bigint generated always as identity primary key;
alter table dash_daily add column id bigint generated always as identity primary key;

-- 4. Uma policy de SELECT por tabela (duas permissivas somam o custo de cada uma em toda consulta).
drop policy app_users_self on app_users;
drop policy app_users_team on app_users;
create policy app_users_select on app_users for select to app_user
  using (id = app.current_user_id()
      or exists (select 1 from memberships m where m.user_id = app_users.id and app.is_admin_of(m.organization_id, m.project_id)));
drop policy memberships_self on memberships;
drop policy memberships_admin on memberships;
create policy memberships_select on memberships for select to app_user
  using (user_id = app.current_user_id() or app.is_admin_of(organization_id, project_id));
