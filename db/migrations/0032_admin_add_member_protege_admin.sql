-- 0032: app.admin_add_member não deixa um project_admin substituir o vínculo de outro administrador
-- (revisão do PR #34). A 0029 já está aplicada em produção; a correção vem como nova versão da função.

create or replace function app.admin_add_member(
  p_project uuid, p_email citext, p_name text, p_hash text, p_role text, p_capabilities text[]
) returns table (membership_id uuid, user_id uuid, created_user boolean)
language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_user uuid; v_new boolean := false; v_scope uuid; v_id uuid;
begin
  select organization_id into v_org from projects where id = p_project;
  if v_org is null then raise exception 'projeto inexistente' using errcode = '02000'; end if;
  if p_role not in ('org_admin', 'project_admin', 'operator', 'affiliate') then raise exception 'papel inválido' using errcode = '22023'; end if;
  if not app.is_admin_of(v_org, p_project) then raise exception 'sem permissão' using errcode = '42501'; end if;
  -- papéis de administração só por quem administra a organização
  if p_role in ('org_admin', 'project_admin') and not app.is_org_admin(v_org) then
    raise exception 'apenas org_admin concede este papel' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'nome obrigatório' using errcode = '22023'; end if;

  select id into v_user from app_users where email = p_email;
  if v_user is null then
    if coalesce(p_hash, '') = '' then raise exception 'senha obrigatória para usuário novo' using errcode = '22023'; end if;
    insert into app_users (email, name, password_hash) values (p_email, trim(p_name), p_hash) returning id into v_user;
    v_new := true;
  end if;
  if v_user = app.current_user_id() and not app.is_platform_admin() then
    raise exception 'ninguém altera o próprio acesso' using errcode = '42501';
  end if;

  -- org_admin vale para a organização inteira (project_id nulo); os demais papéis são do projeto
  v_scope := case when p_role = 'org_admin' then null else p_project end;
  select id into v_id from memberships
   where memberships.user_id = v_user and organization_id = v_org and project_id is not distinct from v_scope for update;
  -- Substituir um vínculo de administração exige quem administra a organização (como em approve_membership):
  -- sem isso, um project_admin rebaixaria outro project_admin reenviando o e-mail dele com papel de operador.
  -- Vale também para um org_admin (vínculo da organização inteira), que ganharia um vínculo menor no projeto.
  if not app.is_org_admin(v_org) and exists (select 1 from memberships m where m.user_id = v_user and m.organization_id = v_org
       and (m.id = v_id and m.role = 'project_admin' or m.role = 'org_admin')) then
    raise exception 'apenas org_admin altera um administrador' using errcode = '42501';
  end if;
  if v_id is null then
    insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at)
    values (v_user, v_org, v_scope, p_role, coalesce(p_capabilities, '{}'), now()) returning id into v_id;
  else
    update memberships set role = p_role, capabilities = coalesce(p_capabilities, '{}'), approved_at = coalesce(approved_at, now())
     where id = v_id;
  end if;
  return query select v_id, v_user, v_new;
end $$;

