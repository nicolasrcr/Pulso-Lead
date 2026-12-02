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
