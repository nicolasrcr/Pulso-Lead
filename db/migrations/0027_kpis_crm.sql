-- KPIs de CRM: origem do pedido, ciclo/pipeline nos agregados, leads e pesquisa de satisfação.

-- 1) Origem do pedido (canal). Pedidos antigos de conector ficam como 'manual': a origem não foi gravada antes.
alter table orders add column source text not null default 'manual'
  check (source in ('manual','import','payt','braip','b4you','getenvios'));
alter table orders disable trigger user;   -- o backfill não deve bater na trava de organização suspensa nem mexer em updated_at
update orders o set source = 'import'
 where exists (select 1 from order_events e where e.order_id = o.id and e.axis = 'system'
                  and e.to_value = 'created' and e.payload->>'origin' = 'imported');
alter table orders enable trigger user;

-- 2) Agregados do painel: origem como dimensão, ciclo (criação até entrega) e pipeline (pedidos em aberto).
alter table dash_daily
  add column source text not null default 'manual',
  add column cycle_days_sum bigint not null default 0,
  add column cycle_orders int not null default 0,
  add column open_cents bigint not null default 0,
  add column open_orders int not null default 0;
drop index dash_daily_uq;
create unique index dash_daily_uq on dash_daily
  (project_id, day, coalesce(affiliate_id, '00000000-0000-0000-0000-000000000000'), coalesce(uf, '--'),
   coalesce(plan_id, '00000000-0000-0000-0000-000000000000'), source);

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
  insert into dash_daily (organization_id, project_id, day, affiliate_id, uf, plan_id, source, orders, gross_cents,
                          paid, paid_cents, delivered, lost, returned, overdue,
                          cycle_days_sum, cycle_orders, open_cents, open_orders, refreshed_at)
  select org, p_project, ((o.created_at at time zone 'UTC') - interval '3 hours')::date as day,
         o.affiliate_id, nullif(upper(left(c.address->>'uf', 2)), '')::char(2), o.plan_id, o.source,
         count(*)::int, coalesce(sum(o.total_cents), 0)::bigint,
         count(*) filter (where s.payment_status = 'pago')::int,
         coalesce(sum(o.total_cents) filter (where s.payment_status = 'pago'), 0)::bigint,
         count(*) filter (where s.shipping_status in ('entregue','entregue_caixa'))::int,
         count(*) filter (where s.shipping_status in ('perdido','roubado'))::int,
         count(*) filter (where s.platform_status = 'devolucao_concluida')::int,
         count(*) filter (where s.platform_status = 'inadimplente')::int,
         coalesce(sum(greatest(0, floor(extract(epoch from (s.delivered_at - o.created_at)) / 86400))) filter (where s.delivered_at is not null), 0)::bigint,
         (count(*) filter (where s.delivered_at is not null))::int,
         coalesce(sum(o.total_cents) filter (where open_), 0)::bigint,
         (count(*) filter (where open_))::int,
         now()
    from orders o join order_status s on s.order_id = o.id left join customers c on c.id = o.customer_id
   cross join lateral (select s.payment_status <> 'pago'
                              and s.delivered_at is null
                              and s.platform_status not in ('cancelado','cancelado_sem_custo','cancelado_com_custo','devolucao_concluida')
                              and s.shipping_status not in ('perdido','roubado','cancelado','etiqueta_cancelada') as open_) f
   where o.project_id = p_project
     and ((o.created_at at time zone 'UTC') - interval '3 hours')::date between d1 and d2
   group by 3, 4, 5, 6, 7;
  get diagnostics n = row_count;

  insert into dash_refresh (project_id, organization_id, refreshed_at) values (p_project, org, now())
  on conflict (project_id) do update set refreshed_at = excluded.refreshed_at;
  return n;
end $$;

-- 3) Garante que referências de uma linha apontam para o mesmo projeto (rodam com os direitos de quem grava, sob RLS).
create or replace function app.same_project_ref() returns trigger
language plpgsql set search_path = public as $$
declare i int := 0; ok boolean; v text;
begin
  while i < tg_nargs loop
    v := to_jsonb(new) ->> tg_argv[i];
    if v is not null then
      execute format('select exists (select 1 from public.%I where id = $1::uuid and project_id = $2)', tg_argv[i + 1]) into ok using v, new.project_id;
      if not ok then raise exception 'referência % fora do projeto', tg_argv[i] using errcode = '23503'; end if;
    end if;
    i := i + 2;
  end loop;
  return new;
end $$;
revoke all on function app.same_project_ref() from public;

-- 4) Leads: entrada do funil antes do pedido.
create table leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  project_id uuid not null references projects(id),
  name text not null check (char_length(name) between 1 and 120),
  phone text,
  email text,
  source text not null default 'manual' check (char_length(source) between 1 and 40),
  status text not null default 'novo' check (status in ('novo','contatado','qualificado','convertido','perdido')),
  affiliate_id uuid references affiliates(id),
  order_id uuid references orders(id),
  first_contact_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table leads enable row level security;
alter table leads force row level security;
create policy leads_tenant on leads for all to app_user
  using (app.row_visible(project_id)) with check (app.row_visible(project_id));
grant select, insert, update, delete on leads to app_user;
create index leads_project_created_idx on leads (project_id, created_at desc);
create index leads_affiliate_id_idx on leads (affiliate_id);
create index leads_order_id_idx on leads (order_id);
create trigger leads_touch before update on leads for each row execute function app.touch_updated_at();
create trigger leads_refs before insert or update on leads for each row
  execute function app.same_project_ref('affiliate_id', 'affiliates', 'order_id', 'orders');
create trigger leads_suspended before insert or update or delete on leads for each row execute function app.block_if_suspended();

-- 5) Pesquisa de satisfação: uma nota (0 a 10) por pedido.
create table satisfaction_responses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  project_id uuid not null references projects(id),
  order_id uuid not null references orders(id),
  score smallint not null check (score between 0 and 10),
  comment text check (char_length(comment) <= 500),
  recorded_by uuid references app_users(id),
  created_at timestamptz not null default now(),
  unique (order_id)
);
alter table satisfaction_responses enable row level security;
alter table satisfaction_responses force row level security;
create policy satisfaction_tenant on satisfaction_responses for all to app_user
  using (app.row_visible(project_id)) with check (app.row_visible(project_id));
grant select, insert, update on satisfaction_responses to app_user;
create index satisfaction_project_created_idx on satisfaction_responses (project_id, created_at desc);
create index satisfaction_recorded_by_idx on satisfaction_responses (recorded_by);
create trigger satisfaction_refs before insert or update on satisfaction_responses for each row
  execute function app.same_project_ref('order_id', 'orders');
create trigger satisfaction_responses_suspended before insert or update or delete on satisfaction_responses for each row execute function app.block_if_suspended();
