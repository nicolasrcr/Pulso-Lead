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
