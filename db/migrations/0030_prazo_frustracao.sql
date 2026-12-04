-- 0030: prazo para frustração configurável por projeto (Configurações > Pedidos, referência V2).
-- O 0023 fixou 360 h; volta a ler settings.overdue_grace_days (padrão 15 dias, que é o mesmo 360 h),
-- mantendo as condições do 0023 (sem pagamento registrado, nem por evento).

create or replace function app.mark_overdue(p_project uuid, p_now timestamptz default now()) returns int
language plpgsql set search_path = public as $$
declare n int := 0; r record; grace int;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  select coalesce((settings->>'overdue_grace_days')::int, 15) into grace from projects where id = p_project;
  for r in
    select s.order_id, s.platform_status from order_status s
     where s.project_id = p_project and s.platform_status in ('em_analise','criado','cobrado','inadimplente')
       and s.payment_status not in ('pago','parcial')
       and s.delivered_at <= p_now - make_interval(days => grace)
       and s.paid_at is null
       and not exists (select 1 from order_events e where e.order_id = s.order_id
                       and e.axis = 'payment' and e.to_value in ('pago','parcial'))
     order by s.order_id for update of s skip locked
  loop
    if app.transition_order(r.order_id, 'platform', r.platform_status, 'frustrado', p_now, null) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- Só o admin do projeto altera; vale a partir da próxima execução do job horário. Auditado.
create function app.set_overdue_grace_days(p_project uuid, p_days int) returns void
language plpgsql security definer set search_path = public as $$
declare org uuid; previous int;
begin
  select organization_id, coalesce((settings->>'overdue_grace_days')::int, 15) into strict org, previous
    from projects where id = p_project for update;
  if p_project is distinct from app.current_project_id() or not app.is_admin_of(org, p_project) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 180 then raise exception 'prazo inválido' using errcode = '22023'; end if;
  if not app.is_platform_admin() and app.org_suspended(org) then raise exception 'somente leitura' using errcode = '55006'; end if;
  if previous = p_days then return; end if;
  update projects set settings = jsonb_set(settings, '{overdue_grace_days}', to_jsonb(p_days)) where id = p_project;
  insert into audit_log (organization_id, project_id, actor_id, action, entity, entity_id, meta)
  values (org, p_project, app.current_user_id(), 'project.overdue_grace_days', 'project', p_project, jsonb_build_object('before', previous, 'after', p_days));
end $$;
revoke all on function app.set_overdue_grace_days(uuid, int) from public;
grant execute on function app.set_overdue_grace_days(uuid, int) to app_user;
