-- 0031: anexos isolados por projeto (RLS forçada), limites de tamanho/tipo e no máximo 5 por pedido.
\set ON_ERROR_STOP on
begin;
insert into activity_templates (key, version, definition) values ('pos-pago', 1, '{}') on conflict do nothing;
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000031a0', 'Org 31', 'org-31');
insert into projects (id, organization_id, name, template_key, template_version) values
  ('00000000-0000-0000-0000-0000000031a1', '00000000-0000-0000-0000-0000000031a0', 'P1', 'pos-pago', 1),
  ('00000000-0000-0000-0000-0000000031a2', '00000000-0000-0000-0000-0000000031a0', 'P2', 'pos-pago', 1);
insert into app_users (id, email, name, password_hash) values
  ('00000000-0000-0000-0000-00000000310a', 'p1@31.test', 'Membro P1', 'h'),
  ('00000000-0000-0000-0000-00000000311a', 'p2@31.test', 'Membro P2', 'h');
insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at) values
  ('00000000-0000-0000-0000-00000000310a', '00000000-0000-0000-0000-0000000031a0', '00000000-0000-0000-0000-0000000031a1', 'operator', '{orders.edit,orders.read_all}', now()),
  ('00000000-0000-0000-0000-00000000311a', '00000000-0000-0000-0000-0000000031a0', '00000000-0000-0000-0000-0000000031a2', 'operator', '{orders.edit,orders.read_all}', now());
insert into orders (id, organization_id, project_id, total_cents) values
  ('00000000-0000-0000-0000-0000000031f1', '00000000-0000-0000-0000-0000000031a0', '00000000-0000-0000-0000-0000000031a1', 1000);

set local role app_user;
create function pg_temp.as_user(u text, p text) returns void language sql as $$
  select set_config('app.user_id', u, true), set_config('app.project_id', p, true) $$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate; end $$;
create function pg_temp.add(kind text, mime text, n int) returns text language sql as $$
  select pg_temp.try(format($f$insert into order_attachments (organization_id, project_id, order_id, kind, mime, file_name, size_bytes, data)
    values ('00000000-0000-0000-0000-0000000031a0','00000000-0000-0000-0000-0000000031a1','00000000-0000-0000-0000-0000000031f1',%L,%L,'a',%s,decode(repeat('00',%s),'hex'))$f$, kind, mime, n, n)) $$;

do $$ begin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000310a', '00000000-0000-0000-0000-0000000031a1');
  assert pg_temp.add('image', 'image/png', 100) = 'ok', 'anexo válido recusado';
  assert pg_temp.add('image', 'image/gif', 100) = '23514', 'aceitou mime fora da lista';
  assert pg_temp.add('audio', 'image/png', 100) = '23514', 'aceitou tipo e mime trocados';
  assert pg_temp.add('image', 'image/png', 5 * 1024 * 1024 + 1) = '23514', 'aceitou imagem acima de 5 MB';
  assert pg_temp.add('audio', 'audio/ogg', 5 * 1024 * 1024 + 1) = 'ok', 'recusou áudio de 5 MB';
  assert pg_temp.add('image', 'image/png', 1) = 'ok', '3º';
  assert pg_temp.add('image', 'image/png', 1) = 'ok', '4º';
  assert pg_temp.add('image', 'image/png', 1) = 'ok', '5º';
  assert pg_temp.add('image', 'image/png', 1) = '23514', 'aceitou o 6º anexo';

  -- membro de outro projeto não vê nem grava
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000311a', '00000000-0000-0000-0000-0000000031a2');
  assert (select count(*) from order_attachments) = 0, 'P2 viu anexos de P1';
  assert pg_temp.add('image', 'image/png', 10) in ('42501', '23503', 'P0001'), 'P2 gravou em pedido de P1';
end $$;
rollback;
\echo anexos_pedido.sql OK
