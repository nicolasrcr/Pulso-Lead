-- 0030: prazo para frustração vem do projeto; só o admin altera, com auditoria e limites.
\set ON_ERROR_STOP on
begin;
insert into activity_templates (key, version, definition) values ('pos-pago', 1, '{}') on conflict do nothing;
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000030a0', 'Org 30', 'org-30');
insert into projects (id, organization_id, name, template_key, template_version, settings) values
  ('00000000-0000-0000-0000-0000000030a1', '00000000-0000-0000-0000-0000000030a0', 'P30', 'pos-pago', 1, '{"overdue_grace_days": 15}');
insert into app_users (id, email, name, password_hash) values
  ('00000000-0000-0000-0000-00000000300a', 'adm30@x.test', 'Admin 30', 'h'),
  ('00000000-0000-0000-0000-00000000301a', 'op30@x.test', 'Op 30', 'h');
insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at) values
  ('00000000-0000-0000-0000-00000000300a', '00000000-0000-0000-0000-0000000030a0', null, 'org_admin', '{}', now()),
  ('00000000-0000-0000-0000-00000000301a', '00000000-0000-0000-0000-0000000030a0', '00000000-0000-0000-0000-0000000030a1', 'operator', '{orders.status.all}', now());
insert into orders (id, organization_id, project_id, total_cents) values
  ('00000000-0000-0000-0000-0000000030f1', '00000000-0000-0000-0000-0000000030a0', '00000000-0000-0000-0000-0000000030a1', 1000);
insert into order_status (order_id, organization_id, project_id) values
  ('00000000-0000-0000-0000-0000000030f1', '00000000-0000-0000-0000-0000000030a0', '00000000-0000-0000-0000-0000000030a1')
  on conflict do nothing;

set local role app_user;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('app.user_id', u, true), set_config('app.project_id', '00000000-0000-0000-0000-0000000030a1', true)
$$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate; end $$;

do $$
declare o uuid := '00000000-0000-0000-0000-0000000030f1'; n int;
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000300a');
  perform app.transition_order(o, 'platform', 'sem_status', 'cobrado', now() - interval '10 days', null);
  perform app.transition_order(o, 'shipping', 'sem_status', 'entregue', now() - interval '8 days', null);

  -- 15 dias (padrão): entregue há 8 dias ainda não frustra
  n := app.mark_overdue('00000000-0000-0000-0000-0000000030a1');
  assert n = 0, 'com 15 dias não devia frustrar, frustrou ' || n;

  -- operador não altera o prazo; valores fora de 1..180 são recusados
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000301a');
  assert pg_temp.try($q$select app.set_overdue_grace_days('00000000-0000-0000-0000-0000000030a1', 5)$q$) = '42501', 'operador alterou o prazo';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000300a');
  assert pg_temp.try($q$select app.set_overdue_grace_days('00000000-0000-0000-0000-0000000030a1', 0)$q$) = '22023', 'aceitou 0 dias';
  assert pg_temp.try($q$select app.set_overdue_grace_days('00000000-0000-0000-0000-0000000030a1', 181)$q$) = '22023', 'aceitou 181 dias';

  -- admin reduz para 7 dias: o mesmo pedido passa a frustrar, e a mudança fica auditada
  perform app.set_overdue_grace_days('00000000-0000-0000-0000-0000000030a1', 7);
  n := app.mark_overdue('00000000-0000-0000-0000-0000000030a1');
  assert n = 1, 'com 7 dias devia frustrar 1, frustrou ' || n;
  assert (select platform_status from order_status where order_id = o) = 'frustrado', 'não ficou frustrado';
  assert exists (select 1 from audit_log where action = 'project.overdue_grace_days' and meta->>'after' = '7'), 'sem auditoria';
end $$;
rollback;
\echo prazo_frustracao.sql OK
