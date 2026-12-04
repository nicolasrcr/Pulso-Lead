import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import type pg from "pg";
import { can } from "@pulso/domain";
import { tx, UUID_RE } from "../db.ts";
import { granteeIn, need, HttpError } from "../authz.ts";
import { audit } from "../audit.ts";
import type { Queryable } from "../tenant.ts";

/** Tipos aceitos e a assinatura (magic bytes) que o arquivo precisa ter: o content-type do cliente não basta. */
const TYPES: Record<string, { kind: "image" | "audio"; max: number; sniff: (b: Buffer) => boolean }> = {
  "image/png": { kind: "image", max: 5 * 1024 * 1024, sniff: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/jpeg": { kind: "image", max: 5 * 1024 * 1024, sniff: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "audio/mpeg": { kind: "audio", max: 10 * 1024 * 1024, sniff: (b) => b.subarray(0, 3).toString("latin1") === "ID3" || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) },
  "audio/ogg": { kind: "audio", max: 10 * 1024 * 1024, sniff: (b) => b.subarray(0, 4).toString("latin1") === "OggS" },
  "audio/webm": { kind: "audio", max: 10 * 1024 * 1024, sniff: (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) },
  "audio/mp4": { kind: "audio", max: 10 * 1024 * 1024, sniff: (b) => b.subarray(4, 8).toString("latin1") === "ftyp" },
  "audio/wav": { kind: "audio", max: 10 * 1024 * 1024, sniff: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WAVE" },
};
export const ATTACHMENT_TYPES = Object.keys(TYPES);
const MAX_BODY = 10 * 1024 * 1024 + 1024;
const safeName = (n: unknown) => (typeof n === "string" ? n.replace(/[\u0000-\u001f"\\/]/g, "_").trim().slice(0, 200) : "");

export function registerAttachmentRoutes(app: FastifyInstance, pool: pg.Pool, authenticate: preHandlerAsyncHookHandler) {
  const project = (req: FastifyRequest) => {
    if (!req.projectId) throw new HttpError(400, "project_required");
    return req.projectId;
  };
  /** Mesmo critério de visibilidade do GET /v1/orders/:id: read_all vê o projeto; os demais, só os próprios pedidos. */
  const visibleOrder = async (c: Queryable, orderId: string, userId: string, all: boolean) => {
    const o = (await c.query("select id, created_by from orders where id = $1", [orderId])).rows[0] as { id: string; created_by: string | null } | undefined;
    if (!o || (!all && o.created_by !== userId)) throw new HttpError(404, "not_found");
    return o;
  };

  // Escopo próprio: o corpo binário só é aceito nestas rotas, com limite de 10 MB.
  app.register(async (scope) => {
    scope.addContentTypeParser(ATTACHMENT_TYPES, { parseAs: "buffer", bodyLimit: MAX_BODY }, (_req, body, done) => done(null, body));

    scope.post<{ Params: { id: string }; Querystring: { name?: string } }>("/v1/orders/:id/attachments", { preHandler: authenticate, bodyLimit: MAX_BODY }, async (req, reply) => {
      const pid = project(req);
      if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_order" });
      const mime = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
      const t = TYPES[mime];
      const body = req.body as Buffer | undefined;
      if (!t || !Buffer.isBuffer(body) || body.length === 0) return reply.code(415).send({ error: "unsupported_type" });
      if (body.length > t.max) return reply.code(413).send({ error: t.kind === "image" ? "image_too_large" : "audio_too_large" });
      if (!t.sniff(body)) return reply.code(415).send({ error: "content_mismatch" });
      const name = safeName(req.query.name) || `${t.kind === "image" ? "imagem" : "audio"}.${mime.split("/")[1]}`;
      const row = await tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
        const g = await granteeIn(c, req.userId!, pid);
        need(g, "orders.edit", "orders.create");
        await visibleOrder(c, req.params.id, req.userId!, can(g, "orders.read_all"));
        const r = (await c.query(
          `insert into order_attachments (organization_id, project_id, order_id, kind, mime, file_name, size_bytes, data, created_by)
           select organization_id, project_id, id, $2, $3, $4, $5, $6, $7 from orders where id = $1
           returning id, kind, mime, file_name as "fileName", size_bytes as "sizeBytes", created_at as "createdAt"`,
          [req.params.id, t.kind, mime, name, body.length, body, req.userId])).rows[0] as { id: string };
        await audit(c, req.userId!, pid, "order.attachment_add", "order", req.params.id, { attachment: r.id, kind: t.kind, bytes: body.length });
        return r;
      }).catch((e) => {
        if ((e as { code?: string }).code === "23514" && /limite de 5 anexos/.test((e as Error).message)) throw new HttpError(409, "too_many_attachments");
        throw e;
      });
      return reply.code(201).send(row);
    });
  });

  app.get<{ Params: { id: string } }>("/v1/orders/:id/attachments", { preHandler: authenticate }, async (req, reply) => {
    const pid = project(req);
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_order" });
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "orders.read_all", "orders.create", "orders.edit", "dashboard.own", "reports.read", "dashboard.full");
      await visibleOrder(c, req.params.id, req.userId!, can(g, "orders.read_all"));
      const rows = (await c.query(
        `select a.id, a.kind, a.mime, a.file_name as "fileName", a.size_bytes as "sizeBytes", a.created_at as "createdAt", u.name as "author"
           from order_attachments a left join app_users u on u.id = a.created_by where a.order_id = $1 order by a.created_at`, [req.params.id])).rows;
      return { attachments: rows };
    });
  });

  app.get<{ Params: { id: string } }>("/v1/attachments/:id", { preHandler: authenticate }, async (req, reply) => {
    const pid = project(req);
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_attachment" });
    const a = await tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "orders.read_all", "orders.create", "orders.edit", "dashboard.own", "reports.read", "dashboard.full");
      const r = (await c.query("select order_id, mime, file_name, data from order_attachments where id = $1", [req.params.id])).rows[0] as
        { order_id: string; mime: string; file_name: string; data: Buffer } | undefined;
      if (!r) throw new HttpError(404, "not_found");
      await visibleOrder(c, r.order_id, req.userId!, can(g, "orders.read_all"));
      return r;
    });
    return reply.header("content-type", a.mime)
      .header("content-disposition", `inline; filename="${encodeURIComponent(a.file_name)}"`)
      .header("cache-control", "private, no-store")
      .send(Buffer.from(a.data));
  });

  app.delete<{ Params: { id: string } }>("/v1/attachments/:id", { preHandler: authenticate }, async (req, reply) => {
    const pid = project(req);
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_attachment" });
    await tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "orders.edit", "orders.create");
      const r = (await c.query("select order_id, created_by from order_attachments where id = $1", [req.params.id])).rows[0] as { order_id: string; created_by: string | null } | undefined;
      if (!r) throw new HttpError(404, "not_found");
      await visibleOrder(c, r.order_id, req.userId!, can(g, "orders.read_all"));
      // Quem não edita pedidos só remove o que ele mesmo anexou.
      if (!can(g, "orders.edit") && r.created_by !== req.userId) throw new HttpError(403, "forbidden");
      await c.query("delete from order_attachments where id = $1", [req.params.id]);
      await audit(c, req.userId!, pid, "order.attachment_remove", "order", r.order_id, { attachment: req.params.id });
    });
    return reply.code(204).send();
  });
}
