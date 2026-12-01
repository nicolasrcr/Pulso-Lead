-- Webhooks de entrada da transportadora (J&T: status do pedido e trajetória).
-- A rota é pública e não sabe o projeto: este lookup devolve só o necessário para validar a assinatura do push
-- (o segredo selado nunca sai para clientes) e abrir a transação do projeto certo.
do $$ begin
  execute format('create policy carrier_accounts_definer_read on carrier_accounts for select to %I using (true)', current_user);
end $$;
create or replace function app.carrier_account_lookup(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('projectId', project_id, 'carrierKey', carrier_key, 'credentialsSealed', credentials_sealed)
    from carrier_accounts where id = p_id and enabled and credentials_sealed is not null $$;
revoke all on function app.carrier_account_lookup(uuid) from public;
grant execute on function app.carrier_account_lookup(uuid) to app_user;
