-- 0029: o admin monta a equipe direto, sem o fluxo "cadastra e pede acesso".
-- Cria o usuário (ou reaproveita, se o e-mail já existe) e o vínculo já aprovado, com qualquer papel que o
-- admin possa conceder. Atômico e security definer: o app_user continua sem ler app_users de outros nem
-- inserir em memberships direto. A senha chega já como hash (scrypt, feito na API).

create function app.admin_add_member(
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
  if v_id is null then
    insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at)
    values (v_user, v_org, v_scope, p_role, coalesce(p_capabilities, '{}'), now()) returning id into v_id;
  else
    update memberships set role = p_role, capabilities = coalesce(p_capabilities, '{}'), approved_at = coalesce(approved_at, now())
     where id = v_id;
  end if;
  return query select v_id, v_user, v_new;
end $$;

revoke all on function app.admin_add_member(uuid, citext, text, text, text, text[]) from public;
grant execute on function app.admin_add_member(uuid, citext, text, text, text, text[]) to app_user;
