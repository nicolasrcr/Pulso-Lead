-- 0026: cada chave estrangeira listada tem um índice que começa pela coluna.
begin;
do $$
declare faltam text;
begin
  select string_agg(v.t || '.' || v.c, ', ') into faltam from (values
    ('affiliate_email_links','affiliate_id'),
    ('affiliates','project_id'),
    ('affiliates','user_id'),
    ('api_credentials','project_id'),
    ('audit_log','project_id'),
    ('carrier_accounts','project_id'),
    ('commission_ledger','project_id'),
    ('external_product_links','plan_id'),
    ('import_batches','project_id'),
    ('memberships','organization_id'),
    ('memberships','project_id'),
    ('notice_reads','user_id'),
    ('order_events','project_id'),
    ('order_returns','project_id'),
    ('orders','affiliate_id'),
    ('orders','carrier_account_id'),
    ('orders','customer_id'),
    ('orders','import_batch_id'),
    ('orders','plan_id'),
    ('outbound_webhooks','project_id'),
    ('product_plans','product_id'),
    ('product_plans','project_id'),
    ('products','project_id'),
    ('sale_connectors','project_id'),
    ('sessions','user_id'),
    ('shipment_weights','order_id'),
    ('stock_movements','project_id'),
    ('subscriptions','plan_id'),
    ('usage_counters','project_id'),
    ('webhook_deliveries','project_id'),
    ('webhook_deliveries','webhook_id')
  ) as v(t, c) where not exists (
    select 1 from pg_index i join pg_class tc on tc.oid = i.indrelid join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
     where tc.relnamespace = 'public'::regnamespace and tc.relname = v.t and a.attname = v.c);
  if faltam is not null then raise exception 'sem índice líder: %', faltam; end if;
end $$;
rollback;
