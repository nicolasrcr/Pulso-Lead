create or replace function app.mark_overdue(p_project uuid, p_now timestamptz default now()) returns int
language plpgsql set search_path = public as $$
declare n int := 0; r record;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  for r in
    select s.order_id, s.platform_status from order_status s
     where s.project_id = p_project and s.platform_status in ('em_analise','criado','cobrado','inadimplente')
       and s.payment_status not in ('pago','parcial')
       and s.delivered_at <= p_now - interval '360 hours'
       and s.paid_at is null
       and not exists (select 1 from order_events e where e.order_id = s.order_id
                       and e.axis = 'payment' and e.to_value in ('pago','parcial'))
     order by s.order_id for update of s skip locked
  loop
    if app.transition_order(r.order_id, 'platform', r.platform_status, 'frustrado', p_now, null) then n := n + 1; end if;
  end loop;
  return n;
end $$;
