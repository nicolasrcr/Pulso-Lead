-- 0034: tipo de logística, prazo de entrega, foto do vendedor e prazos padrão por projeto.
\set ON_ERROR_STOP on
begin;
insert into activity_templates (key, version, definition) values ('pos-pago', 1, '{}') on conflict do nothing;
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000034a0', 'Org 34', 'org-34');
insert into projects (id, organization_id, name, template_key, template_version) values
  ('00000000-0000-0000-0000-0000000034a1', '00000000-0000-0000-0000-0000000034a0', 'P34', 'pos-pago', 1);
insert into app_users (id, email, name, password_hash) values
  ('00000000-0000-0000-0000-00000000340a', 'adm34@x.test', 'Admin 34', 'h'),
  ('00000000-0000-0000-0000-00000000341a', 'op34@x.test', 'Op 34', 'h');
insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at) values
  ('00000000-0000-0000-0000-00000000340a', '00000000-0000-0000-0000-0000000034a0', null, 'org_admin', '{}', now()),
  ('00000000-0000-0000-0000-00000000341a', '00000000-0000-0000-0000-0000000034a0', '00000000-0000-0000-0000-0000000034a1', 'operator', '{orders.create}', now());
insert into orders (id, organization_id, project_id, total_cents) values
  ('00000000-0000-0000-0000-0000000034f1', '00000000-0000-0000-0000-0000000034a0', '00000000-0000-0000-0000-0000000034a1', 1000);

create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate; end $$;

do $$ begin
  assert (select logistics_type from orders where id = '00000000-0000-0000-0000-0000000034f1') = 'transportadora', 'padrão devia ser transportadora';
  assert pg_temp.try($q$update orders set logistics_type = 'aviao' where id = '00000000-0000-0000-0000-0000000034f1'$q$) = '23514', 'aceitou logística inválida';
  assert pg_temp.try($q$update orders set delivery_days = 0 where id = '00000000-0000-0000-0000-0000000034f1'$q$) = '23514', 'aceitou prazo 0';
end $$;

set local role app_user;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('app.user_id', u, true), set_config('app.project_id', '00000000-0000-0000-0000-0000000034a1', true)
$$;

do $$ begin
  -- foto: só https, e cada um altera apenas a própria
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000341a');
  assert pg_temp.try($q$select app.set_my_avatar('http://x.test/a.png')$q$) = '22023', 'aceitou http';
  perform app.set_my_avatar('https://x.test/a.png');
  assert (select avatar_url from app_users where id = '00000000-0000-0000-0000-00000000341a') = 'https://x.test/a.png', 'foto não salva';

  -- prazo padrão: operador não altera; admin altera dentro de 1..90, com auditoria
  assert pg_temp.try($q$select app.set_delivery_days('00000000-0000-0000-0000-0000000034a1', 5, 9)$q$) = '42501', 'operador alterou prazo';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000340a');
  assert pg_temp.try($q$select app.set_delivery_days('00000000-0000-0000-0000-0000000034a1', 0, 9)$q$) = '22023', 'aceitou 0 dias';
  perform app.set_delivery_days('00000000-0000-0000-0000-0000000034a1', 5, 9);
  assert (select settings->'delivery_days'->>'correios' from projects where id = '00000000-0000-0000-0000-0000000034a1') = '9', 'prazo não salvo';
  assert exists (select 1 from audit_log where action = 'project.delivery_days'), 'sem auditoria';
end $$;
rollback;
\echo kanban_cobranca.sql OK
