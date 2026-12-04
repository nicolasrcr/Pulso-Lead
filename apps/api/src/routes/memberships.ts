import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type pg from "pg";
import { CAPABILITIES, PRESETS, canGrant, type Role } from "@pulso/domain";
import { tx, UUID_RE } from "../db.ts";
import { hashPassword, validatePassword } from "../auth/password.ts";
import { granteeForProject, type MembershipRow } from "../auth/grantee.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES: readonly Role[] = ["org_admin", "project_admin", "operator", "affiliate"];

/** Capabilities pedidas por preset e/ou lista; null quando algum nome não existe. */
function resolveCaps(preset: unknown, capabilities: unknown): string[] | null {
  const caps = new Set<string>();
  if (preset !== undefined && preset !== "") {
    const p = typeof preset === "string" ? PRESETS[preset] : undefined;
    if (!p) return null;
    p.forEach((c) => caps.add(c));
  }
  if (capabilities !== undefined) {
    if (!Array.isArray(capabilities) || capabilities.some((c) => !(CAPABILITIES as readonly string[]).includes(c))) return null;
    capabilities.forEach((c) => caps.add(c as string));
  }
  return [...caps];
}

export function registerMembershipRoutes(app: FastifyInstance, pool: pg.Pool, authenticate: preHandlerAsyncHookHandler) {
  // O admin monta a equipe: cria o usuário (ou reaproveita pelo e-mail) com o vínculo já aprovado no projeto atual.
  // org_admin concede qualquer papel; project_admin só operador/afiliado com permissões que ele mesmo tem (canGrant + banco).
  app.post<{ Body: { email?: string; name?: string; password?: string; role?: string; preset?: string; capabilities?: string[]; profileId?: string; profileVersion?: number } }>(
    "/v1/team", { preHandler: authenticate }, async (req, reply) => {
      const projectId = req.projectId;
      if (!projectId) return reply.code(400).send({ error: "project_required" });
      const b = req.body ?? {};
      if (typeof b.email !== "string" || !EMAIL_RE.test(b.email.trim()) || b.email.length > 200) return reply.code(400).send({ error: "invalid_email" });
      if (typeof b.name !== "string" || !b.name.trim() || b.name.length > 120) return reply.code(400).send({ error: "invalid_name" });
      if (b.password !== undefined && b.password !== "" && !validatePassword(b.password)) return reply.code(400).send({ error: "weak_password" });
      if (!ROLES.includes(b.role as Role)) return reply.code(400).send({ error: "invalid_role" });
      const role = b.role as Role;
      const admin = role === "org_admin" || role === "project_admin";
      const caps = admin ? [] : resolveCaps(b.preset, b.capabilities);
      if (caps === null) return reply.code(400).send({ error: "unknown_capability" });
      const profile = b.profileId !== undefined;
      if (profile && (admin || typeof b.profileId !== "string" || !UUID_RE.test(b.profileId) || !Number.isInteger(b.profileVersion))) return reply.code(400).send({ error: "invalid_profile" });
      const hash = b.password ? await hashPassword(b.password) : null;

      const out = await tx(pool, { userId: req.userId!, projectId }, async (c) => {
        const org = (await c.query("select organization_id from projects where id = $1", [projectId])).rows[0] as { organization_id: string } | undefined;
        if (!org) return { status: 404, body: { error: "not_found" } };
        const me = (await c.query("select platform_admin from app_users where id = $1", [req.userId])).rows[0] as { platform_admin: boolean };
        const ms = (await c.query("select organization_id, project_id, role, capabilities, approved_at from memberships where user_id = $1", [req.userId])).rows as MembershipRow[];
        const grantor = granteeForProject(ms, me.platform_admin, { id: projectId, organization_id: org.organization_id });
        if (!canGrant(grantor, { role, capabilities: caps })) return { status: 403, body: { error: "forbidden" } };
        const r = (await c.query("select membership_id, user_id, created_user from app.admin_add_member($1, $2, $3, $4, $5, $6)",
          [projectId, b.email!.trim().toLowerCase(), b.name!.trim(), hash, role, caps])).rows[0] as { membership_id: string; user_id: string; created_user: boolean };
        if (profile) await c.query("select app.apply_project_profile($1, $2, $3)", [r.membership_id, b.profileId, b.profileVersion]);
        return { status: 201, body: { membershipId: r.membership_id, userId: r.user_id, createdUser: r.created_user } };
      });
      // Usuário novo sem senha não existe: o banco recusa (22023) e o erro chega como invalid_request.
      return reply.code(out.status).send(out.body);
    },
  );

  app.post<{ Body: { organizationId?: string; projectId?: string; role?: string } }>("/v1/memberships", { preHandler: authenticate }, async (req, reply) => {
    const { organizationId, projectId, role } = req.body ?? {};
    if (typeof organizationId !== "string" || !UUID_RE.test(organizationId) || typeof projectId !== "string" || !UUID_RE.test(projectId))
      return reply.code(400).send({ error: "invalid_ids" });
    if (role !== "operator" && role !== "affiliate") return reply.code(400).send({ error: "invalid_role" });
    const id = await tx(pool, { userId: req.userId! }, async (c) =>
      ((await c.query("select app.request_membership($1, $2, $3) as id", [organizationId, projectId, role])).rows[0] as { id: string }).id);
    return reply.code(201).send({ id });
  });

  app.post<{ Params: { id: string }; Body: { preset?: string; capabilities?: string[] } }>("/v1/memberships/:id/approve", { preHandler: authenticate }, async (req, reply) => {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return reply.code(400).send({ error: "invalid_id" });
    const { preset, capabilities } = req.body ?? {};
    const caps = new Set<string>();
    if (preset !== undefined) {
      const p = PRESETS[preset];
      if (!p) return reply.code(400).send({ error: "unknown_preset" });
      p.forEach((c) => caps.add(c));
    }
    if (capabilities !== undefined) {
      if (!Array.isArray(capabilities) || capabilities.some((c) => !(CAPABILITIES as readonly string[]).includes(c)))
        return reply.code(400).send({ error: "unknown_capability" });
      capabilities.forEach((c) => caps.add(c));
    }
    // A resposta só sai depois do COMMIT: responder dentro do callback deixa o cliente ler antes de a escrita existir.
    const done = await tx(pool, { userId: req.userId! }, async (c) => {
      const target = (await c.query("select organization_id, project_id, role from memberships where id = $1", [id])).rows[0] as
        { organization_id: string; project_id: string | null; role: Role } | undefined;
      if (!target) return reply.code(404).send({ error: "not_found" });
      const me = (await c.query("select platform_admin from app_users where id = $1", [req.userId])).rows[0] as { platform_admin: boolean };
      const ms = (await c.query("select organization_id, project_id, role, capabilities, approved_at from memberships where user_id = $1", [req.userId])).rows as MembershipRow[];
      const grantor = granteeForProject(ms, me.platform_admin, { id: target.project_id ?? "", organization_id: target.organization_id });
      // Anti-escalada no servidor (o banco repete a checagem de papel).
      if (!canGrant(grantor, { role: target.role, capabilities: [...caps] })) return reply.code(403).send({ error: "forbidden" });
      await c.query("select app.approve_membership($1, $2)", [id, [...caps]]);
      return "approved" as const;
    });
    return done === "approved" ? reply.code(204).send() : done;
  });

  app.post<{ Params: { id: string } }>("/v1/memberships/:id/reject", { preHandler: authenticate }, async (req, reply) => {
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_id" });
    await tx(pool, { userId: req.userId! }, async (c) => { await c.query("select app.reject_membership($1)", [req.params.id]); });
    return reply.code(204).send();
  });
}
