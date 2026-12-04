-- 0027: origem do pedido, agregados de ciclo/pipeline, leads e pesquisa de satisfação.
\set ON_ERROR_STOP on
begin;
insert into activity_templates (key, version, definition) values ('pos-pago', 1, '{}') on conflict do nothing;
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000000c0','Org K','org-k-crm');
insert into projects (id, organization_id, name, template_key, template_version) values
  ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c0','K1','pos-pago',1),
  ('00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-0000000000c0','K2','pos-pago',1);
insert into app_users (id, email, name, platform_admin) values
  ('00000000-0000-0000-0000-0000000000f3','plat@k.test','Plataforma', true),
  ('00000000-0000-0000-0000-00000000c01a','op@k1.test','Op K1', false),
  ('00000000-0000-0000-0000-00000000c02a','op@k2.test','Op K2', false);
insert into memberships (user_id, organization_id, project_id, role, approved_at) values
  ('00000000-0000-0000-0000-00000000c01a','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1','operator',now()),
  ('00000000-0000-0000-0000-00000000c02a','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c2','operator',now());

set local role app_user;
select set_config('app.user_id','00000000-0000-0000-0000-0000000000f3', true);
insert into products (id, organization_id, project_id, name) values
  ('00000000-0000-0000-0000-000000c06a01','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1','P1'),
  ('00000000-0000-0000-0000-000000c06a02','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c2','P2');
insert into product_plans (id, organization_id, project_id, product_id, name, price_cents) values
  ('00000000-0000-0000-0000-000000c07a01','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-000000c06a01','Pl1', 10000),
  ('00000000-0000-0000-0000-000000c07a02','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-000000c06a02','Pl2', 20000);
insert into affiliates (id, organization_id, project_id, name) values
  ('00000000-0000-0000-0000-00000000aff1','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1','Af K1'),
  ('00000000-0000-0000-0000-00000000aff2','00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c2','Af K2');

create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('app.user_id', u, true), set_config('app.project_id', '', true) $$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate; end $$;
create function pg_temp.mk(proj text, plan text, total int, ext text) returns uuid language plpgsql as $$
declare o uuid; begin
  o := (app.create_order(proj::uuid, plan::uuid, null, jsonb_build_object('name','C','address',jsonb_build_object('uf','SP')), null, total, true, null, ext, 'created', null)->>'id')::uuid;
  perform app.transition_order(o,'platform','em_analise','criado',now(),null);
  return o; end $$;

-- cenário K1: a (payt, pago e entregue há 5 dias), b (manual, em aberto), c (import, em aberto)
do $$ declare a uuid; b uuid; c uuid; begin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000c01a');
  a := pg_temp.mk('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-000000c07a01',10000,'a');
  b := pg_temp.mk('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-000000c07a01',20000,'b');
  c := pg_temp.mk('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-000000c07a01',30000,'c');
  assert (select source from orders where id = b) = 'manual', 'origem padrão é manual';
  update orders set source = 'payt' where id = a;
  update orders set source = 'import' where id = c;
  assert pg_temp.try($q$ update orders set source = 'outra-coisa' where external_id = 'b' $q$) = '23514', 'origem inválida é rejeitada';
  perform app.transition_order(a,'platform','criado','cobrado',now(),null);
  perform app.transition_order(a,'payment','sem_status','pendente',now(),null);
  perform app.transition_order(a,'payment','pendente','pago',now(),null);
  perform app.transition_order(a,'shipping','sem_status','entregue',now(),null);
  update orders set created_at = now() - interval '5 days' where id = a;
end $$;

-- 1) refresh grava origem, ciclo e pipeline
do $$ begin
  perform app.refresh_dash('00000000-0000-0000-0000-0000000000c1');
  assert (select count(distinct source) from dash_daily) = 3, 'três origens como dimensão';
  assert (select sum(orders) from dash_daily where source = 'payt') = 1, 'payt = 1 pedido';
  assert (select cycle_orders from dash_daily where source = 'payt') = 1, 'um pedido entregue entra no ciclo';
  assert (select cycle_days_sum from dash_daily where source = 'payt') = 5, 'ciclo de 5 dias';
  assert (select coalesce(sum(cycle_orders),0) from dash_daily where source <> 'payt') = 0, 'sem entrega, sem ciclo';
  assert (select sum(open_orders) from dash_daily) = 2, 'b e c estão em aberto; a (paga) não';
  assert (select sum(open_cents) from dash_daily) = 50000, 'valor em aberto = 20000 + 30000';
end $$;

-- 2) idempotência com a nova dimensão
do $$ begin
  perform app.refresh_dash('00000000-0000-0000-0000-0000000000c1');
  perform app.refresh_dash('00000000-0000-0000-0000-0000000000c1');
  assert (select sum(orders) from dash_daily) = 3, 'continua 3 pedidos';
  assert (select count(*) from dash_daily) = 3, 'sem duplicar linhas (dia, origem)';
end $$;

-- 3) leads: validação, isolamento e mesmo projeto
do $$ declare l uuid := gen_random_uuid(); oa uuid; begin
  oa := (select id from orders where external_id = 'a');
  insert into leads (id, organization_id, project_id, name, phone, source)
    values (l, '00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1','Lead A','11999990000','whatsapp');
  assert (select status from leads where id = l) = 'novo', 'status inicial novo';
  assert pg_temp.try(format($q$ update leads set status = 'quase' where id = %L $q$, l)) = '23514', 'status inválido';
  assert pg_temp.try($q$ insert into leads (organization_id, project_id, name, source) values ('00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1','X','') $q$) = '23514', 'origem vazia';
  assert pg_temp.try($q$ insert into leads (organization_id, project_id, name, affiliate_id) values ('00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1','X','00000000-0000-0000-0000-00000000aff2') $q$) <> 'ok', 'afiliado de outro projeto é rejeitado';
  assert pg_temp.try($q$ insert into leads (organization_id, project_id, name) values ('00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c2','X') $q$) <> 'ok', 'não grava em projeto sem acesso';
  update leads set status = 'convertido', order_id = (select id from orders where external_id = 'a'), first_contact_at = now() where id = l;
  assert (select count(*) from leads) = 1, 'K1 vê o seu lead';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000c02a');
  assert (select count(*) from leads) = 0, 'K2 não vê leads do K1';
  assert pg_temp.try(format($q$ insert into leads (organization_id, project_id, name, order_id) values ('00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c2','X',%L) $q$, oa)) <> 'ok', 'pedido de outro projeto é rejeitado';
end $$;

-- 4) satisfação: nota 0-10, uma por pedido, isolada por projeto
do $$ declare a uuid; begin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000c01a');
  a := (select id from orders where external_id = 'a');
  insert into satisfaction_responses (organization_id, project_id, order_id, score, comment)
    values ('00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1', a, 9, 'ótimo');
  assert pg_temp.try(format($q$ insert into satisfaction_responses (organization_id, project_id, order_id, score) values ('00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c1', %L, 8) $q$, a)) = '23505', 'uma resposta por pedido';
  assert pg_temp.try(format($q$ update satisfaction_responses set score = 11 where order_id = %L $q$, a)) = '23514', 'nota acima de 10';
  assert pg_temp.try(format($q$ update satisfaction_responses set score = -1 where order_id = %L $q$, a)) = '23514', 'nota abaixo de 0';
  assert pg_temp.try(format($q$ update satisfaction_responses set comment = repeat('x', 501) where order_id = %L $q$, a)) = '23514', 'comentário de até 500';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000c02a');
  assert (select count(*) from satisfaction_responses) = 0, 'K2 não vê respostas do K1';
  assert pg_temp.try(format($q$ insert into satisfaction_responses (organization_id, project_id, order_id, score) values ('00000000-0000-0000-0000-0000000000c0','00000000-0000-0000-0000-0000000000c2', %L, 5) $q$, a)) <> 'ok', 'pedido de outro projeto é rejeitado';
end $$;

-- 5) suspensão bloqueia escrita nas tabelas novas e nenhuma função nova é executável por PUBLIC
do $$ begin
  assert (select count(*) from pg_trigger where tgname in ('leads_suspended','satisfaction_responses_suspended') and not tgisinternal) = 2, 'gatilhos de suspensão';
  assert not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                      where n.nspname = 'app' and p.proname in ('same_project_ref') and has_function_privilege('public', p.oid, 'execute')), 'PUBLIC não executa';
end $$;

rollback;
\echo 'kpis_crm.sql OK'
