-- 0029: admin cria membro da equipe direto, com o papel que pode conceder; ninguém escala nem cruza organização.
\set ON_ERROR_STOP on
begin;
insert into activity_templates (key, version, definition) values ('pos-pago', 1, '{}') on conflict do nothing;
insert into organizations (id, name, slug) values
  ('00000000-0000-0000-0000-0000000029a0','Org A','org-a-29'),
  ('00000000-0000-0000-0000-0000000029b0','Org B','org-b-29');
insert into projects (id, organization_id, name, template_key, template_version) values
  ('00000000-0000-0000-0000-0000000029a1','00000000-0000-0000-0000-0000000029a0','A1','pos-pago',1),
  ('00000000-0000-0000-0000-0000000029b1','00000000-0000-0000-0000-0000000029b0','B1','pos-pago',1);
insert into app_users (id, email, name, password_hash) values
  ('00000000-0000-0000-0000-00000000290a','org29@a.test','Admin Org A','h'),
  ('00000000-0000-0000-0000-00000000291a','proj29@a1.test','Admin A1','h'),
  ('00000000-0000-0000-0000-00000000292a','op29@a1.test','Operador A1','h'),
  ('00000000-0000-0000-0000-00000000299b','existente29@b.test','Já existe','h-antigo');
insert into memberships (user_id, organization_id, project_id, role, approved_at) values
  ('00000000-0000-0000-0000-00000000290a','00000000-0000-0000-0000-0000000029a0',null,'org_admin',now()),
  ('00000000-0000-0000-0000-00000000291a','00000000-0000-0000-0000-0000000029a0','00000000-0000-0000-0000-0000000029a1','project_admin',now()),
  ('00000000-0000-0000-0000-00000000292a','00000000-0000-0000-0000-0000000029a0','00000000-0000-0000-0000-0000000029a1','operator',now());

set local role app_user;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('app.user_id', u, true) $$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate; end $$;

do $$
declare r record; c text;
begin
  -- 1. org_admin cria usuário novo como operador, já aprovado, com as capabilities pedidas
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000290a');
  select * into r from app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'novo29@a.test', 'Novo Operador', 'hash-novo', 'operator', array['orders.create']);
  if not r.created_user then raise exception 'devia criar usuário novo'; end if;
  if not exists (select 1 from memberships m where m.id = r.membership_id and m.approved_at is not null and m.role = 'operator'
                 and m.capabilities = array['orders.create'] and m.project_id = '00000000-0000-0000-0000-0000000029a1') then
    raise exception 'vínculo do operador errado';
  end if;

  -- 2. org_admin concede project_admin e org_admin (org_admin fica sem projeto: vale para a organização)
  select * into r from app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'gestor29@a.test', 'Gestor', 'h2', 'project_admin', '{}');
  select * into r from app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'socio29@a.test', 'Sócio', 'h3', 'org_admin', '{}');
  if not exists (select 1 from memberships m where m.id = r.membership_id and m.role = 'org_admin' and m.project_id is null) then
    raise exception 'org_admin devia valer para a organização';
  end if;

  -- 3. e-mail já existente: reaproveita o usuário e não troca a senha
  select * into r from app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'existente29@b.test', 'Outro nome', 'hash-novo', 'operator', '{}');
  if r.created_user then raise exception 'não devia criar usuário duplicado'; end if;
  reset role;
  if (select password_hash from app_users where email = 'existente29@b.test') <> 'h-antigo' then raise exception 'trocou a senha de usuário existente'; end if;
  set local role app_user;
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000290a');

  -- 4. chamar de novo atualiza o papel em vez de duplicar o vínculo
  select * into r from app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'novo29@a.test', 'Novo Operador', null, 'affiliate', '{}');
  reset role;
  if (select count(*) from memberships m join app_users u on u.id = m.user_id where u.email = 'novo29@a.test') <> 1 then raise exception 'duplicou vínculo'; end if;
  if (select role from memberships m join app_users u on u.id = m.user_id where u.email = 'novo29@a.test') <> 'affiliate' then raise exception 'não atualizou o papel'; end if;
  set local role app_user;

  -- 5. project_admin cria operador, mas não concede papéis de administração
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000291a');
  c := pg_temp.try($q$select app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'op2.29@a.test', 'Op 2', 'h', 'operator', '{}')$q$);
  if c <> 'ok' then raise exception 'project_admin devia criar operador: %', c; end if;
  c := pg_temp.try($q$select app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'x29@a.test', 'X', 'h', 'project_admin', '{}')$q$);
  if c <> '42501' then raise exception 'project_admin concedeu project_admin: %', c; end if;

  -- 5b. project_admin não rebaixa outro administrador reenviando o e-mail dele (revisão do PR #34)
  c := pg_temp.try($q$select app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'org29@a.test', 'Admin Org A', null, 'operator', '{}')$q$);
  if c <> '42501' then raise exception 'project_admin rebaixou o org_admin: %', c; end if;
  c := pg_temp.try($q$select app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'gestor29@a.test', 'Gestor', null, 'operator', '{}')$q$);
  if c <> '42501' then raise exception 'project_admin rebaixou outro project_admin: %', c; end if;

  -- 6. operador não cria ninguém; admin de A não mexe em projeto de B
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000292a');
  c := pg_temp.try($q$select app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'y29@a.test', 'Y', 'h', 'operator', '{}')$q$);
  if c <> '42501' then raise exception 'operador criou membro: %', c; end if;
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000290a');
  c := pg_temp.try($q$select app.admin_add_member('00000000-0000-0000-0000-0000000029b1', 'z29@b.test', 'Z', 'h', 'operator', '{}')$q$);
  if c <> '42501' then raise exception 'admin de A criou membro em B: %', c; end if;

  -- 7. usuário novo sem senha é recusado; ninguém altera o próprio acesso
  c := pg_temp.try($q$select app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'semsenha29@a.test', 'S', null, 'operator', '{}')$q$);
  if c <> '22023' then raise exception 'aceitou usuário novo sem senha: %', c; end if;
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000291a');
  c := pg_temp.try($q$select app.admin_add_member('00000000-0000-0000-0000-0000000029a1', 'proj29@a1.test', 'Eu', null, 'operator', '{}')$q$);
  if c <> '42501' then raise exception 'alterou o próprio acesso: %', c; end if;
end $$;
rollback;
\echo admin_cria_membro.sql OK
