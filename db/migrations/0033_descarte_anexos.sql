-- 0033: o descarte de dados pessoais da organização (backoffice, LGPD) também apaga os anexos dos pedidos.
-- Mesma confirmação e mesma retenção mínima de 30 dias após o encerramento.

create or replace function app.discard_org_pii(p_org uuid, p_confirm text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s subscriptions%rowtype; n_c int; n_o int; n_a int;
begin
  perform app.require_platform_admin();
  if p_confirm is distinct from p_org::text then raise exception 'confirmação inválida' using errcode = '22023'; end if;
  select * into s from subscriptions where organization_id = p_org and status = 'encerrado' order by closed_at desc nulls last limit 1;
  if not found then raise exception 'organização não encerrada' using errcode = '22023'; end if;
  if s.closed_at is null or s.closed_at > now() - interval '30 days' then
    raise exception 'retenção mínima de 30 dias após o encerramento' using errcode = '22023';
  end if;
  update customers set name = '[descartado]', cpf_encrypted = null, cpf_hash = null, phone = null, email = null, address = '{}'
   where organization_id = p_org and (cpf_encrypted is not null or cpf_hash is not null or phone is not null or email is not null or name <> '[descartado]' or address <> '{}');
  get diagnostics n_c = row_count;
  update webhook_events_raw set payload = '{"discarded":true}' where organization_id = p_org and payload <> '{"discarded":true}';
  get diagnostics n_o = row_count;
  -- Anexos podem ter imagem/áudio/nome de arquivo do cliente: saem inteiros (revisão do PR #37).
  delete from order_attachments where organization_id = p_org;
  get diagnostics n_a = row_count;
  insert into platform_audit_log (organization_id, actor_id, action, meta)
  values (p_org, app.current_user_id(), 'org.discard_pii', jsonb_build_object('customers', n_c, 'rawEvents', n_o, 'attachments', n_a));
  return jsonb_build_object('customers', n_c, 'rawEvents', n_o, 'attachments', n_a);
end $$;

