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
