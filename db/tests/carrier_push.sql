-- Lookup público da conta de transportadora para o push da J&T: só contas ativas e seladas, sem vazar entre projetos.
\set ON_ERROR_STOP on
begin;
insert into activity_templates (key, version, definition) values ('pos-pago', 1, '{}') on conflict do nothing;
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000000d0','Org D','org-d-push');
insert into projects (id, organization_id, name, template_key, template_version) values
  ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000d0','D1','pos-pago',1);
insert into app_users (id, email, name, platform_admin) values ('00000000-0000-0000-0000-0000000000d3','plat@d.test','Plataforma', true);
insert into carrier_accounts (id, organization_id, project_id, carrier_key, credentials_ref, credentials_sealed, enabled) values
  ('00000000-0000-0000-0000-00000000da01','00000000-0000-0000-0000-0000000000d0','00000000-0000-0000-0000-0000000000d1','jt','ref','SEALED-1', true),
  ('00000000-0000-0000-0000-00000000da02','00000000-0000-0000-0000-0000000000d0','00000000-0000-0000-0000-0000000000d1','jt','ref','SEALED-2', false),
  ('00000000-0000-0000-0000-00000000da03','00000000-0000-0000-0000-0000000000d0','00000000-0000-0000-0000-0000000000d1','jt','ref', null, true);

set local role app_user;
-- Sem usuário/projeto na sessão (como a rota pública): a função definer enxerga, a tabela não.
do $$ declare r jsonb; n int; begin
  select count(*) into n from carrier_accounts;
  if n <> 0 then raise exception 'FALHA: app_user sem tenant leu % contas diretamente', n; end if;
  r := app.carrier_account_lookup('00000000-0000-0000-0000-00000000da01');
  if r->>'projectId' <> '00000000-0000-0000-0000-0000000000d1' or r->>'credentialsSealed' <> 'SEALED-1' or r->>'carrierKey' <> 'jt' then
    raise exception 'FALHA: lookup da conta ativa devolveu %', r; end if;
  if app.carrier_account_lookup('00000000-0000-0000-0000-00000000da02') is not null then raise exception 'FALHA: conta desabilitada foi devolvida'; end if;
  if app.carrier_account_lookup('00000000-0000-0000-0000-00000000da03') is not null then raise exception 'FALHA: conta sem credencial foi devolvida'; end if;
  if app.carrier_account_lookup('00000000-0000-0000-0000-00000000dead') is not null then raise exception 'FALHA: conta inexistente devolveu algo'; end if;
end $$;
rollback;
