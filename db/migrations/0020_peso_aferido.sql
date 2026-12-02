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
