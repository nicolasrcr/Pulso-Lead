-- 0034: visão de cobrança no Kanban (pedido do cliente em 2026-12-05).
-- Tipo de logística (transportadora ou Correios), prazo de entrega para estimar a chegada,
-- foto do vendedor e prazos padrão por projeto.

alter table orders add column logistics_type text not null default 'transportadora'
  check (logistics_type in ('transportadora','correios'));
-- Prazo informado no pedido (dias corridos). Nulo = padrão do projeto para o tipo de logística.
alter table orders add column delivery_days smallint check (delivery_days between 1 and 90);

-- Pedidos já marcados como "Retirar nos Correios" passam a ser logística Correios.
-- Como no 0027: o backfill não pode bater na trava de organização suspensa nem mexer em updated_at.
alter table orders disable trigger user;
update orders o set logistics_type = 'correios'
  from customers c where c.id = o.customer_id and c.address->>'deliveryMode' = 'pickup';
alter table orders enable trigger user;

create index orders_logistics_idx on orders (project_id, logistics_type);

-- Foto do usuário (vendedor/afiliado) no cartão. Só https, para não servir conteúdo misto.
alter table app_users add column avatar_url text
  check (avatar_url is null or (avatar_url ~ '^https://' and length(avatar_url) <= 500));
grant select (avatar_url) on app_users to app_user;   -- 0025 usa grant por coluna

-- O próprio usuário troca a foto; ninguém troca a de outro.
create function app.set_my_avatar(p_url text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := app.current_user_id();
begin
  if uid is null then raise exception 'sem sessão' using errcode = '42501'; end if;
  if p_url is not null and not (p_url ~ '^https://' and length(p_url) <= 500) then
    raise exception 'url inválida' using errcode = '22023';
  end if;
  update app_users set avatar_url = nullif(p_url, '') where id = uid;
end $$;
revoke all on function app.set_my_avatar(text) from public;
grant execute on function app.set_my_avatar(text) to app_user;

-- Prazo padrão de entrega por tipo de logística (settings.delivery_days.{transportadora,correios}).
-- Só o admin do projeto altera. Auditado.
create function app.set_delivery_days(p_project uuid, p_transportadora int, p_correios int) returns void
language plpgsql security definer set search_path = public as $$
declare org uuid; previous jsonb;
begin
  select organization_id, settings->'delivery_days' into strict org, previous from projects where id = p_project for update;
  if p_project is distinct from app.current_project_id() or not app.is_admin_of(org, p_project) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if p_transportadora is null or p_transportadora not between 1 and 90
     or p_correios is null or p_correios not between 1 and 90 then
    raise exception 'prazo inválido' using errcode = '22023';
  end if;
  if not app.is_platform_admin() and app.org_suspended(org) then raise exception 'somente leitura' using errcode = '55006'; end if;
  update projects set settings = jsonb_set(settings, '{delivery_days}',
    jsonb_build_object('transportadora', p_transportadora, 'correios', p_correios)) where id = p_project;
  insert into audit_log (organization_id, project_id, actor_id, action, entity, entity_id, meta)
  values (org, p_project, app.current_user_id(), 'project.delivery_days', 'project', p_project,
          jsonb_build_object('before', previous, 'after', jsonb_build_object('transportadora', p_transportadora, 'correios', p_correios)));
end $$;
revoke all on function app.set_delivery_days(uuid, int, int) from public;
grant execute on function app.set_delivery_days(uuid, int, int) to app_user;
