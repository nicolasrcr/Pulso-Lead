-- 0031: anexos do pedido (referência V2: "Imagem ou Áudio; imagem PNG/JPG até 5 MB").
-- Guardados no próprio Postgres (bytea): mesma RLS por projeto, mesma auditoria e nenhum segredo novo
-- (a Edge Function só tem DATABASE_URL). Limites de tamanho e quantidade ficam no banco, não só na API.

create table order_attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  project_id uuid not null references projects(id),
  order_id uuid not null references orders(id),
  kind text not null check (kind in ('image', 'audio')),
  mime text not null check (mime in ('image/png', 'image/jpeg', 'audio/mpeg', 'audio/ogg', 'audio/webm', 'audio/mp4', 'audio/wav')),
  file_name text not null check (char_length(file_name) between 1 and 200),
  size_bytes int not null check (size_bytes > 0),
  data bytea not null,
  created_by uuid references app_users(id),
  created_at timestamptz not null default now(),
  -- imagem até 5 MB (referência); áudio até 10 MB (limite próprio: a referência deixou em aberto)
  check (octet_length(data) = size_bytes),
  check ((kind = 'image' and size_bytes <= 5 * 1024 * 1024) or (kind = 'audio' and size_bytes <= 10 * 1024 * 1024)),
  check ((kind = 'image') = (mime like 'image/%'))
);
alter table order_attachments enable row level security;
alter table order_attachments force row level security;
create policy order_attachments_tenant on order_attachments for all to app_user
  using (app.row_visible(project_id)) with check (app.row_visible(project_id));
grant select, insert, delete on order_attachments to app_user;
create index order_attachments_order_idx on order_attachments (order_id, created_at);
create index order_attachments_project_idx on order_attachments (project_id);
create index order_attachments_created_by_idx on order_attachments (created_by);
create trigger order_attachments_refs before insert or update on order_attachments for each row
  execute function app.same_project_ref('order_id', 'orders');
create trigger order_attachments_suspended before insert or update or delete on order_attachments for each row execute function app.block_if_suspended();

-- No máximo 5 anexos por pedido (trava a linha do pedido para não estourar com uploads simultâneos).
create function app.attachments_limit() returns trigger language plpgsql set search_path = public as $$
begin
  perform 1 from orders where id = new.order_id for update;
  if (select count(*) from order_attachments where order_id = new.order_id) >= 5 then
    raise exception 'limite de 5 anexos por pedido' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger order_attachments_limit before insert on order_attachments for each row execute function app.attachments_limit();
revoke all on function app.attachments_limit() from public;
