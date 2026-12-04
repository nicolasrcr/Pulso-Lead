import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type pg from "pg";
import { isValidScore } from "@pulso/domain";
import { tx, UUID_RE } from "../db.ts";
import { granteeIn, need, HttpError } from "../authz.ts";

interface Row { order_id: string; score: number; comment: string | null; created_at: Date }
const view = (r: Row) => ({ orderId: r.order_id, score: r.score, comment: r.comment, createdAt: r.created_at });

export function registerSatisfactionRoutes(app: FastifyInstance, pool: pg.Pool, authenticate: preHandlerAsyncHookHandler) {
  const auth = { preHandler: authenticate };
  const project = (req: { projectId?: string }) => {
    if (!req.projectId) throw new HttpError(400, "project_required");
    return req.projectId;
  };

  // Registra (ou atualiza) a nota do cliente para um pedido já entregue.
  app.post<{ Params: { id: string }; Body: { score?: unknown; comment?: unknown } }>("/v1/orders/:id/satisfaction", auth, async (req) => {
    const pid = project(req), b = req.body ?? {};
    if (!UUID_RE.test(req.params.id)) throw new HttpError(404, "not_found");
    if (!isValidScore(b.score)) throw new HttpError(400, "invalid_score");
    if (b.comment !== undefined && b.comment !== null && (typeof b.comment !== "string" || b.comment.length > 500)) throw new HttpError(400, "invalid_comment");
    const comment = typeof b.comment === "string" && b.comment.trim() ? b.comment.trim() : null;
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      need(await granteeIn(c, req.userId!, pid), "orders.edit", "orders.read_all");
      const o = (await c.query(
        "select s.delivered_at, o.organization_id from orders o join order_status s on s.order_id = o.id where o.id = $1 and o.project_id = $2", [req.params.id, pid])).rows[0] as { delivered_at: Date | null; organization_id: string } | undefined;
      if (!o) throw new HttpError(404, "not_found");
      if (!o.delivered_at) throw new HttpError(409, "not_delivered");
      const r = (await c.query(
        `insert into satisfaction_responses (organization_id, project_id, order_id, score, comment, recorded_by)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (order_id) do update set score = excluded.score, comment = excluded.comment, recorded_by = excluded.recorded_by
         returning order_id, score, comment, created_at`, [o.organization_id, pid, req.params.id, b.score, comment, req.userId])).rows[0] as Row;
      return view(r);
    });
  });

  app.get<{ Params: { id: string } }>("/v1/orders/:id/satisfaction", auth, async (req) => {
    const pid = project(req);
    if (!UUID_RE.test(req.params.id)) throw new HttpError(404, "not_found");
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      need(await granteeIn(c, req.userId!, pid), "orders.edit", "orders.read_all", "dashboard.full");
      const r = (await c.query("select order_id, score, comment, created_at from satisfaction_responses where order_id = $1 and project_id = $2", [req.params.id, pid])).rows[0] as Row | undefined;
      if (!r) throw new HttpError(404, "not_found");
      return view(r);
    });
  });
}
