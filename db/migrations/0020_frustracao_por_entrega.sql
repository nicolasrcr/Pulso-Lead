-- A primeira entrega confirmada inicia o prazo, inclusive para pedidos importados.
create index order_status_frustration_due on order_status (project_id, delivered_at)
where delivered_at is not null and payment_status not in ('pago','parcial')
  and platform_status in ('criado','em_analise','cobrado','inadimplente');

create function app.mark_frustrated(p_project uuid, p_now timestamptz default now()) returns int
language plpgsql set search_path = public as $$
declare candidate record; marked int := 0;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  for candidate in
    select s.order_id, s.platform_status from order_status s
    where project_id = p_project and delivered_at <= p_now - interval '360 hours'
      and payment_status not in ('pago','parcial') and paid_at is null
      and platform_status in ('criado','em_analise','cobrado','inadimplente')
      and not exists (select 1 from order_events e where e.order_id = s.order_id
                      and e.axis = 'payment' and e.to_value in ('parcial','pago'))
    order by s.order_id for update of s skip locked
  loop
    if app.transition_order(candidate.order_id,'platform',candidate.platform_status,'frustrado',p_now,null) then
      marked := marked + 1;
    end if;
  end loop;
  return marked;
end $$;
revoke all on function app.mark_frustrated(uuid,timestamptz) from public;
grant execute on function app.mark_frustrated(uuid,timestamptz) to app_user;
