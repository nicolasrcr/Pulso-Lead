import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type pg from "pg";
import { bizContentFromForm, JT_PUSH_ACK, JT_PUSH_FAIL, JtPushError, parseStatusPush, parseTrajectoryPush, parseWeightPush, verifyPush, type WeightPush } from "@pulso/carriers";
import type { CarrierEvent } from "@pulso/domain";
import { tx, UUID_RE } from "../db.ts";
import { granteeIn, need, HttpError } from "../authz.ts";
import type { SecretBox } from "../webhooks/secret-box.ts";
import type { CarrierFactory } from "../carriers.ts";
import { applyCarrierEvents } from "../tracking/sync.ts";
import { audit } from "../audit.ts";

export interface CarrierHookDeps { box: SecretBox; carriers: CarrierFactory; systemUserId?: string }

const CODE_RE = /^[A-Za-z0-9-]{4,50}$/;
interface PushAccount { projectId: string; carrierKey: string; credentialsSealed: string }

/** Etiqueta (PDF), assinatura de rastreio e receptores dos pushes da J&T (status do pedido e trajetória). */
export function registerCarrierHookRoutes(app: FastifyInstance, pool: pg.Pool, authenticate: preHandlerAsyncHookHandler, d: CarrierHookDeps) {
  const as = (req: { userId?: string; projectId?: string }) => { if (!req.projectId) throw new HttpError(400, "project_required"); return { userId: req.userId!, projectId: req.projectId }; };

  // ---- Etiqueta: o PDF vem da transportadora (waybill/printOrder) e é servido só a quem pode ver o pedido ----
  app.get<{ Params: { code: string } }>("/v1/labels/:code", { preHandler: authenticate }, async (req, reply) => {
    const ctx = as(req);
    const code = req.params.code.replace(/\.pdf$/i, "");
    if (!CODE_RE.test(code)) return reply.code(400).send({ error: "invalid_code" });
    const adapter = await tx(pool, ctx, async (c) => {
      need(await granteeIn(c, ctx.userId, ctx.projectId), "orders.edit", "orders.read_all");
      const o = (await c.query("select carrier_account_id from orders where tracking_code = $1", [code])).rows[0] as { carrier_account_id: string | null } | undefined;
      if (!o) throw new HttpError(404, "not_found");
      const car = await d.carriers(c, ctx.projectId, o.carrier_account_id);
      if (!car) throw new HttpError(409, "no_carrier");
      return car.adapter;
    });
    let label;
    try { label = await adapter.getLabel(code); }
    catch (e) { return reply.code(502).send({ error: "carrier_label_failed", message: (e as Error).message }); }
    return reply.header("content-type", "application/pdf").header("content-disposition", `inline; filename="etiqueta-${code}.pdf"`).header("cache-control", "private, no-store").send(Buffer.from(label.pdf));
  });

  // ---- Pede à J&T que empurre a trajetória deste pedido para a URL cadastrada na conta (trace/subscribe) ----
  app.post<{ Params: { id: string } }>("/v1/orders/:id/tracking/subscribe", { preHandler: authenticate }, async (req, reply) => {
    const ctx = as(req);
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_order" });
    const { adapter, code } = await tx(pool, ctx, async (c) => {
      need(await granteeIn(c, ctx.userId, ctx.projectId), "orders.edit");
      const o = (await c.query("select tracking_code, carrier_account_id from orders where id = $1", [req.params.id])).rows[0] as { tracking_code: string | null; carrier_account_id: string | null } | undefined;
      if (!o) throw new HttpError(404, "not_found");
      if (!o.tracking_code) throw new HttpError(409, "no_tracking");
      const car = await d.carriers(c, ctx.projectId, o.carrier_account_id);
      if (!car) throw new HttpError(409, "no_carrier");
      return { adapter: car.adapter, code: o.tracking_code };
    });
    const sub = (adapter as { subscribeTracking?: (codes: string[]) => Promise<string[]> }).subscribeTracking;
    if (typeof sub !== "function") return reply.code(409).send({ error: "not_supported" });
    let accepted: string[];
    try { accepted = await sub.call(adapter, [code]); } catch (e) { return reply.code(502).send({ error: "carrier_subscribe_failed", message: (e as Error).message }); }
    await tx(pool, ctx, (c) => audit(c, ctx.userId, ctx.projectId, "carrier.tracking_subscribe", "order", req.params.id, { accepted: accepted.length }));
    return { subscribed: accepted.includes(code) };
  });

  // ---- Cotação de frete/prazo (checkFreight). Origem opcional: a J&T usa a do remetente cadastrado. ----
  app.post<{ Body: { destinationZip?: string; originZip?: string; weightGrams?: number; insuredCents?: number } }>("/v1/shipping/quote", { preHandler: authenticate }, async (req, reply) => {
    const ctx = as(req); const b = req.body ?? {};
    if (typeof b.destinationZip !== "string" || !Number.isFinite(b.weightGrams) || (b.weightGrams as number) <= 0) return reply.code(400).send({ error: "invalid_quote" });
    if (b.insuredCents !== undefined && !(Number.isSafeInteger(b.insuredCents) && b.insuredCents >= 0)) return reply.code(400).send({ error: "invalid_quote" });
    const adapter = await tx(pool, ctx, async (c) => {
      need(await granteeIn(c, ctx.userId, ctx.projectId), "orders.edit", "orders.read_all");
      const car = await d.carriers(c, ctx.projectId);
      if (!car) throw new HttpError(409, "no_carrier");
      return car.adapter;
    });
    try {
      const q = await adapter.quote({ origin: { zip: b.originZip ?? "", uf: "" }, destination: { zip: b.destinationZip, uf: "" }, parcel: { weightGrams: b.weightGrams as number, lengthCm: 1, widthCm: 1, heightCm: 1 }, insuredCents: b.insuredCents });
      return { carrier: "jt", priceCents: q.priceCents, etaDays: q.etaDays, ...(q.insuranceCents ? { insuranceCents: q.insuranceCents } : {}) };
    } catch (e) {
      const m = (e as Error).message;
      return reply.code(/inválido|fora do intervalo/.test(m) ? 400 : 502).send({ error: "carrier_quote_failed", message: m });
    }
  });

  // ---- Cancelamento do envio (cancelOrder): só antes da coleta; depois marca o eixo de transporte como etiqueta_cancelada ----
  app.post<{ Params: { id: string } }>("/v1/orders/:id/shipment/cancel", { preHandler: authenticate }, async (req, reply) => {
    const ctx = as(req);
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_order" });
    const { adapter, code } = await tx(pool, ctx, async (c) => {
      need(await granteeIn(c, ctx.userId, ctx.projectId), "orders.edit");
      const o = (await c.query("select o.tracking_code, o.carrier_account_id, s.shipping_status from orders o join order_status s on s.order_id = o.id where o.id = $1", [req.params.id])).rows[0] as { tracking_code: string | null; carrier_account_id: string | null; shipping_status: string } | undefined;
      if (!o) throw new HttpError(404, "not_found");
      if (!o.tracking_code) throw new HttpError(409, "no_tracking");
      if (o.shipping_status !== "aguardando_coleta") throw new HttpError(409, "not_cancellable");
      const car = await d.carriers(c, ctx.projectId, o.carrier_account_id);
      if (!car) throw new HttpError(409, "no_carrier");
      return { adapter: car.adapter, code: o.tracking_code };
    });
    // O txlogisticId vem do id do pedido: a fábrica só consulta o banco dentro da transação que a criou.
    (adapter as { rememberShipment?: (code: string, orderId: string) => void }).rememberShipment?.(code, req.params.id);
    try { await adapter.cancel(code); }
    catch (e) { return reply.code(422).send({ error: "carrier_cancel_failed", message: (e as Error).message }); }
    await tx(pool, ctx, async (c) => {
      await applyCarrierEvents(c, req.params.id, ctx.userId, [{ status: "etiqueta_cancelada", occurredAt: new Date() }]);
      await audit(c, ctx.userId, ctx.projectId, "carrier.shipment_cancel", "order", req.params.id, { trackingCode: code });
    });
    return { cancelled: true };
  });

  // ---- Público: pushes da J&T. Assinatura inválida = 401 e NADA é gravado. Corpo: application/x-www-form-urlencoded. ----
  void app.register(async (scope) => {
    scope.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 1_000_000 }, (_req, body, done) => done(null, body));

    const receive = async (req: { params: { accountId: string }; headers: Record<string, unknown>; body?: unknown }, kind: "trajectory" | "status" | "weight") => {
      if (!d.systemUserId || !UUID_RE.test(req.params.accountId)) throw new HttpError(404, "not_found");
      const acc = ((await pool.query("select app.carrier_account_lookup($1) as r", [req.params.accountId])).rows[0] as { r: PushAccount | null }).r;
      if (!acc || acc.carrierKey !== "jt") throw new HttpError(404, "not_found");
      const cfg = JSON.parse(d.box.open(acc.credentialsSealed)) as { apiAccount: string; privateKey: string };
      let biz: Record<string, any>;
      try {
        biz = verifyPush({ apiAccount: String(req.headers.apiaccount ?? ""), digest: String(req.headers.digest ?? ""), bizContent: bizContentFromForm(req.body) }, cfg);
      } catch (e) {
        if (e instanceof JtPushError) throw new HttpError(401, "unauthorized");
        throw e;
      }
      const events: Pick<CarrierEvent, "status" | "occurredAt">[] = [];
      let billCode: string | undefined, txlogisticId: string | undefined, weight: WeightPush | undefined;
      try {
        if (kind === "trajectory") { const t = parseTrajectoryPush(biz); billCode = t.billCode; txlogisticId = t.txlogisticId; events.push(...t.events); }
        else if (kind === "weight") { weight = parseWeightPush(biz); billCode = weight.billCode; }
        else { const s = parseStatusPush(biz); billCode = s.billCode; txlogisticId = s.txlogisticId; if (s.status) events.push({ status: s.status, occurredAt: s.occurredAt }); }
      } catch (e) {
        if (e instanceof JtPushError) throw new HttpError(400, "invalid_push");
        throw e;
      }
      await tx(pool, { userId: d.systemUserId, projectId: acc.projectId }, async (c) => {
        // Organização suspensa é somente leitura: a J&T reenvia depois da reativação.
        if (((await c.query("select app.org_suspended(organization_id) as s from projects where id = $1", [acc.projectId])).rows[0] as { s: boolean }).s) throw new HttpError(423, "organization_suspended");
        // Pedido pelo waybill; se ainda não gravamos o rastreio, pelo número do cliente (PL-<id do pedido>).
        const o = (await c.query(
          `select id from orders where project_id = $1 and (($2::text is not null and tracking_code = $2) or ($3::text is not null and 'PL-' || id::text = $3)) limit 1`,
          [acc.projectId, billCode ?? null, txlogisticId ?? null])).rows[0] as { id: string } | undefined;
        // Pedido desconhecido: confirma mesmo assim, senão a J&T reenvia o mesmo push indefinidamente.
        if (o && weight) await c.query(
          `insert into shipment_weights (organization_id, project_id, order_id, weight_grams, length_cm, width_cm, height_cm)
           select organization_id, project_id, id, $2, $3, $4, $5 from orders where id = $1 on conflict do nothing`,
          [o.id, weight.weightGrams, weight.lengthCm, weight.widthCm, weight.heightCm]);
        if (o && events.length) await applyCarrierEvents(c, o.id, d.systemUserId!, events as CarrierEvent[]);
      });
      return JT_PUSH_ACK;
    };
    const wrap = (kind: "trajectory" | "status" | "weight") => async (req: any, reply: any) => {
      try { return await receive(req, kind); }
      catch (e) {
        if (e instanceof HttpError) return reply.code(e.status).send({ ...JT_PUSH_FAIL, error: e.error });
        throw e;
      }
    };
    scope.post<{ Params: { accountId: string } }>("/v1/hooks/carriers/:accountId/trajectory", wrap("trajectory"));
    scope.post<{ Params: { accountId: string } }>("/v1/hooks/carriers/:accountId/status", wrap("status"));
    scope.post<{ Params: { accountId: string } }>("/v1/hooks/carriers/:accountId/weight", wrap("weight"));
  });
}
