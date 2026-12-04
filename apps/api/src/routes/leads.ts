import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type pg from "pg";
import { LEAD_STATUSES, maskPhone, normalizePhone } from "@pulso/domain";
import { tx, UUID_RE } from "../db.ts";
import { granteeIn, need, HttpError } from "../authz.ts";

const SOURCE_RE = /^[a-z0-9_-]{1,40}$/;
const WRITE = ["orders.create", "orders.edit", "orders.read_all"] as const;
const READ = [...WRITE, "dashboard.full"] as const;

interface LeadRow {
  id: string; name: string; phone: string | null; email: string | null; source: string; status: string;
  affiliate_id: string | null; order_id: string | null; first_contact_at: Date | null; created_at: Date;
}
// Telefone nunca sai em claro (mascarado também para quem pode gravar).
const view = (r: LeadRow) => ({
  id: r.id, name: r.name, phone: r.phone ? maskPhone(r.phone) : null, email: r.email, source: r.source, status: r.status,
  affiliateId: r.affiliate_id, orderId: r.order_id, firstContactAt: r.first_contact_at, createdAt: r.created_at,
});
const COLS = "id, name, phone, email, source, status, affiliate_id, order_id, first_contact_at, created_at";

interface Body { name?: unknown; phone?: unknown; email?: unknown; source?: unknown; affiliateId?: unknown; orderId?: unknown; status?: unknown }

export function registerLeadRoutes(app: FastifyInstance, pool: pg.Pool, authenticate: preHandlerAsyncHookHandler) {
  const auth = { preHandler: authenticate };
  const project = (req: { projectId?: string }) => {
    if (!req.projectId) throw new HttpError(400, "project_required");
    return req.projectId;
  };
  const optStr = (v: unknown, max: number): string | null => {
    if (v === undefined || v === null || v === "") return null;
    if (typeof v !== "string" || v.length > max) throw new HttpError(400, "invalid_lead");
    return v.trim();
  };
  const source = (v: unknown): string | undefined => {
    if (v === undefined) return undefined;
    const s = typeof v === "string" ? v.trim().toLowerCase() : "";
    if (!SOURCE_RE.test(s)) throw new HttpError(400, "invalid_source");
    return s;
  };
  const refId = (v: unknown): string | null => {
    if (v === undefined || v === null) return null;
    if (typeof v !== "string" || !UUID_RE.test(v)) throw new HttpError(400, "invalid_reference");
    return v;
  };

  app.post<{ Body: Body }>("/v1/leads", auth, async (req, reply) => {
    const pid = project(req), b = req.body ?? {};
    if (typeof b.name !== "string" || b.name.trim().length < 1 || b.name.length > 120) throw new HttpError(400, "invalid_name");
    const phone = optStr(b.phone, 30), email = optStr(b.email, 200);
    const src = source(b.source) ?? "manual", aff = refId(b.affiliateId);
    const row = await tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      need(await granteeIn(c, req.userId!, pid), ...WRITE);
      if (aff && !(await c.query("select 1 from affiliates where id = $1 and project_id = $2", [aff, pid])).rows.length) throw new HttpError(400, "invalid_affiliate");
      return (await c.query(
        `insert into leads (organization_id, project_id, name, phone, email, source, affiliate_id)
         values ((select organization_id from projects where id = $1), $1, $2, $3, $4, $5, $6) returning ${COLS}`,
        [pid, b.name!.toString().trim(), phone ? normalizePhone(phone) : null, email, src, aff])).rows[0] as LeadRow;
    });
    return reply.code(201).send(view(row));
  });

  app.get<{ Querystring: { status?: string; source?: string; limit?: string } }>("/v1/leads", auth, async (req) => {
    const pid = project(req), { status, source: src } = req.query;
    if (status !== undefined && !(LEAD_STATUSES as readonly string[]).includes(status)) throw new HttpError(400, "invalid_filter");
    if (src !== undefined && !SOURCE_RE.test(src)) throw new HttpError(400, "invalid_filter");
    const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new HttpError(400, "invalid_filter");
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      need(await granteeIn(c, req.userId!, pid), ...READ);
      const rows = (await c.query(
        `select ${COLS} from leads where project_id = $1 and ($2::text is null or status = $2) and ($3::text is null or source = $3)
          order by created_at desc, id desc limit $4`, [pid, status ?? null, src ?? null, limit])).rows as LeadRow[];
      return { items: rows.map(view) };
    });
  });

  app.patch<{ Params: { id: string }; Body: Body }>("/v1/leads/:id", auth, async (req) => {
    const pid = project(req), b = req.body ?? {};
    if (!UUID_RE.test(req.params.id)) throw new HttpError(404, "not_found");
    if (b.status !== undefined && !(LEAD_STATUSES as readonly string[]).includes(b.status as string)) throw new HttpError(400, "invalid_status");
    const order = refId(b.orderId), src = source(b.source);
    if (b.name !== undefined && (typeof b.name !== "string" || b.name.trim().length < 1 || b.name.length > 120)) throw new HttpError(400, "invalid_name");
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      need(await granteeIn(c, req.userId!, pid), ...WRITE);
      if (order && !(await c.query("select 1 from orders where id = $1 and project_id = $2", [order, pid])).rows.length) throw new HttpError(400, "invalid_order");
      // O primeiro contato é registrado quando o lead sai de "novo" (e nunca é sobrescrito).
      const r = (await c.query(
        `update leads set status = coalesce($3, status), order_id = coalesce($4, order_id), source = coalesce($5, source), name = coalesce($6, name),
                first_contact_at = case when coalesce($3, status) <> 'novo' then coalesce(first_contact_at, now()) else first_contact_at end
          where id = $1 and project_id = $2 returning ${COLS}`,
        [req.params.id, pid, b.status ?? null, order, src ?? null, typeof b.name === "string" ? b.name.trim() : null])).rows[0] as LeadRow | undefined;
      if (!r) throw new HttpError(404, "not_found");
      return view(r);
    });
  });
}
