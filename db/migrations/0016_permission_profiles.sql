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
