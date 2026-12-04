-- 0028: cache de CEP/CNPJ só pelas funções; app_user não lê nem escreve a tabela direto.
begin;
set local role app_user;
do $$
declare r record; n int;
begin
  -- 1. sem acesso direto à tabela
  begin
    perform 1 from lookup_cache;
    raise exception 'app_user leu lookup_cache direto';
  exception when insufficient_privilege then null;
  end;

  -- 2. grava, lê e sobrescreve pela função
  perform app.lookup_put('cep:79017241', '{"uf":"MS","city":"Campo Grande"}', 'brasilapi');
  select * into r from app.lookup_get('cep:79017241');
  if r.data->>'uf' <> 'MS' or r.source <> 'brasilapi' or r.age_seconds > 5 then raise exception 'leitura do cache errada: %', row_to_json(r); end if;
  perform app.lookup_put('cep:79017241', '{"uf":"MS","city":"Campo Grande","street":"Rua Bem Querer"}', 'viacep');
  select * into r from app.lookup_get('cep:79017241');
  if r.source <> 'viacep' or r.data->>'street' is null then raise exception 'upsert não substituiu: %', row_to_json(r); end if;

  -- 3. CNPJ numérico e alfanumérico aceitos; chave fora do formato recusada
  perform app.lookup_put('cnpj:50250071000110', '{"active":true}', 'brasilapi');
  perform app.lookup_put('cnpj:12ABC34501DE35', '{"active":true}', 'receitaws');
  begin
    perform app.lookup_put('qualquer:coisa', '{}', 'brasilapi');
    raise exception 'aceitou chave fora do formato';
  exception when check_violation then null;
  end;
  begin
    perform app.lookup_put('cep:79017241', '{}', 'outro');
    raise exception 'aceitou fonte desconhecida';
  exception when check_violation then null;
  end;

  -- 4. chave inexistente não devolve linha
  select count(*) into n from app.lookup_get('cep:00000001');
  if n <> 0 then raise exception 'devolveu linha para chave inexistente'; end if;
end $$;
reset role;

-- 5. limpeza remove só o que passou do prazo
update lookup_cache set fetched_at = now() - interval '200 days' where key = 'cnpj:12ABC34501DE35';
do $$
declare n int;
begin
  select app.purge_lookup_cache(interval '90 days') into n;
  if n <> 1 then raise exception 'esperava remover 1 registro, removeu %', n; end if;
  if not exists (select 1 from lookup_cache where key = 'cep:79017241') then raise exception 'removeu registro recente'; end if;
end $$;
rollback;
