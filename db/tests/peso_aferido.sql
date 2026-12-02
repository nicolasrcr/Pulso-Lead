-- shipment_weights: isolamento entre projetos e reenvio sem duplicar.
\set ON_ERROR_STOP on
begin;
insert into activity_templates (key, version, definition) values ('pos-pago', 1, '{}') on conflict do nothing;
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000000f0','Org F','org-f-peso');
insert into projects (id, organization_id, name, template_key, template_version) values
  ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000f0','F1','pos-pago',1),
  ('00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-0000000000f0','F2','pos-pago',1);
insert into app_users (id, email, name, platform_admin) values ('00000000-0000-0000-0000-0000000000f3','plat@f.test','Plataforma', true);
insert into orders (id, organization_id, project_id, total_cents) values
  ('00000000-0000-0000-0000-00000000f101','00000000-0000-0000-0000-0000000000f0','00000000-0000-0000-0000-0000000000f1',100);

set local role app_user;
select set_config('app.user_id','00000000-0000-0000-0000-0000000000f3',true), set_config('app.project_id','00000000-0000-0000-0000-0000000000f1',true);
do $$ declare n int; begin
  for i in 1..2 loop
    insert into shipment_weights (organization_id, project_id, order_id, weight_grams) values
      ('00000000-0000-0000-0000-0000000000f0','00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-00000000f101',500)
      on conflict do nothing;
  end loop;
  select count(*) into n from shipment_weights;
  if n <> 1 then raise exception 'FALHA: reenvio de peso gravou % linhas', n; end if;
  perform set_config('app.project_id','00000000-0000-0000-0000-0000000000f2',true);
  select count(*) into n from shipment_weights;
  if n <> 0 then raise exception 'FALHA: projeto F2 leu peso do F1'; end if;
  begin
    insert into shipment_weights (organization_id, project_id, order_id, weight_grams) values
      ('00000000-0000-0000-0000-0000000000f0','00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-00000000f101',900);
    raise exception 'FALHA: gravou peso em projeto não selecionado';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
