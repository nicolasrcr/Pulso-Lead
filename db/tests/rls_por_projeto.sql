-- 0013: app.visible_project_ids() tem de equivaler a app.row_visible(project) para todo usuário/seleção de projeto.
\set ON_ERROR_STOP on
begin;
insert into activity_templates (key, version, definition) values ('pos-pago', 1, '{}') on conflict do nothing;
insert into organizations (id, name, slug) values
  ('00000000-0000-0000-0000-0000000000c0','Org C','org-c'), ('00000000-0000-0000-0000-0000000000d0','Org D','org-d');
insert into projects (id, organization_id, name, template_key, template_version) values
  ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c0','C1','pos-pago',1),
  ('00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-0000000000c0','C2','pos-pago',1),
  ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000d0','D1','pos-pago',1);
insert into app_users (id, email, name, platform_admin) values
  ('00000000-0000-0000-0000-0000000000e0','plat@c.test','Plataforma', true),
  ('00000000-0000-0000-0000-0000000000e1','orgadmin@c.test','Admin C', false),
  ('00000000-0000-0000-0000-0000000000e2','op@c1.test','Op C1', false),
  ('00000000-0000-0000-0000-0000000000e3','pend@c.test','Pendente', false),
  ('00000000-0000-0000-0000-0000000000e4','sem@x.test','Sem vínculo', false);
insert into memberships (user_id, organization_id, project_id, role, approved_at) values
  ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000c0',null,'org_admin',now()),
  ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1','operator',now()),
  ('00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1','operator',null);

create function pg_temp.check_equiv(u text, sel text) returns void language plpgsql as $$
declare a uuid[]; b uuid[];
begin
  perform set_config('app.user_id', u, true);
  perform set_config('app.project_id', sel, true);
  a := app.visible_project_ids();
  select coalesce(array_agg(id), '{}') into b from projects where app.row_visible(id);
  assert (select array_agg(x order by x) from unnest(a) x) is not distinct from (select array_agg(x order by x) from unnest(b) x),
    format('visible_project_ids difere de row_visible para user=%s sel=%s: %s vs %s', u, sel, a, b);
end $$;

set local role app_user;
do $$
declare u text; s text;
begin
  foreach u in array array['00000000-0000-0000-0000-0000000000e0','00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2',
                           '00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-0000000000e4','']
  loop
    foreach s in array array['','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-0000000000d1']
    loop perform pg_temp.check_equiv(u, s); end loop;
  end loop;
end $$;
rollback;
\echo rls_por_projeto.sql OK
