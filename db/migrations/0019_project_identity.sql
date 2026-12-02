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
