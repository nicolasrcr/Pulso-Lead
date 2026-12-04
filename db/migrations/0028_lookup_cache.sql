-- 0028: cache das consultas públicas de CEP e CNPJ (BrasilAPI e fallbacks).
-- Infraestrutura compartilhada, não dado de negócio de um projeto: sem project_id e sem acesso direto do
-- app_user (como rate_limits); só as funções abaixo tocam a tabela. Os dados são públicos (Correios/Receita).

create table lookup_cache (
  key text primary key check (key ~ '^(cep:[0-9]{8}|cnpj:[0-9A-Z]{12}[0-9]{2})$'),
  data jsonb not null,
  source text not null check (source in ('brasilapi', 'viacep', 'receitaws')),
  fetched_at timestamptz not null default now()
);
alter table lookup_cache enable row level security;
revoke all on lookup_cache from public, app_user;

-- Devolve o registro com a idade, mesmo vencido: a rota decide se consulta de novo e, se o provedor
-- falhar, ainda pode servir o dado antigo marcado como "stale".
create function app.lookup_get(p_key text) returns table (data jsonb, source text, fetched_at timestamptz, age_seconds int)
language sql stable security definer set search_path = pg_catalog, public as $$
  select l.data, l.source, l.fetched_at, extract(epoch from now() - l.fetched_at)::int
    from lookup_cache l where l.key = p_key
$$;

create function app.lookup_put(p_key text, p_data jsonb, p_source text) returns void
language sql security definer set search_path = pg_catalog, public as $$
  insert into lookup_cache (key, data, source, fetched_at) values (p_key, p_data, p_source, now())
  on conflict (key) do update set data = excluded.data, source = excluded.source, fetched_at = excluded.fetched_at
$$;

-- Limpeza no job horário: o que não é consultado há muito tempo sai do cache.
create function app.purge_lookup_cache(p_keep interval default interval '90 days') returns int
language sql security definer set search_path = pg_catalog, public as $$
  with d as (delete from lookup_cache where fetched_at < now() - p_keep returning 1) select count(*)::int from d
$$;

revoke all on function app.lookup_get(text), app.lookup_put(text, jsonb, text), app.purge_lookup_cache(interval) from public;
grant execute on function app.lookup_get(text), app.lookup_put(text, jsonb, text), app.purge_lookup_cache(interval) to app_user;
