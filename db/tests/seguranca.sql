-- 0025: password_hash fora do alcance do app_user, funções do schema app não públicas, limpeza de sessões e limite de taxa persistente.
begin;
do $$
declare n int; ok boolean; u uuid;
begin
  -- 1. app_user lê as colunas públicas de app_users, mas não password_hash
  if not has_column_privilege('app_user', 'public.app_users', 'email', 'select') then raise exception 'app_user perdeu leitura de email'; end if;
  if has_column_privilege('app_user', 'public.app_users', 'password_hash', 'select') then raise exception 'app_user ainda lê password_hash'; end if;

  -- 2. nenhuma função do schema app é executável por PUBLIC (acl com grantee 0)
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'app' and (p.proacl is null or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'));
  if n > 0 then raise exception '% funções de app executáveis por PUBLIC', n; end if;
  if not has_function_privilege('app_user', 'app.visible_project_ids()', 'execute') then raise exception 'app_user perdeu visible_project_ids'; end if;

  -- 3. limpeza de sessões: some só o que expirou/revogou há mais de p_keep
  insert into app_users (email, name) values ('sessao@teste.local', 'Sessão') returning id into u;
  insert into sessions (user_id, token_hash, expires_at) values
    (u, 'velha', now() - interval '10 days'), (u, 'recente', now() - interval '1 day'), (u, 'ativa', now() + interval '1 day');
  insert into sessions (user_id, token_hash, expires_at, revoked_at) values (u, 'revogada', now() + interval '1 day', now() - interval '10 days');
  select app.purge_expired_sessions(interval '7 days') into n;
  if n <> 2 then raise exception 'esperava remover 2 sessões, removeu %', n; end if;
  if not exists (select 1 from sessions where token_hash = 'ativa') or not exists (select 1 from sessions where token_hash = 'recente') then raise exception 'removeu sessão que devia ficar'; end if;

  -- 4. limite de taxa persistente: até o máximo passa, depois barra, chaves independentes
  for i in 1..3 loop select app.rate_take('a:1.1.1.1', 3, 60) into ok; if not ok then raise exception 'barrou cedo na chamada %', i; end if; end loop;
  select app.rate_take('a:1.1.1.1', 3, 60) into ok; if ok then raise exception 'devia barrar a 4ª chamada'; end if;
  select app.rate_take('a:2.2.2.2', 3, 60) into ok; if not ok then raise exception 'outra chave não pode ser barrada'; end if;
  insert into rate_limits (bucket, window_start, hits) values ('velho', now() - interval '3 hours', 9);
  select app.purge_rate_limits(interval '1 hour') into n; if n < 1 then raise exception 'não limpou janelas antigas'; end if;
  if exists (select 1 from rate_limits where bucket = 'velho') then raise exception 'janela antiga ficou'; end if;
  if has_table_privilege('app_user', 'public.rate_limits', 'select,insert,update,delete') then raise exception 'app_user não deveria tocar rate_limits direto'; end if;
end $$;
rollback;
