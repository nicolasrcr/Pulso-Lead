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
