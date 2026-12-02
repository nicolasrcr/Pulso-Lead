import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type pg from "pg";
import { tx } from "../db.ts";
import { HttpError } from "../authz.ts";

export function registerNotices(app: FastifyInstance, pool: pg.Pool, authenticate: preHandlerAsyncHookHandler) {
  const auth = { preHandler: authenticate };
  const context = (req: { projectId?: string; userId?: string }) => {
    if (!req.projectId) throw new HttpError(400, "project_required");
    return { projectId: req.projectId, userId: req.userId! };
  };
  const unread =
    "not exists(select 1 from notice_reads r where r.project_id=n.project_id and r.notice_id=n.id and r.user_id=$2)";
  app.get("/v1/notices/urgent", auth, async (req) => {
    const ctx = context(req);
    return tx(
      pool,
      ctx,
      async (c) =>
        (
          await c.query(`select count(*)::int as count from notices n where project_id=$1 and urgent and ${unread}`, [
            ctx.projectId,
            ctx.userId,
          ])
        ).rows[0],
    );
  });
  app.get<{ Querystring: { q?: string; before?: string } }>("/v1/notices", auth, async (req) => {
    const ctx = context(req),
      { q = "", before } = req.query;
    if (typeof q !== "string" || q.length > 100 || (before !== undefined && !/^\d{1,18}$/.test(before)))
      throw new HttpError(400, "invalid_filter");
    return tx(pool, ctx, async (c) => {
      const rows = (
        await c.query(
          `select n.id::text,title,body,category,urgent,author_name as author,published_at as "publishedAt",
        not (${unread}) as acknowledged from notices n where project_id=$1 and ($3::bigint is null or n.id<$3)
        and strpos(lower(concat_ws(' ',title,body,category,author_name)),lower($4))>0 order by n.id desc limit 51`,
          [ctx.projectId, ctx.userId, before ?? null, q],
        )
      ).rows as { id: string }[];
      return { notices: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.id : null };
    });
  });
  app.post<{ Body: { title: string; body: string; category: string; urgent: boolean } }>(
    "/v1/notices",
    auth,
    async (req, reply) => {
      const ctx = context(req),
        b = req.body;
      const textFits = (value: unknown, max: number) => typeof value === "string" && !!value.trim() && value.length <= max;
      if (
        !b ||
        !textFits(b.title, 120) ||
        !textFits(b.body, 4000) ||
        !textFits(b.category, 60) ||
        typeof b.urgent !== "boolean"
      )
        throw new HttpError(400, "invalid_notice");
      const result = await tx(
        pool,
        ctx,
        async (c) =>
          (
            await c.query(
              `insert into notices(organization_id,project_id,author_id,author_name,title,body,category,urgent)
      select p.organization_id,p.id,u.id,u.name,$3,$4,$5,$6 from projects p cross join app_users u where p.id=$1 and u.id=$2 returning id::text`,
              [ctx.projectId, ctx.userId, b.title.trim(), b.body.trim(), b.category.trim(), b.urgent],
            )
          ).rows[0],
      );
      return reply.code(201).send(result);
    },
  );
  app.post<{ Params: { id: string } }>("/v1/notices/:id/acknowledge", auth, async (req, reply) => {
    const ctx = context(req);
    if (!/^\d{1,18}$/.test(req.params.id)) throw new HttpError(400, "invalid_notice");
    await tx(pool, ctx, async (c) => {
      if (
        !(await c.query("select 1 from notices where project_id=$1 and id=$2", [ctx.projectId, req.params.id])).rows.length
      )
        throw new HttpError(404, "not_found");
      await c.query("insert into notice_reads(project_id,notice_id,user_id) values($1,$2,$3) on conflict do nothing", [
        ctx.projectId,
        req.params.id,
        ctx.userId,
      ]);
    });
    return reply.code(204).send();
  });
}
