-- Segurança: password_hash fora do alcance do app_user, funções do schema app sem PUBLIC,
-- limpeza de sessões e limite de taxa persistente (a janela em memória se perde a cada instância da Edge).

-- 1. O hash só é lido por app.auth_lookup (security definer). A aplicação lê as demais colunas.
revoke select on app_users from app_user;
grant select (id, email, name, platform_admin, created_at, disabled_at) on app_users to app_user;

-- 2. Nenhuma função do schema app é executável por PUBLIC; app_user continua executando todas.
revoke execute on all functions in schema app from public;
grant execute on all functions in schema app to app_user;
alter default privileges in schema app grant execute on functions to app_user;
-- Atenção: o PUBLIC implícito de funções novas NÃO sai por default privileges. Toda função nova em app precisa de
-- `revoke all on function ... from public` (db/tests/seguranca.sql falha se alguma ficar para trás).

-- 3. Sessões vencidas ou revogadas há mais de p_keep saem da tabela.
create function app.purge_expired_sessions(p_keep interval default interval '7 days') returns int
language sql security definer set search_path = pg_catalog, public as $$
  with d as (delete from sessions where expires_at < now() - p_keep or revoked_at < now() - p_keep returning 1)
  select count(*)::int from d
$$;

-- 4. Limite de taxa compartilhado entre instâncias. Infraestrutura, não dado de negócio: sem project_id,
--    sem acesso direto do app_user (como sessions); só as funções abaixo tocam a tabela.
create table rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (bucket, window_start)
);
alter table rate_limits enable row level security;
revoke all on rate_limits from public, app_user;

create function app.rate_take(p_bucket text, p_max int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare n int;
begin
  insert into rate_limits as r (bucket, window_start, hits)
  values (p_bucket, date_bin(make_interval(secs => p_window_seconds), now(), timestamptz 'epoch'), 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1
  returning r.hits into n;
  return n <= p_max;
end $$;

create function app.purge_rate_limits(p_keep interval default interval '1 hour') returns int
language sql security definer set search_path = pg_catalog, public as $$
  with d as (delete from rate_limits where window_start < now() - p_keep returning 1) select count(*)::int from d
$$;

revoke all on function app.purge_expired_sessions(interval), app.rate_take(text, int, int), app.purge_rate_limits(interval) from public;
grant execute on function app.purge_expired_sessions(interval), app.rate_take(text, int, int), app.purge_rate_limits(interval) to app_user;
