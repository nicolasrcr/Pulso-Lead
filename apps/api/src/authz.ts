import { can, type Capability, type Grantee } from "@pulso/domain";
import type { Queryable } from "./tenant.ts";
import { granteeForProject, type MembershipRow } from "./auth/grantee.ts";

export class HttpError extends Error {
  constructor(public status: number, public error: string) { super(error); }
}

// Uma ida ao banco devolve tudo que decide o acesso: projetos pedidos, platform_admin e memberships do usuário.
// (Antes eram 3 consultas por chamada, e o dashboard repetia isso por projeto.) A RLS continua valendo em cada subconsulta.
const GRANTEE_SQL = `select
  coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'organization_id', p.organization_id)) from projects p where p.id = any($1::uuid[])), '[]'::jsonb) as projects,
  (select u.platform_admin from app_users u where u.id = $2) as platform_admin,
  coalesce((select jsonb_agg(jsonb_build_object('role', m.role, 'capabilities', m.capabilities, 'project_id', m.project_id,
                                                'organization_id', m.organization_id, 'approved_at', m.approved_at))
              from memberships m where m.user_id = $2), '[]'::jsonb) as memberships`;

interface GranteeData { projects: { id: string; organization_id: string }[]; platform_admin: boolean | null; memberships: MembershipRow[] }
const loadGrantees = async (c: Queryable, userId: string, projectIds: string[]) =>
  (await c.query(GRANTEE_SQL, [projectIds, userId])).rows[0] as GranteeData;

/** Papel/capabilities do usuário NO projeto (nunca confie na UI). Projeto inacessível = 403. */
export async function granteeIn(c: Queryable, userId: string, projectId: string): Promise<Grantee> {
  const d = await loadGrantees(c, userId, [projectId]);
  const proj = d.projects[0];
  if (!proj) throw new HttpError(403, "forbidden");
  return granteeForProject(d.memberships, d.platform_admin === true, proj);
}

/** Mesma regra de `granteeIn` para vários projetos de uma vez (uma consulta). Projeto inacessível não entra no mapa. */
export async function granteesIn(c: Queryable, userId: string, projectIds: string[]): Promise<Map<string, Grantee>> {
  if (projectIds.length === 0) return new Map();
  const d = await loadGrantees(c, userId, projectIds);
  return new Map(d.projects.map((p) => [p.id, granteeForProject(d.memberships, d.platform_admin === true, p)]));
}

export function need(g: Grantee, ...anyOf: Capability[]): void {
  if (!anyOf.some((cap) => can(g, cap))) throw new HttpError(403, "forbidden");
}
