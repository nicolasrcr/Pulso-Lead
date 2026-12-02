import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type pg from "pg";
import { CAPABILITIES, PRESETS, canGrant, type Role } from "@pulso/domain";
import { granteeIn, HttpError, need } from "../authz.ts";
import { tx, UUID_RE } from "../db.ts";
import { audit } from "../audit.ts";

type ProfileInput = { name: string; capabilities: string[]; expectedVersion?: number };
export function registerProfiles(app: FastifyInstance, pool: pg.Pool, authenticate: preHandlerAsyncHookHandler) {
  const route = { preHandler: authenticate };
  const context = (req: { userId?: string; projectId?: string }) => {
    if (!req.projectId) throw new HttpError(400, "project_required");
    return { userId: req.userId!, projectId: req.projectId };
  };
  app.get("/v1/permission-profiles", route, async (req) => {
    const ctx = context(req);
    return tx(pool, ctx, async (c) => {
      need(await granteeIn(c, ctx.userId, ctx.projectId), "users.manage");
      const rows = await c.query(
        `select p.id,p.name,v.version,v.capabilities from permission_profiles p
        join permission_profile_versions v on (v.project_id,v.profile_id,v.version)=(p.project_id,p.id,p.current_version)
        where p.project_id=$1 order by p.name`,
        [ctx.projectId],
      );
      return { presets: PRESETS, profiles: rows.rows };
    });
  });
  const save = async (req: import("fastify").FastifyRequest<{ Body: ProfileInput; Params: { id?: string } }>) => {
    const ctx = context(req),
      { name, capabilities, expectedVersion } = req.body ?? {};
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 80 ||
      !Array.isArray(capabilities) ||
      capabilities.some((k) => !(CAPABILITIES as readonly string[]).includes(k))
    )
      throw new HttpError(400, "invalid_profile");
    const caps = [...new Set(capabilities)].sort();
    return tx(pool, ctx, async (c) => {
      const g = await granteeIn(c, ctx.userId, ctx.projectId);
      need(g, "users.manage");
      if (
        (
          await c.query(
            "select 1 from projects where id=$1 and app.org_suspended(organization_id) and not app.is_platform_admin()",
            [ctx.projectId],
          )
        ).rows.length
      )
        throw new HttpError(423, "organization_suspended");
      if (!canGrant(g, { role: "operator", capabilities: caps })) throw new HttpError(403, "forbidden");
      let id = req.params.id,
        version = 1;
      if (id) {
        if (!UUID_RE.test(id) || !Number.isInteger(expectedVersion)) throw new HttpError(400, "invalid_version");
        const r = await c.query(
          "update permission_profiles set current_version=current_version+1,name=$4 where project_id=$1 and id=$2 and current_version=$3 returning current_version",
          [ctx.projectId, id, expectedVersion, name.trim()],
        );
        if (!r.rows.length) throw new HttpError(409, "stale_state");
        version = (r.rows[0] as { current_version: number }).current_version;
      } else {
        id = (
          (
            await c.query("insert into permission_profiles(project_id,name) values($1,$2) returning id", [
              ctx.projectId,
              name.trim(),
            ])
          ).rows[0] as { id: string }
        ).id;
      }
      await c.query(
        "insert into permission_profile_versions(project_id,profile_id,version,capabilities,actor_id) values($1,$2,$3,$4,$5)",
        [ctx.projectId, id, version, caps, ctx.userId],
      );
      await audit(c, ctx.userId, ctx.projectId, "profile.version", "profile", id, {
        previous: version - 1,
        version,
        capabilities: caps,
      });
      return { id, version };
    });
  };
  app.post<{ Body: ProfileInput; Params: { id?: string } }>("/v1/permission-profiles", route, save);
  app.patch<{ Body: ProfileInput; Params: { id?: string } }>("/v1/permission-profiles/:id", route, save);
  app.post<{ Params: { id: string }; Body: { profileId: string; version: number } }>(
    "/v1/memberships/:id/profile",
    route,
    async (req) => {
      const ctx = context(req),
        { profileId, version } = req.body ?? {};
      if (!UUID_RE.test(req.params.id) || !UUID_RE.test(profileId) || !Number.isInteger(version))
        throw new HttpError(400, "invalid_profile");
      return tx(pool, ctx, async (c) => {
        const g = await granteeIn(c, ctx.userId, ctx.projectId);
        need(g, "users.manage");
        const row = (
          await c.query(
            `select m.role,m.capabilities as previous,v.capabilities from memberships m
        join permission_profile_versions v on v.project_id=m.project_id where m.id=$1 and m.project_id=$2 and v.profile_id=$3 and v.version=$4`,
            [req.params.id, ctx.projectId, profileId, version],
          )
        ).rows[0] as { role: Role; previous: string[]; capabilities: string[] } | undefined;
        if (!row) throw new HttpError(404, "not_found");
        if (!canGrant(g, row)) throw new HttpError(403, "forbidden");
        await c.query("select app.apply_project_profile($1,$2,$3)", [req.params.id, profileId, version]);
        await audit(c, ctx.userId, ctx.projectId, "membership.profile", "membership", req.params.id, {
          profileId,
          version,
          previous: row.previous,
          capabilities: row.capabilities,
        });
        return { ok: true };
      });
    },
  );
}
