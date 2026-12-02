-- Pulso-Lead homologação: migrations 0005 a 0021 + seed. Rodar UMA vez no SQL Editor do Supabase (projeto nifuwnwrpcvhiyzlokff).
begin;

-- ===== 0005_auth_admin.sql =====
-- Autenticação, sessões e operações administrativas. Funções security definer com verificação explícita de autorização.
-- A aplicação (app_user) NÃO escreve em organizations/projects/memberships/app_users diretamente: só por estas funções.

alter table app_users add column password_hash text, add column disabled_at timestamptz;

alter table memberships add constraint memberships_caps_known check (capabilities <@ array[
  'orders.create','orders.read_all','orders.edit','orders.status.own_after_delivery','orders.status.all',
  'billing.status','notes.create','notes.read','reports.read','dashboard.full','dashboard.own',
  'products.manage','products.private.read','users.manage','checkout_links.read']::text[]);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app_users(id) on delete cascade,
  token_hash text not null unique,            -- só o hash do token opaco
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
alter table sessions enable row level security;  -- sem policy e sem grant: invisível para app_user
revoke all on sessions from public, app_user;

-- ---------- helpers de autorização ----------
create or replace function app.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select platform_admin from app_users where id = app.current_user_id() and disabled_at is null), false)
$$;

-- org_admin da organização, ou project_admin do projeto, ou admin da plataforma
create or replace function app.is_admin_of(p_org uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_platform_admin()
      or exists (select 1 from memberships m
                 where m.user_id = app.current_user_id() and m.approved_at is not null
                   and m.organization_id = p_org and m.role = 'org_admin' and m.project_id is null)
      or (p_project is not null and exists (select 1 from memberships m
                 where m.user_id = app.current_user_id() and m.approved_at is not null
                   and m.organization_id = p_org and m.role = 'project_admin' and m.project_id = p_project))
$$;

create or replace function app.is_org_admin(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_platform_admin()
      or exists (select 1 from memberships m
                 where m.user_id = app.current_user_id() and m.approved_at is not null
                   and m.organization_id = p_org and m.role = 'org_admin' and m.project_id is null)
$$;

-- visibilidade da equipe
create policy memberships_admin on memberships for select to app_user
  using (app.is_admin_of(organization_id, project_id));
create policy app_users_team on app_users for select to app_user
  using (exists (select 1 from memberships m where m.user_id = app_users.id and app.is_admin_of(m.organization_id, m.project_id)));

-- ---------- cadastro e sessão (antes de existir contexto de usuário) ----------
create or replace function app.register_user(p_email citext, p_name text, p_hash text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if coalesce(trim(p_name), '') = '' or coalesce(p_hash, '') = '' then
    raise exception 'dados obrigatórios' using errcode = '22023';
  end if;
  insert into app_users (email, name, password_hash) values (p_email, trim(p_name), p_hash) returning id into v;
  return v;
end $$;

create or replace function app.auth_lookup(p_email citext) returns table (id uuid, password_hash text)
language sql stable security definer set search_path = public as $$
  select u.id, u.password_hash from app_users u where u.email = p_email and u.disabled_at is null and u.password_hash is not null
$$;

create or replace function app.session_create(p_user uuid, p_token_hash text, p_ttl interval) returns timestamptz
language sql security definer set search_path = public as $$
  insert into sessions (user_id, token_hash, expires_at) values (p_user, p_token_hash, now() + p_ttl) returning expires_at
$$;

create or replace function app.session_user(p_token_hash text) returns uuid
language sql stable security definer set search_path = public as $$
  select s.user_id from sessions s join app_users u on u.id = s.user_id
  where s.token_hash = p_token_hash and s.revoked_at is null and s.expires_at > now() and u.disabled_at is null
$$;

create or replace function app.session_revoke(p_token_hash text) returns void
language sql security definer set search_path = public as $$
  update sessions set revoked_at = now() where token_hash = p_token_hash and revoked_at is null
$$;

-- ---------- organização, projeto e equipe ----------
create or replace function app.create_organization(p_name text, p_cnpj text, p_slug text, p_admin_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not app.is_platform_admin() then raise exception 'apenas admin da plataforma' using errcode = '42501'; end if;
  insert into organizations (name, cnpj, slug) values (p_name, p_cnpj, p_slug) returning id into v;
  if p_admin_user is not null then
    insert into memberships (user_id, organization_id, project_id, role, approved_at) values (p_admin_user, v, null, 'org_admin', now());
  end if;
  return v;
end $$;

create or replace function app.create_project(p_org uuid, p_name text, p_template_key text, p_template_version int) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not app.is_org_admin(p_org) then raise exception 'apenas org_admin da organização' using errcode = '42501'; end if;
  insert into projects (organization_id, name, template_key, template_version) values (p_org, trim(p_name), p_template_key, p_template_version) returning id into v;
  return v;
end $$;

create or replace function app.request_membership(p_org uuid, p_project uuid, p_role text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if app.current_user_id() is null then raise exception 'não autenticado' using errcode = '42501'; end if;
  if p_role not in ('operator', 'affiliate') then raise exception 'papel não solicitável' using errcode = '22023'; end if;
  if not exists (select 1 from projects where id = p_project and organization_id = p_org) then
    raise exception 'projeto não pertence à organização' using errcode = '22023';
  end if;
  insert into memberships (user_id, organization_id, project_id, role) values (app.current_user_id(), p_org, p_project, p_role) returning id into v;
  return v;
end $$;

create or replace function app.approve_membership(p_id uuid, p_capabilities text[]) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships;
begin
  select * into m from memberships where id = p_id;
  if not found then raise exception 'membership inexistente' using errcode = '02000'; end if;
  if m.user_id = app.current_user_id() and not app.is_platform_admin() then
    raise exception 'ninguém aprova o próprio cadastro' using errcode = '42501';
  end if;
  if not app.is_admin_of(m.organization_id, m.project_id) then raise exception 'sem permissão' using errcode = '42501'; end if;
  -- project_admin só aprova papéis abaixo do seu
  if m.role in ('org_admin', 'project_admin') and not app.is_org_admin(m.organization_id) then
    raise exception 'apenas org_admin aprova este papel' using errcode = '42501';
  end if;
  update memberships set approved_at = coalesce(approved_at, now()), capabilities = coalesce(p_capabilities, '{}') where id = p_id;
end $$;

create or replace function app.reject_membership(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships;
begin
  select * into m from memberships where id = p_id and approved_at is null;
  if not found then return; end if;
  if not app.is_admin_of(m.organization_id, m.project_id) then raise exception 'sem permissão' using errcode = '42501'; end if;
  delete from memberships where id = p_id;
end $$;

-- Execução: só app_user (nunca PUBLIC)
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.prosecdef loop
    execute format('revoke all on function %s from public', f.sig);
    execute format('grant execute on function %s to app_user', f.sig);
  end loop;
end $$;


-- ===== 0006_orders.sql =====
-- Fase 2: criação idempotente de pedidos, liberação (baixa única), transição com CAS e contador de volume.
-- Funções "invoker" respeitam o RLS; bump_usage e volume_status são "definer" porque usage_counters
-- é de plataforma (sem grant direto ao app_user) e fazem a própria autorização.
alter table orders add column if not exists created_by uuid references app_users(id);

create or replace function app.bump_usage(p_org uuid, p_project uuid, p_metric text) returns int
language plpgsql security definer set search_path = public as $$
declare v int; per date := ((now() at time zone 'UTC') - interval '3 hours')::date;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  if not exists (select 1 from projects where id = p_project and organization_id = p_org) then
    raise exception 'projeto não pertence à organização' using errcode = '22023';
  end if;
  if p_metric not in ('orders_created','orders_imported') then
    raise exception 'métrica inválida' using errcode = '22023';
  end if;
  insert into usage_counters (organization_id, project_id, metric, period, value)
  values (p_org, p_project, p_metric, date_trunc('month', per)::date, 1)
  on conflict (organization_id, metric, period, coalesce(project_id, '00000000-0000-0000-0000-000000000000'))
  do update set value = usage_counters.value + 1
  returning value into v;
  return v;
end $$;

create or replace function app.volume_status(p_org uuid)
returns table (used int, cap int, pct int, alert text, over boolean)
language plpgsql stable security definer set search_path = public as $$
declare u int; c int; per date := date_trunc('month', ((now() at time zone 'UTC') - interval '3 hours'))::date;
begin
  if not (exists (select 1 from app_users x where x.id = app.current_user_id() and x.platform_admin)
       or exists (select 1 from memberships m where m.user_id = app.current_user_id()
                  and m.organization_id = p_org and m.approved_at is not null)) then
    raise exception 'sem acesso à organização' using errcode = '42501';
  end if;
  select coalesce(sum(value), 0)::int into u from usage_counters
   where organization_id = p_org and period = per;
  select s.order_cap into c from subscriptions s
   where s.organization_id = p_org and s.status <> 'encerrado' order by s.created_at desc limit 1;
  c := coalesce(c, 0);
  used := u; cap := c;
  pct := case when c > 0 then (u * 100) / c else 0 end;
  over := c > 0 and u > c;
  alert := case when c > 0 and u >= c then '100' when c > 0 and u * 100 >= c * 80 then '80' end;
  return next;
end $$;

create or replace function app.create_order(
  p_project uuid, p_plan uuid, p_affiliate uuid, p_customer jsonb, p_cpf_enc bytea,
  p_total int, p_after_pay boolean, p_scheduled date, p_external_id text, p_origin text, p_batch uuid
) returns jsonb language plpgsql set search_path = public as $$
declare org uuid; oid uuid; cid uuid; existing uuid; metric text; vol jsonb;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  select organization_id into org from projects where id = p_project;
  metric := case p_origin when 'created' then 'orders_created' when 'imported' then 'orders_imported' end;
  if metric is null then raise exception 'origem inválida' using errcode = '22023'; end if;
  if p_total < 0 then raise exception 'total inválido' using errcode = '22023'; end if;
  if not exists (select 1 from product_plans where id = p_plan and project_id = p_project) then
    raise exception 'plano não pertence ao projeto' using errcode = '23503';
  end if;

  insert into orders (organization_id, project_id, external_id, plan_id, affiliate_id, total_cents,
                      after_pay, scheduled_for, import_batch_id, created_by)
  values (org, p_project, p_external_id, p_plan, p_affiliate, p_total, p_after_pay, p_scheduled, p_batch,
          app.current_user_id())
  on conflict (project_id, external_id) where external_id is not null do nothing
  returning id into oid;

  if oid is null then   -- já existia: idempotente, sem recontabilizar
    select id into existing from orders where project_id = p_project and external_id = p_external_id;
    select to_jsonb(v) into vol from app.volume_status(org) v;
    return jsonb_build_object('id', existing, 'created', false, 'volume', vol);
  end if;

  if p_customer ? 'cpf_hash' and nullif(p_customer->>'cpf_hash','') is not null then
    select id into cid from customers where project_id = p_project and cpf_hash = p_customer->>'cpf_hash' limit 1;
  end if;
  if cid is null then
    insert into customers (organization_id, project_id, name, cpf_encrypted, cpf_hash, phone, email, address)
    values (org, p_project, coalesce(nullif(p_customer->>'name',''), 'Sem nome'), p_cpf_enc,
            nullif(p_customer->>'cpf_hash',''), nullif(p_customer->>'phone',''),
            nullif(p_customer->>'email',''), coalesce(p_customer->'address', '{}'))
    returning id into cid;
  end if;
  update orders set customer_id = cid where id = oid;

  insert into order_status (order_id, organization_id, project_id, payment_status)
  values (oid, org, p_project, case when p_after_pay then 'sem_status' else 'pendente' end);
  insert into order_events (organization_id, project_id, order_id, axis, to_value, actor_id, payload)
  values (org, p_project, oid, 'system', 'created', app.current_user_id(), jsonb_build_object('origin', p_origin));

  perform app.bump_usage(org, p_project, metric);
  select to_jsonb(v) into vol from app.volume_status(org) v;
  return jsonb_build_object('id', oid, 'created', true, 'volume', vol);
end $$;

create or replace function app.release_order(p_order uuid) returns jsonb
language plpgsql set search_path = public as $$
declare o orders%rowtype; bom jsonb; n int := 0; r record;
begin
  select * into o from orders where id = p_order for update;       -- RLS: invisível = inexistente
  if not found then raise exception 'pedido não encontrado' using errcode = '02000'; end if;
  if o.released_at is not null then return jsonb_build_object('released', false, 'reason', 'already'); end if;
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

create or replace function app.transition_order(
  p_order uuid, p_axis text, p_from text, p_to text, p_at timestamptz, p_actor uuid
) returns boolean language plpgsql set search_path = public as $$
declare s order_status%rowtype; cur text;
begin
  if p_axis not in ('platform','shipping','payment') then
    raise exception 'eixo desconhecido' using errcode = '22023';
  end if;
  select * into s from order_status where order_id = p_order for update;
  if not found then raise exception 'pedido não encontrado' using errcode = '02000'; end if;
  cur := case p_axis when 'platform' then s.platform_status when 'shipping' then s.shipping_status
                     else s.payment_status end;
  if cur is distinct from p_from then return false; end if;                      -- compare-and-swap
  if p_axis = 'shipping' and s.shipping_last_event_at is not null and p_at < s.shipping_last_event_at then
    return false;                                                                -- evento antigo não regride
  end if;

  update order_status set
    platform_status = case when p_axis = 'platform' then p_to else platform_status end,
    shipping_status = case when p_axis = 'shipping' then p_to else shipping_status end,
    payment_status  = case when p_axis = 'payment'  then p_to else payment_status end,
    shipping_last_event_at = case when p_axis = 'shipping' then p_at else shipping_last_event_at end,
    paid_at = case when p_axis = 'payment' and p_to = 'pago' then coalesce(paid_at, p_at) else paid_at end,
    delivered_at = case when p_axis = 'shipping' and p_to in ('entregue','entregue_caixa')
                        then coalesce(delivered_at, p_at) else delivered_at end,
    updated_at = now()
  where order_id = p_order;
  insert into order_events (organization_id, project_id, order_id, axis, from_value, to_value, actor_id, occurred_at)
  values (s.organization_id, s.project_id, p_order, p_axis, p_from, p_to, p_actor, p_at);
  return true;
end $$;

revoke all on function app.bump_usage(uuid,uuid,text), app.volume_status(uuid),
  app.create_order(uuid,uuid,uuid,jsonb,bytea,int,boolean,date,text,text,uuid),
  app.release_order(uuid), app.transition_order(uuid,text,text,text,timestamptz,uuid) from public;
grant execute on function app.bump_usage(uuid,uuid,text), app.volume_status(uuid),
  app.create_order(uuid,uuid,uuid,jsonb,bytea,int,boolean,date,text,text,uuid),
  app.release_order(uuid), app.transition_order(uuid,text,text,text,timestamptz,uuid) to app_user;


-- ===== 0007_commission_returns.sql =====
-- Fase 4 (núcleo, sem integrações): ledger de comissão, devoluções e inadimplência.
-- O ledger e o histórico de eventos passam a ser imutáveis para a aplicação (só INSERT).
revoke update, delete on commission_ledger from app_user;
revoke update, delete on order_events from app_user;
create unique index if not exists stock_return_once on stock_movements (order_id, stock_item_id) where reason = 'return';
create unique index if not exists order_returns_once on order_returns (order_id);

-- Crédito de comissão: só com pagamento confirmado, afiliado e uma única vez por pedido (commission_once).
-- Espelha @pulso/domain commissionCents: percentual em bps com arredondamento meio para cima; fixo em centavos.
create or replace function app.accrue_commission(p_order uuid) returns int
language plpgsql set search_path = public as $$
declare o orders%rowtype; st text; rule jsonb; amt int; n int;
begin
  select * into o from orders where id = p_order;
  if not found then raise exception 'pedido não encontrado' using errcode = '02000'; end if;
  if o.affiliate_id is null then return null; end if;
  select payment_status into st from order_status where order_id = p_order;
  if st is distinct from 'pago' then return null; end if;
  select commission_rule into rule from product_plans where id = o.plan_id;
  rule := coalesce(rule, '{"type":"percent","bps":0}'::jsonb);
  amt := case rule->>'type'
    when 'fixed' then (rule->>'cents')::int
    when 'percent' then floor((o.total_cents::numeric * (rule->>'bps')::int + 5000) / 10000)::int
  end;
  if amt is null or amt < 0 then raise exception 'regra de comissão inválida' using errcode = '22023'; end if;
  insert into commission_ledger (organization_id, project_id, order_id, affiliate_id, kind, amount_cents)
  values (o.organization_id, o.project_id, o.id, o.affiliate_id, 'accrual', amt)
  on conflict (order_id, kind) do nothing;
  get diagnostics n = row_count;
  return case when n = 0 then null else amt end;
end $$;

-- Estorno: espelha exatamente o accrual (sem recalcular), uma única vez.
create or replace function app.reverse_commission(p_order uuid, p_reason text) returns int
language plpgsql set search_path = public as $$
declare a commission_ledger%rowtype; n int; refund int;
begin
  select * into a from commission_ledger where order_id = p_order and kind = 'accrual';
  if not found then return null; end if;
  refund := -a.amount_cents;
  insert into commission_ledger (organization_id, project_id, order_id, affiliate_id, kind, amount_cents, reason)
  values (a.organization_id, a.project_id, a.order_id, a.affiliate_id, 'reversal', refund, p_reason)
  on conflict (order_id, kind) do nothing;
  get diagnostics n = row_count;
  if n = 0 then return null; end if;
  return refund;
end $$;

create or replace function app.transition_order(
  p_order uuid, p_axis text, p_from text, p_to text, p_at timestamptz, p_actor uuid
) returns boolean language plpgsql set search_path = public as $$
declare s order_status%rowtype; cur text;
begin
  if p_axis not in ('platform','shipping','payment') then
    raise exception 'eixo desconhecido' using errcode = '22023';
  end if;
  select * into s from order_status where order_id = p_order for update;
  if not found then raise exception 'pedido não encontrado' using errcode = '02000'; end if;
  cur := case p_axis when 'platform' then s.platform_status when 'shipping' then s.shipping_status
                     else s.payment_status end;
  if cur is distinct from p_from then return false; end if;                      -- compare-and-swap
  if p_axis = 'shipping' and s.shipping_last_event_at is not null and p_at < s.shipping_last_event_at then
    return false;                                                                -- evento antigo não regride
  end if;

  update order_status set
    platform_status = case when p_axis = 'platform' then p_to else platform_status end,
    shipping_status = case when p_axis = 'shipping' then p_to else shipping_status end,
    payment_status  = case when p_axis = 'payment'  then p_to else payment_status end,
    shipping_last_event_at = case when p_axis = 'shipping' then p_at else shipping_last_event_at end,
    paid_at = case when p_axis = 'payment' and p_to = 'pago' then coalesce(paid_at, p_at) else paid_at end,
    delivered_at = case when p_axis = 'shipping' and p_to in ('entregue','entregue_caixa')
                        then coalesce(delivered_at, p_at) else delivered_at end,
    updated_at = now()
  where order_id = p_order;
  insert into order_events (organization_id, project_id, order_id, axis, from_value, to_value, actor_id, occurred_at)
  values (s.organization_id, s.project_id, p_order, p_axis, p_from, p_to, p_actor, p_at);
  if p_axis = 'payment' and p_to = 'pago' then perform app.accrue_commission(p_order); end if;
  return true;
end $$;


-- Devolução (1 unidade por pedido): "returned" repõe a BOM no estoque quando o pedido foi liberado;
-- "discarded" não repõe. Em ambos: plataforma -> devolucao_concluida e estorno da comissão.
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
  if cur not in ('cobrado','inadimplente') or exists (select 1 from order_returns where order_id = p_order) then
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

-- Inadimplência: dias completos após a entrega > prazo do projeto (settings.overdue_grace_days, padrão 15),
-- sem pagamento. Idempotente; ignora pedidos já travados por outra transação.
create or replace function app.mark_overdue(p_project uuid, p_now timestamptz default now()) returns int
language plpgsql set search_path = public as $$
declare grace int; n int := 0; r record;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  select coalesce((settings->>'overdue_grace_days')::int, 15) into grace from projects where id = p_project;
  for r in
    select s.order_id from order_status s
     where s.project_id = p_project and s.platform_status = 'cobrado' and s.payment_status <> 'pago'
       and s.delivered_at is not null
       and floor(extract(epoch from (p_now - s.delivered_at)) / 86400) > grace
     order by s.order_id for update of s skip locked
  loop
    if app.transition_order(r.order_id, 'platform', 'cobrado', 'inadimplente', p_now, null) then n := n + 1; end if;
  end loop;
  return n;
end $$;

revoke all on function app.accrue_commission(uuid), app.reverse_commission(uuid,text),
  app.register_return(uuid,text,text), app.mark_overdue(uuid,timestamptz) from public;
grant execute on function app.accrue_commission(uuid), app.reverse_commission(uuid,text),
  app.register_return(uuid,text,text), app.mark_overdue(uuid,timestamptz) to app_user;

-- create_order passa a validar o afiliado (FK ignora RLS: sem isso dava para vincular afiliado de outro tenant).
create or replace function app.create_order(
  p_project uuid, p_plan uuid, p_affiliate uuid, p_customer jsonb, p_cpf_enc bytea,
  p_total int, p_after_pay boolean, p_scheduled date, p_external_id text, p_origin text, p_batch uuid
) returns jsonb language plpgsql set search_path = public as $$
declare org uuid; oid uuid; cid uuid; existing uuid; metric text; vol jsonb;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  select organization_id into org from projects where id = p_project;
  metric := case p_origin when 'created' then 'orders_created' when 'imported' then 'orders_imported' end;
  if metric is null then raise exception 'origem inválida' using errcode = '22023'; end if;
  if p_total < 0 then raise exception 'total inválido' using errcode = '22023'; end if;
  if not exists (select 1 from product_plans where id = p_plan and project_id = p_project) then
    raise exception 'plano não pertence ao projeto' using errcode = '23503';
  end if;
  if p_affiliate is not null and not exists (select 1 from affiliates where id = p_affiliate and project_id = p_project) then
    raise exception 'afiliado não pertence ao projeto' using errcode = '23503';
  end if;

  insert into orders (organization_id, project_id, external_id, plan_id, affiliate_id, total_cents,
                      after_pay, scheduled_for, import_batch_id, created_by)
  values (org, p_project, p_external_id, p_plan, p_affiliate, p_total, p_after_pay, p_scheduled, p_batch,
          app.current_user_id())
  on conflict (project_id, external_id) where external_id is not null do nothing
  returning id into oid;

  if oid is null then   -- já existia: idempotente, sem recontabilizar
    select id into existing from orders where project_id = p_project and external_id = p_external_id;
    select to_jsonb(v) into vol from app.volume_status(org) v;
    return jsonb_build_object('id', existing, 'created', false, 'volume', vol);
  end if;

  if p_customer ? 'cpf_hash' and nullif(p_customer->>'cpf_hash','') is not null then
    select id into cid from customers where project_id = p_project and cpf_hash = p_customer->>'cpf_hash' limit 1;
  end if;
  if cid is null then
    insert into customers (organization_id, project_id, name, cpf_encrypted, cpf_hash, phone, email, address)
    values (org, p_project, coalesce(nullif(p_customer->>'name',''), 'Sem nome'), p_cpf_enc,
            nullif(p_customer->>'cpf_hash',''), nullif(p_customer->>'phone',''),
            nullif(p_customer->>'email',''), coalesce(p_customer->'address', '{}'))
    returning id into cid;
  end if;
  update orders set customer_id = cid where id = oid;

  insert into order_status (order_id, organization_id, project_id, payment_status)
  values (oid, org, p_project, case when p_after_pay then 'sem_status' else 'pendente' end);
  insert into order_events (organization_id, project_id, order_id, axis, to_value, actor_id, payload)
  values (org, p_project, oid, 'system', 'created', app.current_user_id(), jsonb_build_object('origin', p_origin));

  perform app.bump_usage(org, p_project, metric);
  select to_jsonb(v) into vol from app.volume_status(org) v;
  return jsonb_build_object('id', oid, 'created', true, 'volume', vol);
end $$;


-- ===== 0008_dashboard.sql =====
-- Fase 5: o dashboard lê agregados (dash_daily), nunca varre pedidos ao vivo.
-- dash_refresh guarda quando cada projeto foi atualizado pela última vez (para o alerta de atraso).
create table dash_refresh (
  project_id uuid primary key references projects(id),
  organization_id uuid not null references organizations(id),
  refreshed_at timestamptz not null default now()
);
alter table dash_refresh enable row level security;
alter table dash_refresh force row level security;
create policy dash_refresh_tenant on dash_refresh for all to app_user
  using (app.row_visible(project_id)) with check (app.row_visible(project_id));
grant select, insert, update, delete on dash_refresh to app_user;

-- Recalcula o recorte [p_from, p_to] (dia = data local UTC-3 da criação do pedido). Idempotente:
-- apaga o recorte e regrava a partir dos pedidos; lock por projeto evita refresh concorrente duplicado.
create or replace function app.refresh_dash(p_project uuid, p_from date default null, p_to date default null) returns int
language plpgsql set search_path = public as $$
declare org uuid; d1 date; d2 date; today date := ((now() at time zone 'UTC') - interval '3 hours')::date; n int;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  select organization_id into org from projects where id = p_project;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text, 0));
  d2 := coalesce(p_to, today);
  d1 := coalesce(p_from, (select min(((created_at at time zone 'UTC') - interval '3 hours')::date) from orders where project_id = p_project), d2);
  if d1 > d2 then raise exception 'intervalo inválido' using errcode = '22023'; end if;

  delete from dash_daily where project_id = p_project and day between d1 and d2;
  insert into dash_daily (organization_id, project_id, day, affiliate_id, uf, plan_id, orders, gross_cents,
                          paid, paid_cents, delivered, lost, returned, overdue, refreshed_at)
  select org, p_project, ((o.created_at at time zone 'UTC') - interval '3 hours')::date as day,
         o.affiliate_id, nullif(upper(left(c.address->>'uf', 2)), '')::char(2), o.plan_id,
         count(*)::int, coalesce(sum(o.total_cents), 0)::bigint,
         count(*) filter (where s.payment_status = 'pago')::int,
         coalesce(sum(o.total_cents) filter (where s.payment_status = 'pago'), 0)::bigint,
         count(*) filter (where s.shipping_status in ('entregue','entregue_caixa'))::int,
         count(*) filter (where s.shipping_status in ('perdido','roubado'))::int,
         count(*) filter (where s.platform_status = 'devolucao_concluida')::int,
         count(*) filter (where s.platform_status = 'inadimplente')::int, now()
    from orders o join order_status s on s.order_id = o.id left join customers c on c.id = o.customer_id
   where o.project_id = p_project
     and ((o.created_at at time zone 'UTC') - interval '3 hours')::date between d1 and d2
   group by 3, 4, 5, 6;
  get diagnostics n = row_count;

  insert into dash_refresh (project_id, organization_id, refreshed_at) values (p_project, org, now())
  on conflict (project_id) do update set refreshed_at = excluded.refreshed_at;
  return n;
end $$;

revoke all on function app.refresh_dash(uuid, date, date) from public;
grant execute on function app.refresh_dash(uuid, date, date) to app_user;


-- ===== 0009_webhooks_links.sql =====
-- Fase 6: fila de webhooks de saída, rastreio, link assinado de afiliado.
alter table webhook_deliveries add column if not exists last_error text;
alter table webhook_deliveries add column if not exists delivered_at timestamptz;
create index if not exists webhook_deliveries_due on webhook_deliveries (next_attempt_at) where status = 'pending';

-- Payload dos eventos: identificadores e status apenas. Nunca CPF, nome, telefone ou endereço.
create or replace function app.order_payload(p_order uuid) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'orderId', o.id, 'externalId', o.external_id, 'totalCents', o.total_cents, 'trackingCode', o.tracking_code,
    'status', jsonb_build_object('platform', s.platform_status, 'shipping', s.shipping_status, 'payment', s.payment_status),
    'occurredAt', now())
  from orders o join order_status s on s.order_id = o.id where o.id = p_order
$$;

create or replace function app.enqueue_webhooks(p_project uuid, p_event text, p_payload jsonb) returns int
language plpgsql set search_path = public as $$
declare n int;
begin
  insert into webhook_deliveries (organization_id, project_id, webhook_id, event, payload, next_attempt_at)
  select w.organization_id, w.project_id, w.id, p_event, p_payload, now()
    from outbound_webhooks w where w.project_id = p_project and w.active and p_event = any(w.events);
  get diagnostics n = row_count;
  return n;
end $$;

-- Rastreio registrado (etiqueta emitida): marca para sincronizar e notifica SHIPPING_REGISTER.
create or replace function app.set_tracking(p_order uuid, p_code text) returns void
language plpgsql set search_path = public as $$
declare o orders%rowtype;
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9-]{4,60}$' then
    raise exception 'código de rastreio inválido' using errcode = '22023';
  end if;
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'pedido não encontrado' using errcode = '02000'; end if;
  update orders set tracking_code = p_code, tracking_synced = false, tracking_synced_at = null,
                    tracking_sync_error = null, updated_at = now() where id = p_order;
  insert into order_events (organization_id, project_id, order_id, axis, to_value, actor_id, payload)
  values (o.organization_id, o.project_id, o.id, 'system', 'tracking_set', app.current_user_id(), jsonb_build_object('tracking', p_code));
  perform app.enqueue_webhooks(o.project_id, 'SHIPPING_REGISTER', app.order_payload(p_order) || '{"event":"SHIPPING_REGISTER"}'::jsonb);
end $$;

-- Link de afiliado: <afiliado>.<plano|->.<hmac-sha256 hex>, assinado com o link_secret do afiliado (nunca sai do banco).
create or replace function app.affiliate_link(p_affiliate uuid, p_plan uuid) returns text
language plpgsql set search_path = public as $$
declare a affiliates%rowtype; payload text;
begin
  select * into a from affiliates where id = p_affiliate;
  if not found then raise exception 'afiliado não encontrado' using errcode = '02000'; end if;
  if p_plan is not null and not exists (select 1 from product_plans where id = p_plan and project_id = a.project_id) then
    raise exception 'plano não pertence ao projeto' using errcode = '23503';
  end if;
  payload := a.id::text || '.' || coalesce(p_plan::text, '-');
  return payload || '.' || encode(hmac(convert_to(payload, 'UTF8'), convert_to(a.link_secret, 'UTF8'), 'sha256'), 'hex');
end $$;

-- As funções "definer" rodam como o dono das tabelas, e FORCE RLS vale para o dono. A resolução do link é pública
-- (sem usuário no contexto), então o dono precisa de leitura própria nestas duas tabelas. A policy é restrita ao papel
-- dono (o mesmo que roda as migrations e é dono das funções): app_user não é membro dele e não herda esse acesso.
do $$ begin
  execute format('create policy affiliates_definer_read on affiliates for select to %I using (true)', current_user);
  execute format('create policy product_plans_definer_read on product_plans for select to %I using (true)', current_user);
end $$;

-- Público (sem sessão): só devolve algo se a assinatura for válida e o afiliado estiver ativo.
create or replace function app.resolve_affiliate_link(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare parts text[]; a affiliates%rowtype; plan uuid; payload text;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if p_token is null or length(p_token) > 200 then return null; end if;
  parts := string_to_array(p_token, '.');
  if array_length(parts, 1) is distinct from 3 or parts[1] !~ uuid_re or (parts[2] <> '-' and parts[2] !~ uuid_re) or parts[3] !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into a from affiliates where id = parts[1]::uuid and active;
  if not found then return null; end if;
  payload := parts[1] || '.' || parts[2];
  if encode(hmac(convert_to(payload, 'UTF8'), convert_to(a.link_secret, 'UTF8'), 'sha256'), 'hex') <> parts[3] then return null; end if;
  if parts[2] <> '-' then
    plan := parts[2]::uuid;
    if not exists (select 1 from product_plans where id = plan and project_id = a.project_id and active) then return null; end if;
  end if;
  return jsonb_build_object('affiliateId', a.id, 'projectId', a.project_id, 'organizationId', a.organization_id, 'planId', plan);
end $$;

create or replace function app.transition_order(
  p_order uuid, p_axis text, p_from text, p_to text, p_at timestamptz, p_actor uuid
) returns boolean language plpgsql set search_path = public as $$
declare s order_status%rowtype; cur text;
begin
  if p_axis not in ('platform','shipping','payment') then
    raise exception 'eixo desconhecido' using errcode = '22023';
  end if;
  select * into s from order_status where order_id = p_order for update;
  if not found then raise exception 'pedido não encontrado' using errcode = '02000'; end if;
  cur := case p_axis when 'platform' then s.platform_status when 'shipping' then s.shipping_status
                     else s.payment_status end;
  if cur is distinct from p_from then return false; end if;                      -- compare-and-swap
  if p_axis = 'shipping' and s.shipping_last_event_at is not null and p_at < s.shipping_last_event_at then
    return false;                                                                -- evento antigo não regride
  end if;

  update order_status set
    platform_status = case when p_axis = 'platform' then p_to else platform_status end,
    shipping_status = case when p_axis = 'shipping' then p_to else shipping_status end,
    payment_status  = case when p_axis = 'payment'  then p_to else payment_status end,
    shipping_last_event_at = case when p_axis = 'shipping' then p_at else shipping_last_event_at end,
    paid_at = case when p_axis = 'payment' and p_to = 'pago' then coalesce(paid_at, p_at) else paid_at end,
    delivered_at = case when p_axis = 'shipping' and p_to in ('entregue','entregue_caixa')
                        then coalesce(delivered_at, p_at) else delivered_at end,
    updated_at = now()
  where order_id = p_order;
  insert into order_events (organization_id, project_id, order_id, axis, from_value, to_value, actor_id, occurred_at)
  values (s.organization_id, s.project_id, p_order, p_axis, p_from, p_to, p_actor, p_at);
  if p_axis = 'payment' and p_to = 'pago' then perform app.accrue_commission(p_order); end if;
  if p_axis = 'payment' then
    perform app.enqueue_webhooks(s.project_id, 'CHARGE_UPDATED', app.order_payload(p_order) || '{"event":"CHARGE_UPDATED"}'::jsonb);
  elsif p_axis = 'shipping' then
    perform app.enqueue_webhooks(s.project_id, 'SHIPPING_UPDATE', app.order_payload(p_order) || '{"event":"SHIPPING_UPDATE"}'::jsonb);
  end if;
  return true;
end $$;



-- create_order passa a enfileirar ORDER_CREATE.
create or replace function app.create_order(
  p_project uuid, p_plan uuid, p_affiliate uuid, p_customer jsonb, p_cpf_enc bytea,
  p_total int, p_after_pay boolean, p_scheduled date, p_external_id text, p_origin text, p_batch uuid
) returns jsonb language plpgsql set search_path = public as $$
declare org uuid; oid uuid; cid uuid; existing uuid; metric text; vol jsonb;
begin
  if not app.can_access_project(p_project) then
    raise exception 'projeto inacessível' using errcode = '42501';
  end if;
  select organization_id into org from projects where id = p_project;
  metric := case p_origin when 'created' then 'orders_created' when 'imported' then 'orders_imported' end;
  if metric is null then raise exception 'origem inválida' using errcode = '22023'; end if;
  if p_total < 0 then raise exception 'total inválido' using errcode = '22023'; end if;
  if not exists (select 1 from product_plans where id = p_plan and project_id = p_project) then
    raise exception 'plano não pertence ao projeto' using errcode = '23503';
  end if;
  if p_affiliate is not null and not exists (select 1 from affiliates where id = p_affiliate and project_id = p_project) then
    raise exception 'afiliado não pertence ao projeto' using errcode = '23503';
  end if;

  insert into orders (organization_id, project_id, external_id, plan_id, affiliate_id, total_cents,
                      after_pay, scheduled_for, import_batch_id, created_by)
  values (org, p_project, p_external_id, p_plan, p_affiliate, p_total, p_after_pay, p_scheduled, p_batch,
          app.current_user_id())
  on conflict (project_id, external_id) where external_id is not null do nothing
  returning id into oid;

  if oid is null then   -- já existia: idempotente, sem recontabilizar
    select id into existing from orders where project_id = p_project and external_id = p_external_id;
    select to_jsonb(v) into vol from app.volume_status(org) v;
    return jsonb_build_object('id', existing, 'created', false, 'volume', vol);
  end if;

  if p_customer ? 'cpf_hash' and nullif(p_customer->>'cpf_hash','') is not null then
    select id into cid from customers where project_id = p_project and cpf_hash = p_customer->>'cpf_hash' limit 1;
  end if;
  if cid is null then
    insert into customers (organization_id, project_id, name, cpf_encrypted, cpf_hash, phone, email, address)
    values (org, p_project, coalesce(nullif(p_customer->>'name',''), 'Sem nome'), p_cpf_enc,
            nullif(p_customer->>'cpf_hash',''), nullif(p_customer->>'phone',''),
            nullif(p_customer->>'email',''), coalesce(p_customer->'address', '{}'))
    returning id into cid;
  end if;
  update orders set customer_id = cid where id = oid;

  insert into order_status (order_id, organization_id, project_id, payment_status)
  values (oid, org, p_project, case when p_after_pay then 'sem_status' else 'pendente' end);
  insert into order_events (organization_id, project_id, order_id, axis, to_value, actor_id, payload)
  values (org, p_project, oid, 'system', 'created', app.current_user_id(), jsonb_build_object('origin', p_origin));

  perform app.bump_usage(org, p_project, metric);
  perform app.enqueue_webhooks(p_project, 'ORDER_CREATE', app.order_payload(oid) || '{"event":"ORDER_CREATE"}'::jsonb);
  select to_jsonb(v) into vol from app.volume_status(org) v;
  return jsonb_build_object('id', oid, 'created', true, 'volume', vol);
end $$;

revoke all on function app.order_payload(uuid), app.enqueue_webhooks(uuid,text,jsonb), app.set_tracking(uuid,text),
  app.affiliate_link(uuid,uuid), app.resolve_affiliate_link(text) from public;
grant execute on function app.order_payload(uuid), app.enqueue_webhooks(uuid,text,jsonb), app.set_tracking(uuid,text),
  app.affiliate_link(uuid,uuid), app.resolve_affiliate_link(text) to app_user;


-- ===== 0010_connectors_tracking.sql =====
-- Fase 3: credenciais de transportadora seladas, sync de rastreio, ingestão idempotente de vendas, consulta pública.
alter table carrier_accounts add column credentials_sealed text;   -- JSON selado (AES-GCM) fora do banco em claro

-- Conectores de venda (PayT, Braip, B4You, Get Envios): cada um tem URL própria e segredo selado.
create table sale_connectors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  project_id uuid not null references projects(id),
  provider text not null check (provider in ('payt','braip','b4you','getenvios')),
  secret_sealed text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table sale_connectors enable row level security;
alter table sale_connectors force row level security;
create policy sale_connectors_tenant on sale_connectors for all to app_user
  using (app.row_visible(project_id)) with check (app.row_visible(project_id));
grant select, insert, update, delete on sale_connectors to app_user;
create index on webhook_events_raw (project_id, status, received_at);

create or replace function app.ingest_sale_event(p_project uuid, p_provider text, p_event_id text, p_payload jsonb, p_sig_ok boolean)
returns jsonb language plpgsql set search_path = public as $$
declare org uuid; rid uuid;
begin
  if p_provider not in ('payt','braip','b4you','getenvios') then
    raise exception 'provider inválido' using errcode = '22023';
  end if;
  if p_event_id is null or length(p_event_id) = 0 or length(p_event_id) > 200 then
    raise exception 'event_id inválido' using errcode = '22023';
  end if;
  if not app.can_access_project(p_project) then raise exception 'projeto inacessível' using errcode = '42501'; end if;
  select organization_id into org from projects where id = p_project;
  insert into webhook_events_raw (organization_id, project_id, provider, event_id, payload, signature_ok)
  values (org, p_project, p_provider, p_event_id, p_payload, p_sig_ok)
  on conflict (project_id, provider, event_id) do nothing returning id into rid;
  if rid is not null then return jsonb_build_object('id', rid, 'duplicate', false); end if;
  select id into rid from webhook_events_raw where project_id = p_project and provider = p_provider and event_id = p_event_id;
  return jsonb_build_object('id', rid, 'duplicate', true);
end $$;

create or replace function app.finish_sale_event(p_id uuid, p_status text) returns void
language plpgsql set search_path = public as $$
begin
  if p_status not in ('processed','failed','unlinked') then raise exception 'status inválido' using errcode = '22023'; end if;
  update webhook_events_raw set status = p_status, attempts = attempts + 1,
         processed_at = case when p_status = 'processed' then now() else processed_at end
   where id = p_id;
  if not found then raise exception 'evento não encontrado' using errcode = '02000'; end if;
end $$;

create or replace function app.mark_tracking_sync(p_order uuid, p_ok boolean, p_error text) returns void
language plpgsql set search_path = public as $$
begin
  update orders set tracking_synced = p_ok,
         tracking_synced_at = case when p_ok then now() else null end,
         tracking_sync_error = case when p_ok then null else left(coalesce(p_error, 'erro'), 500) end,
         updated_at = now()
   where id = p_order;
  if not found then raise exception 'pedido não encontrado' using errcode = '02000'; end if;
end $$;

-- Consulta pública (página white-label): somente status e histórico de transporte; nunca PII.
do $$ begin
  execute format('create policy orders_definer_read on orders for select to %I using (true)', current_user);
  execute format('create policy order_status_definer_read on order_status for select to %I using (true)', current_user);
  execute format('create policy order_events_definer_read on order_events for select to %I using (true)', current_user);
end $$;

create or replace function app.public_tracking(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o orders%rowtype; s order_status%rowtype;
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9-]{4,60}$' then return null; end if;
  select * into o from orders where tracking_code = p_code order by created_at desc limit 1;
  if not found then return null; end if;
  select * into s from order_status where order_id = o.id;
  return jsonb_build_object(
    'trackingCode', o.tracking_code,
    'status', s.shipping_status,
    'delivered', s.delivered_at is not null,
    'history', coalesce((select jsonb_agg(jsonb_build_object('status', e.to_value, 'at', e.occurred_at) order by e.occurred_at)
                           from order_events e where e.order_id = o.id and e.axis = 'shipping'), '[]'::jsonb));
end $$;
revoke all on function app.public_tracking(text) from public;
grant execute on function app.public_tracking(text) to app_user;

-- Fila de polling de rastreio: o job revisita primeiro o pedido consultado há mais tempo.
alter table orders add column tracking_polled_at timestamptz;
create index orders_tracking_poll_idx on orders (project_id, tracking_polled_at nulls first) where tracking_code is not null;

-- Rota pública do webhook de venda: só devolve o necessário para validar o segredo e ingerir (nunca expõe o selado a clientes).
do $$ begin
  execute format('create policy sale_connectors_definer_read on sale_connectors for select to %I using (true)', current_user);
end $$;
create or replace function app.connector_lookup(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('projectId', project_id, 'provider', provider, 'secretSealed', secret_sealed)
    from sale_connectors where id = p_id and active $$;
revoke all on function app.connector_lookup(uuid) from public;
grant execute on function app.connector_lookup(uuid) to app_user;


-- ===== 0011_backoffice.sql =====
-- Fase 7: back-office do fornecedor, suspensão (somente leitura), descarte seguro e auditoria de plataforma.
alter table subscriptions add column closed_at timestamptz;
create unique index subscriptions_one_live_uq on subscriptions (organization_id) where status <> 'encerrado';

-- Ações da plataforma (não pertencem a um projeto): só o admin da plataforma lê. Imutável para a aplicação.
create table platform_audit_log (
  id bigint generated always as identity primary key,
  organization_id uuid references organizations(id),
  actor_id uuid,
  action text not null,
  meta jsonb not null default '{}',
  at timestamptz not null default now()
);
alter table platform_audit_log enable row level security;
alter table platform_audit_log force row level security;
create policy platform_audit_read on platform_audit_log for select to app_user using (app.is_platform_admin());
grant select on platform_audit_log to app_user;
do $$ begin
  execute format('create policy platform_audit_definer_write on platform_audit_log for all to %I using (true) with check (true)', current_user);
end $$;

create or replace function app.require_platform_admin() returns void
language plpgsql stable as $$
begin
  if not app.is_platform_admin() then raise exception 'apenas admin da plataforma' using errcode = '42501'; end if;
end $$;

create or replace function app.org_suspended(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select s.status in ('suspenso','encerrado') from subscriptions s
                    where s.organization_id = p_org order by (s.status <> 'encerrado') desc, s.created_at desc limit 1), false) $$;

create or replace function app.create_subscription(p_org uuid, p_plan_key text, p_monthly_cents int, p_order_cap int)
returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; sid uuid;
begin
  perform app.require_platform_admin();
  select id into pid from plans where key = p_plan_key;
  if pid is null then raise exception 'plano inexistente' using errcode = '22023'; end if;
  if p_order_cap < 0 or p_monthly_cents < 0 then raise exception 'valores inválidos' using errcode = '22023'; end if;
  insert into subscriptions (organization_id, plan_id, monthly_fee_cents, order_cap) values (p_org, pid, p_monthly_cents, p_order_cap) returning id into sid;
  insert into platform_audit_log (organization_id, actor_id, action, meta)
  values (p_org, app.current_user_id(), 'subscription.create', jsonb_build_object('plan', p_plan_key, 'monthlyCents', p_monthly_cents, 'orderCap', p_order_cap));
  return sid;
end $$;

create or replace function app.set_subscription_status(p_org uuid, p_to text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare s subscriptions%rowtype;
begin
  perform app.require_platform_admin();
  select * into s from subscriptions where organization_id = p_org and status <> 'encerrado' order by created_at desc limit 1;
  if not found then raise exception 'organização sem assinatura vigente' using errcode = '22023'; end if;
  if not (
    (s.status = 'implantacao' and p_to in ('garantia','ativo','suspenso','encerrado')) or
    (s.status = 'garantia'    and p_to in ('ativo','em_atraso','suspenso','encerrado')) or
    (s.status = 'ativo'       and p_to in ('em_atraso','suspenso','encerrado')) or
    (s.status = 'em_atraso'   and p_to in ('ativo','suspenso','encerrado')) or
    (s.status = 'suspenso'    and p_to in ('ativo','encerrado'))
  ) then raise exception 'transição % → % inválida', s.status, p_to using errcode = '22023'; end if;
  if p_to in ('suspenso','encerrado','em_atraso') and (p_reason is null or length(trim(p_reason)) = 0) then
    raise exception 'motivo obrigatório' using errcode = '22023';
  end if;
  update subscriptions set status = p_to,
         suspended_at = case when p_to = 'suspenso' then now() when p_to = 'ativo' then null else suspended_at end,
         closed_at = case when p_to = 'encerrado' then now() else closed_at end,
         go_live_at = case when p_to = 'ativo' and go_live_at is null then (now() at time zone 'America/Sao_Paulo')::date else go_live_at end
   where id = s.id;
  insert into platform_audit_log (organization_id, actor_id, action, meta)
  values (p_org, app.current_user_id(), 'subscription.status', jsonb_build_object('from', s.status, 'to', p_to, 'reason', p_reason));
end $$;

-- Visão da plataforma: uma linha por organização (status, plano, uso do mês-calendário em UTC-3 vs. cap).
create or replace function app.backoffice_overview() returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
declare per date := date_trunc('month', ((now() at time zone 'UTC') - interval '3 hours'))::date;
begin
  perform app.require_platform_admin();
  return query
  select jsonb_build_object(
    'organizationId', o.id, 'name', o.name,
    'status', coalesce(s.status, 'sem_assinatura'), 'plan', p.key,
    'monthlyFeeCents', s.monthly_fee_cents, 'orderCap', coalesce(s.order_cap, 0),
    'usedThisMonth', coalesce((select sum(u.value) from usage_counters u where u.organization_id = o.id and u.period = per), 0)::int,
    'projects', (select count(*) from projects pr where pr.organization_id = o.id)::int,
    'goLiveAt', s.go_live_at, 'suspendedAt', s.suspended_at)
  from organizations o
  left join lateral (select * from subscriptions x where x.organization_id = o.id order by (x.status <> 'encerrado') desc, x.created_at desc limit 1) s on true
  left join plans p on p.id = s.plan_id
  order by o.name;
end $$;

-- Suspensão/encerramento: a organização só lê (e exporta). Admin da plataforma segue operando (reativar, descartar).
create or replace function app.block_if_suspended() returns trigger
language plpgsql set search_path = public as $$
declare org uuid;
begin
  org := case when tg_op = 'DELETE' then old.organization_id else new.organization_id end;
  if not app.is_platform_admin() and app.org_suspended(org) then
    raise exception 'organização suspensa: somente leitura' using errcode = '55006';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_name = 'organization_id'
       and exists (select 1 from information_schema.columns d where d.table_schema = 'public' and d.table_name = c.table_name and d.column_name = 'project_id')
       and c.table_name not in ('webhook_deliveries','webhook_events_raw','audit_log','dash_daily','dash_refresh','platform_audit_log','usage_counters')
  loop
    execute format('create trigger %I before insert or update or delete on %I for each row execute function app.block_if_suspended()', t || '_suspended', t);
  end loop;
end $$;

-- Descarte seguro: só organização encerrada há ≥ 30 dias e com confirmação explícita (o próprio id).
-- Anonimiza dados pessoais; pedidos, estoque e ledger ficam (histórico financeiro/fiscal), sem PII.
create or replace function app.discard_org_pii(p_org uuid, p_confirm text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s subscriptions%rowtype; n_c int; n_o int;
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
  insert into platform_audit_log (organization_id, actor_id, action, meta)
  values (p_org, app.current_user_id(), 'org.discard_pii', jsonb_build_object('customers', n_c, 'rawEvents', n_o));
  return jsonb_build_object('customers', n_c, 'rawEvents', n_o);
end $$;

do $$ declare f text; begin
  foreach f in array array['app.create_subscription(uuid,text,int,int)','app.set_subscription_status(uuid,text,text)','app.backoffice_overview()','app.discard_org_pii(uuid,text)','app.org_suspended(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to app_user', f);
  end loop;
end $$;


-- ===== 0012_indices_desempenho.sql =====
-- Fase 9: índices para listagem paginada e filtros operacionais. Sem mudança de regra de negócio.
-- Listagem de pedidos por projeto em ordem de criação (cursor created_at, id).
create index if not exists orders_project_created_idx on orders (project_id, created_at desc, id desc);
-- Visão "só os meus pedidos" (sem orders.read_all).
create index if not exists orders_creator_created_idx on orders (project_id, created_by, created_at desc, id desc);
-- Filtros por pagamento (inadimplência, cobrança).
create index if not exists order_status_payment_idx on order_status (project_id, payment_status);
-- Extrato de estoque por item, do mais novo ao mais antigo.
create index if not exists stock_movements_item_idx on stock_movements (stock_item_id, id desc);
-- Saldo por afiliado.
create index if not exists commission_ledger_affiliate_idx on commission_ledger (affiliate_id, created_at);


-- ===== 0013_carrier_push_lookup.sql =====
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


-- ===== 0014_rls_por_projeto.sql =====
-- Fase 9b: RLS por conjunto de projetos em vez de função por linha. Sem mudança de regra de acesso.
--
-- Antes: `using (app.row_visible(project_id))`. A função é opaca e depende da linha: o planner não consegue usar
-- índice por projeto (Seq Scan em order_status/orders) e chama can_access_project uma vez por linha.
-- Medido com 300 mil pedidos / 60 projetos, listagem de /v1/orders como app_user:
--   1 projeto: ~507 ms -> ~40 ms · "Todos os projetos": ~5.700 ms -> ~95 ms.
-- Atenção: embrulhar a chamada em `(select app.row_visible(project_id))` PIORA (~11 s): vira subplano correlacionado.
--
-- Agora: a função devolve, uma vez por consulta (InitPlan), os projetos visíveis (acesso aprovado E, se houver
-- projeto selecionado, só ele); a policy vira `project_id = any(...)`, que usa os índices (project_id, ...).
-- Equivale a row_visible para project_id NOT NULL (todas as tabelas abaixo). row_visible continua existindo.
create or replace function app.visible_project_ids() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p.id), '{}'::uuid[])
    from projects p
   where (app.current_project_id() is null or p.id = app.current_project_id())
     and app.can_access_project(p.id)
$$;
grant execute on function app.visible_project_ids() to app_user;

alter policy affiliate_email_links_tenant on affiliate_email_links
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy affiliates_tenant on affiliates
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy api_credentials_tenant on api_credentials
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy audit_log_tenant on audit_log
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy carrier_accounts_tenant on carrier_accounts
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy commission_ledger_tenant on commission_ledger
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy customers_tenant on customers
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy dash_daily_tenant on dash_daily
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy dash_refresh_tenant on dash_refresh
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy external_product_links_tenant on external_product_links
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy import_batches_tenant on import_batches
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy order_events_tenant on order_events
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy order_returns_tenant on order_returns
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy order_status_tenant on order_status
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy orders_tenant on orders
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy outbound_webhooks_tenant on outbound_webhooks
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy product_plans_tenant on product_plans
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy products_tenant on products
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy sale_connectors_tenant on sale_connectors
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy stock_items_tenant on stock_items
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy stock_movements_tenant on stock_movements
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy webhook_deliveries_tenant on webhook_deliveries
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
alter policy webhook_events_raw_tenant on webhook_events_raw
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));


-- ===== 0015_order_requests.sql =====
create table order_requests (
  project_id uuid not null references projects(id),
  user_id uuid not null references app_users(id),
  request_key uuid not null,
  fingerprint text not null,
  result jsonb,
  primary key(project_id,user_id,request_key)
);
alter table order_requests enable row level security;
alter table order_requests force row level security;
create policy order_requests_tenant on order_requests for all to app_user
 using (app.row_visible(project_id) and user_id=app.current_user_id())
 with check (app.row_visible(project_id) and user_id=app.current_user_id());
grant select,insert,update on order_requests to app_user;


-- ===== 0016_permission_profiles.sql =====
create table permission_profiles (
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references projects(id),
 name text not null,
 current_version int not null default 1,
 unique(project_id,name),
 unique(project_id,id)
);
create table permission_profile_versions (
 project_id uuid not null,
 profile_id uuid not null,
 version int not null,
 capabilities text[] not null,
 actor_id uuid not null references app_users(id),
 created_at timestamptz not null default now(),
 primary key(project_id,profile_id,version),
 foreign key(project_id,profile_id) references permission_profiles(project_id,id)
);
alter table permission_profiles enable row level security;
alter table permission_profiles force row level security;
create policy permission_profiles_tenant on permission_profiles to app_user using(app.row_visible(project_id)) with check(app.row_visible(project_id));
alter table permission_profile_versions enable row level security;
alter table permission_profile_versions force row level security;
create policy permission_profile_versions_tenant on permission_profile_versions to app_user using(app.row_visible(project_id)) with check(app.row_visible(project_id));
grant select,insert,update(current_version,name) on permission_profiles to app_user;
grant select,insert on permission_profile_versions to app_user;

-- Cada atribuição fixa uma versão. As permissões já efetivas permanecem em memberships.capabilities.
alter table memberships add column profile_id uuid, add column profile_version int,
 add check ((profile_id is null and profile_version is null) or
            (profile_id is not null and profile_version is not null and project_id is not null)),
 add foreign key(project_id,profile_id,profile_version) references permission_profile_versions(project_id,profile_id,version);

create function app.apply_project_profile(p_member uuid,p_profile uuid,p_version int) returns void
language plpgsql security definer set search_path=public as $$
declare m memberships; caps text[];
begin
 select * into strict m from memberships where id=p_member for update;
 if m.project_id is distinct from app.current_project_id() or m.role not in ('operator','affiliate') then
   raise exception 'fora do escopo' using errcode='42501';
 end if;
 select capabilities into strict caps from permission_profile_versions
 where project_id=m.project_id and profile_id=p_profile and version=p_version;
 perform app.approve_membership(p_member,caps);
 update memberships set profile_id=p_profile,profile_version=p_version where id=p_member;
end $$;
revoke all on function app.apply_project_profile(uuid,uuid,int) from public;
grant execute on function app.apply_project_profile(uuid,uuid,int) to app_user;
-- Aprovações legadas podem reaplicar presets. Remover o vínculo que deixou de explicar as capabilities.
create function app.clear_profile_on_grant() returns trigger language plpgsql as $$
begin
 new.profile_id:=null;
 new.profile_version:=null;
 return new;
end $$;
create trigger membership_grant_reset before update of capabilities on memberships for each row execute function app.clear_profile_on_grant();


-- ===== 0017_project_orders_view.sql =====
-- Projetos existentes optam pelo quadro em Equipe. Novos projetos iniciam no quadro.
alter table projects alter column settings set default '{"overdue_grace_days":15,"orders_view":"board"}'::jsonb;

create function app.set_orders_view(p_project uuid,p_view text) returns void
language plpgsql security definer set search_path=public as $$
declare org uuid; previous text;
begin
 select organization_id,coalesce(settings->>'orders_view','table') into strict org,previous
 from projects where id=p_project for update;
 if p_project is distinct from app.current_project_id() or not app.is_admin_of(org,p_project) then
   raise exception 'sem permissão' using errcode='42501';
 end if;
 if p_view is null or p_view not in ('table','board') then raise exception 'visualização inválida' using errcode='22023'; end if;
 if not app.is_platform_admin() and app.org_suspended(org) then raise exception 'somente leitura' using errcode='55006'; end if;
 if previous=p_view then return; end if;
 update projects set settings=jsonb_set(settings,'{orders_view}',to_jsonb(p_view)) where id=p_project;
 insert into audit_log(organization_id,project_id,actor_id,action,entity,entity_id,meta)
 values(org,p_project,app.current_user_id(),'project.orders_view','project',p_project,jsonb_build_object('before',previous,'after',p_view));
end $$;
revoke all on function app.set_orders_view(uuid,text) from public;
grant execute on function app.set_orders_view(uuid,text) to app_user;


-- ===== 0018_operacao_projeto.sql =====
alter table products add column description text not null default '';
-- Legado sem autor registrado permanece sem atribuição.
alter table stock_movements add column actor_id uuid references app_users(id);
alter table stock_movements alter column actor_id set default app.current_user_id();

create table notices (
 id bigint generated always as identity primary key,
 organization_id uuid not null references organizations(id),
 project_id uuid not null references projects(id),
 author_id uuid not null references app_users(id),
 author_name text not null,
 title text not null,
 category text not null,
 body text not null,
 urgent boolean not null default false,
 published_at timestamptz not null default now(),
 unique(project_id,id)
);
alter table notices enable row level security;
alter table notices force row level security;
create policy notices_read on notices for select to app_user using (app.row_visible(project_id));
create policy notices_publish on notices for insert to app_user with check
 (app.row_visible(project_id) and author_id=app.current_user_id() and app.is_admin_of(organization_id,project_id)
 and exists(select 1 from projects p where p.id=notices.project_id and p.organization_id=notices.organization_id));
grant select,insert on notices to app_user;
grant usage on sequence notices_id_seq to app_user;
create trigger notices_suspended before insert on notices for each row execute function app.block_if_suspended();
create table notice_reads (
 project_id uuid not null,
 notice_id bigint not null,
 user_id uuid not null references app_users(id),
 acknowledged_at timestamptz not null default now(),
 primary key(project_id,notice_id,user_id),
 foreign key(project_id,notice_id) references notices(project_id,id)
);
alter table notice_reads enable row level security;
alter table notice_reads force row level security;
create policy notice_reads_owner on notice_reads to app_user using(app.row_visible(project_id) and user_id=app.current_user_id())
 with check(app.row_visible(project_id) and user_id=app.current_user_id());
grant select,insert on notice_reads to app_user;


-- ===== 0019_project_identity.sql =====
-- Identificação visual interna do projeto, independente da marca da organização.
create function app.set_project_identity(p_project uuid,p_name text,p_color text) returns void
language plpgsql security definer set search_path=public as $$
declare org uuid; previous jsonb;
begin
 select organization_id,settings->'identity' into strict org,previous from projects where id=p_project for update;
 if p_project is distinct from app.current_project_id() or not app.is_admin_of(org,p_project) then
   raise exception 'sem permissão' using errcode='42501';
 end if;
 if app.org_suspended(org) and not app.is_platform_admin() then raise exception 'somente leitura' using errcode='55006'; end if;
 if p_name is null or length(trim(p_name)) not between 1 and 80 or p_color is null or p_color !~ '^#[a-fA-F0-9]{6}$'
 then raise exception 'identidade inválida' using errcode='22023'; end if;
 update projects set settings=jsonb_set(settings,'{identity}',jsonb_build_object('name',trim(p_name),'color',p_color)) where id=p_project;
 insert into audit_log(organization_id,project_id,actor_id,action,entity,entity_id,meta)
 values(org,p_project,app.current_user_id(),'project.identity','project',p_project,
 jsonb_build_object('before',previous,'after',jsonb_build_object('name',trim(p_name),'color',p_color)));
end $$;
revoke all on function app.set_project_identity(uuid,text,text) from public;
grant execute on function app.set_project_identity(uuid,text,text) to app_user;


-- ===== 0020_peso_aferido.sql =====
-- Peso e medidas aferidos pela transportadora (push de peso da J&T). Histórico imutável; reenvio não duplica.
create table shipment_weights (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  project_id uuid not null references projects(id),
  order_id uuid not null references orders(id),
  weight_grams int not null check (weight_grams > 0),
  length_cm int not null default 0 check (length_cm >= 0),
  width_cm int not null default 0 check (width_cm >= 0),
  height_cm int not null default 0 check (height_cm >= 0),
  received_at timestamptz not null default now(),
  unique (project_id, order_id, weight_grams, length_cm, width_cm, height_cm)
);
alter table shipment_weights enable row level security;
alter table shipment_weights force row level security;
create policy shipment_weights_tenant on shipment_weights for all to app_user
  using (project_id = any(((select app.visible_project_ids()))::uuid[]))
  with check (project_id = any(((select app.visible_project_ids()))::uuid[]));
grant select, insert on shipment_weights to app_user;


-- ===== 0021_pre_analise_e_frustracao.sql =====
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

-- Seed mínimo de desenvolvimento. Template pós-pago v1 (conteúdo completo em packages/templates).
insert into activity_templates (key, version, definition)
values ('pos-pago', 1, '{"note":"definição completa vive em packages/templates/src/pos-pago.v1.json"}')
on conflict do nothing;
insert into plans (key, name, entitlements) values
  ('fundador', 'Plano único (cliente fundador)', '{"order_cap":1000,"included_hours":4,"modules":"all"}')
on conflict do nothing;

create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170001','0005_auth_admin');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170002','0006_orders');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170003','0007_commission_returns');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170004','0008_dashboard');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170005','0009_webhooks_links');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170006','0010_connectors_tracking');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170007','0011_backoffice');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170008','0012_indices_desempenho');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170009','0013_carrier_push_lookup');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170010','0014_rls_por_projeto');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170011','0015_order_requests');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170012','0016_permission_profiles');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170013','0017_project_orders_view');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170014','0018_operacao_projeto');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170015','0019_project_identity');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170016','0020_peso_aferido');
insert into supabase_migrations.schema_migrations (version, name) values ('20261202170017','0021_pre_analise_e_frustracao');
insert into app_users (email, name, platform_admin) values ('sistema@pulso-lead.invalid', 'Sistema', true) on conflict (email) do nothing;
commit;
select id as "SYSTEM_USER_ID" from app_users where email = 'sistema@pulso-lead.invalid';
