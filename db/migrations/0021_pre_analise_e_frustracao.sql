-- Regras do cliente: (1) todo pedido nasce em pré-análise (Reportado) e só é liberado depois de autorizado;
-- (2) entregue há mais de N dias (padrão 15) sem pagamento Pago nem Parcial vira Frustrado.
-- Pedidos já existentes não mudam de status.
alter table order_status alter column platform_status set default 'em_analise';

create or replace function app.release_order(p_order uuid) returns jsonb
language plpgsql set search_path = public as $$
declare o orders%rowtype; bom jsonb; n int := 0; r record;
begin
  select * into o from orders where id = p_order for update;       -- RLS: invisível = inexistente
  if not found then raise exception 'pedido não encontrado' using errcode = '02000'; end if;
  if o.released_at is not null then return jsonb_build_object('released', false, 'reason', 'already'); end if;
  if (select platform_status from order_status where order_id = o.id) in ('em_analise','cancelado','cancelado_sem_custo','cancelado_com_custo') then
    raise exception 'pedido não autorizado na pré-análise' using errcode = 'PA001';
  end if;
  select p.bom into bom from product_plans p where p.id = o.plan_id;

  -- trava os itens em ordem estável (evita deadlock) e confere TODOS antes de baixar qualquer um
  perform 1 from stock_items
   where id in (select (b->>'stockItemId')::uuid from jsonb_array_elements(coalesce(bom, '[]')) b)
   order by id for update;
  for r in
    select i.id, i.sku, i.quantity, sum((b->>'qty')::int) as need
      from jsonb_array_elements(coalesce(bom, '[]')) b
      join stock_items i on i.id = (b->>'stockItemId')::uuid
     group by i.id, i.sku, i.quantity order by i.id
  loop
    if r.need <= 0 then raise exception 'quantidade inválida na BOM' using errcode = '22023'; end if;
    if r.quantity < r.need then
      raise exception 'estoque insuficiente: % (saldo %, necessário %)', r.sku, r.quantity, r.need
        using errcode = '55000';
    end if;
  end loop;
  for r in
    select i.id, sum((b->>'qty')::int) as need
      from jsonb_array_elements(coalesce(bom, '[]')) b
      join stock_items i on i.id = (b->>'stockItemId')::uuid
     group by i.id order by i.id
  loop
    update stock_items set quantity = quantity - r.need where id = r.id;
    insert into stock_movements (organization_id, project_id, stock_item_id, order_id, delta, reason)
    values (o.organization_id, o.project_id, r.id, o.id, -r.need, 'release');
    n := n + 1;
  end loop;

  update orders set released_at = now(), updated_at = now() where id = o.id;
  insert into order_events (organization_id, project_id, order_id, axis, to_value, actor_id)
  values (o.organization_id, o.project_id, o.id, 'system', 'released', app.current_user_id());
  return jsonb_build_object('released', true, 'movements', n);
end $$;

create or replace function app.register_return(p_order uuid, p_disposition text, p_reason text) returns jsonb
language plpgsql set search_path = public as $$
declare o orders%rowtype; cur text; bom jsonb; r record; ok boolean;
begin
  if p_disposition not in ('returned','discarded') then
    raise exception 'disposição inválida' using errcode = '22023';
  end if;
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'pedido não encontrado' using errcode = '02000'; end if;
  select platform_status into cur from order_status where order_id = p_order;
  if cur not in ('cobrado','inadimplente','frustrado') or exists (select 1 from order_returns where order_id = p_order) then
    raise exception 'pedido não admite devolução no estado atual (%)', cur using errcode = '55000';
  end if;

  if p_disposition = 'returned' and o.released_at is not null then
    select p.bom into bom from product_plans p where p.id = o.plan_id;
    perform 1 from stock_items
     where id in (select (b->>'stockItemId')::uuid from jsonb_array_elements(coalesce(bom,'[]')) b) order by id for update;
    for r in
      select i.id, sum((b->>'qty')::int) as need
        from jsonb_array_elements(coalesce(bom,'[]')) b join stock_items i on i.id = (b->>'stockItemId')::uuid
       group by i.id order by i.id
    loop
      update stock_items set quantity = quantity + r.need where id = r.id;
      insert into stock_movements (organization_id, project_id, stock_item_id, order_id, delta, reason)
      values (o.organization_id, o.project_id, r.id, o.id, r.need, 'return');
    end loop;
  end if;

  insert into order_returns (organization_id, project_id, order_id, status, qty_returned, qty_discarded)
  values (o.organization_id, o.project_id, o.id, 'concluida',
          case when p_disposition = 'returned' then 1 else 0 end, case when p_disposition = 'discarded' then 1 else 0 end);
  ok := app.transition_order(p_order, 'platform', cur, 'devolucao_concluida', now(), app.current_user_id());
  if not ok then raise exception 'estado mudou durante a devolução' using errcode = '55000'; end if;
  perform app.reverse_commission(p_order, coalesce(p_reason, p_disposition));
  insert into order_events (organization_id, project_id, order_id, axis, to_value, actor_id, payload)
  values (o.organization_id, o.project_id, o.id, 'system', p_disposition, app.current_user_id(), jsonb_build_object('reason', p_reason));
  return jsonb_build_object('ok', true, 'disposition', p_disposition);
end $$;

-- Substitui a marcação automática de inadimplência. Nome mantido para não quebrar job e rota.
create or replace function app.mark_overdue(p_project uuid, p_now timestamptz default now()) returns int
language plpgsql set search_path = public as $$
declare grace int; n int := 0; r record;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  select coalesce((settings->>'overdue_grace_days')::int, 15) into grace from projects where id = p_project;
  for r in
    select s.order_id, s.platform_status from order_status s
     where s.project_id = p_project and s.platform_status in ('em_analise','criado','cobrado','inadimplente')
       and s.payment_status not in ('pago','parcial')
       and s.delivered_at is not null
       and floor(extract(epoch from (p_now - s.delivered_at)) / 86400) > grace
     order by s.order_id for update of s skip locked
  loop
    if app.transition_order(r.order_id, 'platform', r.platform_status, 'frustrado', p_now, null) then n := n + 1; end if;
  end loop;
  return n;
end $$;
