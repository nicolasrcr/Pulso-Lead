type FilterRoute = {Querystring:Record<string,string>;Body:Record<string,string>};
import { audit } from "../audit.ts";
import { createHash } from "node:crypto";
import { civilDate, orderJoins, orderJoinsFor, orderQuery, presets } from "../order-query.ts";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type pg from "pg";
import { toCsv, can, isValidCpf, maskCpf, maskPhone, normalizePhone } from "@pulso/domain";
import { exceptionBuckets, canTransitionAxis, deriveBuckets, posPagoV1 } from "@pulso/templates";
import { tx, UUID_RE } from "../db.ts";
import { granteeIn, need, HttpError } from "../authz.ts";
import type { CpfVault } from "../auth/cpf-vault.ts";

const TEMPLATES = { [posPagoV1.key]: posPagoV1 };
const DELIVERED = ["entregue", "entregue_caixa"];
const str = (v: unknown, max = 120) => typeof v === "string" && v.trim().length > 0 && v.length <= max;

interface CreateBody {
  planId?: string; affiliateId?: string; externalId?: string; afterPay?: boolean; scheduledFor?: string; totalCents?: number;
  logisticsType?: string; deliveryDays?: number;
  customer?: { name?: string; cpf?: string; phone?: string; email?: string; address?: Record<string, unknown> };
}

export function registerOrderRoutes(app: FastifyInstance, pool: pg.Pool, authenticate: preHandlerAsyncHookHandler, vault: CpfVault) {
  const project = (req: { projectId?: string }) => {
    if (!req.projectId) throw new HttpError(400, "project_required");
    return req.projectId;
  };
  const templateOf = async (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }, pid: string) => {
    const {template_key:key,template_version:version} = (await c.query("select template_key,template_version from projects where id = $1",[pid])).rows[0] as {template_key:string;template_version:number};
    const t = (TEMPLATES as Record<string, typeof posPagoV1>)[key];
    if (!t || t.version!==version) throw new HttpError(500, "template_unavailable");
    return t;
  };

  app.post<{ Body: CreateBody }>("/v1/orders", { preHandler: authenticate }, async (req, reply) => {
    const pid = project(req);
    const b = req.body ?? {};
    const cu = b.customer ?? {};
    if (typeof b.planId !== "string" || !UUID_RE.test(b.planId)) return reply.code(400).send({ error: "invalid_plan" });
    if (!str(cu.name)) return reply.code(400).send({ error: "invalid_customer" });
    if (cu.cpf !== undefined && !isValidCpf(cu.cpf)) return reply.code(400).send({ error: "invalid_cpf" });
    if (b.affiliateId !== undefined && !UUID_RE.test(b.affiliateId)) return reply.code(400).send({ error: "invalid_affiliate" });
    if (b.externalId !== undefined && !str(b.externalId, 120)) return reply.code(400).send({ error: "invalid_external_id" });
    if (b.scheduledFor !== undefined && !civilDate(b.scheduledFor)) return reply.code(400).send({ error: "invalid_date" });
    if (b.totalCents !== undefined && !(Number.isInteger(b.totalCents) && b.totalCents >= 0 && b.totalCents <= 2147483647)) return reply.code(400).send({ error: "invalid_total" });

    const key = req.headers["idempotency-key"];
    if (key !== undefined && (typeof key !== "string" || !UUID_RE.test(key))) return reply.code(400).send({ error: "invalid_key" });
    if (b.afterPay !== undefined && typeof b.afterPay !== "boolean") return reply.code(400).send({error:"invalid_after_pay"});
    // Modo de envio (referência V2): entrega no endereço (padrão) ou retirada pelo cliente numa agência.
    const addr = cu.address ?? {};
    if (addr.deliveryMode !== undefined && addr.deliveryMode !== "delivery" && addr.deliveryMode !== "pickup") return reply.code(400).send({ error: "invalid_delivery_mode" });
    // Tipo de logística: retirada nos Correios implica Correios; senão o informado (padrão transportadora).
    if (b.logisticsType !== undefined && b.logisticsType !== "transportadora" && b.logisticsType !== "correios") return reply.code(400).send({ error: "invalid_logistics" });
    if (b.deliveryDays !== undefined && !(Number.isInteger(b.deliveryDays) && b.deliveryDays >= 1 && b.deliveryDays <= 90)) return reply.code(400).send({ error: "invalid_delivery_days" });
    const logistics = addr.deliveryMode === "pickup" ? "correios" : (b.logisticsType ?? "transportadora");
    if (addr.number !== undefined && !(typeof addr.number === "string" && addr.number.length <= 20)) return reply.code(400).send({ error: "invalid_address" });
    const out = await tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "orders.create");
      if (key) {
        const canonical = (await c.query("select $1::jsonb::text as value",[JSON.stringify(b)])).rows[0] as {value:string};
        const fingerprint = createHash("sha256").update(canonical.value).digest("hex");
        const args = [pid,req.userId,key];
        await c.query("insert into order_requests(project_id,user_id,request_key,fingerprint) values($1,$2,$3,$4) on conflict do nothing",[...args,fingerprint]);
        const prior = (await c.query("select fingerprint,result from order_requests where project_id=$1 and user_id=$2 and request_key=$3 for update",args)).rows[0] as {fingerprint:string;result:{id:string;created:boolean;volume:unknown}|null};
        if (prior.fingerprint !== fingerprint) throw new HttpError(409,"idempotency_conflict");
        if (prior.result) return prior.result;
      }
      const plan = (await c.query("select price_cents from product_plans pl join products pr on pr.id=pl.product_id where pl.id=$1 and pl.project_id=$2 and pl.active and pr.active and (not pr.private or $3)", [b.planId,pid,can(g,"products.private.read") || can(g,"products.manage")])).rows[0] as { price_cents: number } | undefined;
      if (!plan) throw new HttpError(400, "invalid_plan");
      if(b.affiliateId && !(await c.query("select 1 from affiliates where id=$1 and project_id=$2 and active",[b.affiliateId,pid])).rows.length) throw new HttpError(400,"invalid_affiliate");
      const customer = { name: cu.name, phone: cu.phone ? normalizePhone(cu.phone) : null, email: cu.email ?? null,
                         address: cu.address ?? {}, cpf_hash: cu.cpf ? vault.hash(cu.cpf) : null };
      const r = (await c.query("select app.create_order($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,'created',null) as r", [
        pid, b.planId, b.affiliateId ?? null, JSON.stringify(customer), cu.cpf ? vault.encrypt(cu.cpf) : null,
        b.totalCents ?? plan.price_cents, b.afterPay ?? true, b.scheduledFor ?? null, b.externalId ?? null])).rows[0] as { r: { id: string; created: boolean; volume: unknown } };
      if (r.r.created) await c.query("update orders set logistics_type=$2, delivery_days=$3 where id=$1", [r.r.id, logistics, b.deliveryDays ?? null]);
      if (key) await c.query("update order_requests set result=$4 where project_id=$1 and user_id=$2 and request_key=$3",[pid,req.userId,key,r.r]);
      return r.r;
    });
    return reply.code(out.created ? 201 : 200).send(out);
  });

  // Visibilidade: orders.read_all vê o projeto inteiro; senão, só os pedidos que o próprio usuário criou.
  // Paginação por cursor (created_at, id): estável com inserções concorrentes e sem OFFSET. O cursor carrega o
  // created_at em texto com a precisão total do Postgres (microssegundos), que o Date do JS perderia.
  const listOrders = async (req: import("fastify").FastifyRequest<FilterRoute>) => {
    const pid = project(req);
    const q = req.method === "POST" ? (req.body ?? {}) : req.query;
    if (q.cursor !== undefined && (typeof q.cursor !== "string" || q.cursor.length > 1024))
      throw new HttpError(400, "invalid_cursor");
    const limit = q.limit === undefined ? 200 : Number(q.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new HttpError(400, "invalid_limit");
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "orders.read_all", "orders.create", "orders.edit", "dashboard.own", "reports.read", "dashboard.full");
      const template = await templateOf(c, pid);
      const t = q.board==="exceptions"?{...template,kanban:exceptionBuckets}:template;
      const dd = (await c.query("select coalesce((settings->'delivery_days'->>'transportadora')::int,7) as t, coalesce((settings->'delivery_days'->>'correios')::int,10) as c from projects where id=$1",[pid])).rows[0] as {t:number;c:number};
      const filter = orderQuery(q, pid, can(g, "orders.read_all") ? undefined : req.userId);
      const { params, bind } = filter;
      const scope = createHash("sha256")
        .update(JSON.stringify([req.userId, filter.where, params]))
        .digest("hex");
      let where = filter.where;
      if (q.cursor !== undefined) {
        try {
          const decoded = Buffer.from(q.cursor, "base64url").toString("utf8");
          const legacy =
            !Object.keys(q).some((k) => k !== "cursor" && k !== "limit") &&
            /^(\d{4}-\d\d-\d\d [\d:.+-]+)\|([\da-f-]{36})$/i.exec(decoded);
          const [at, id, tag] = legacy ? [legacy[1], legacy[2], scope] : JSON.parse(decoded);
          if (tag !== scope || !UUID_RE.test(id) || !Number.isFinite(Date.parse(at))) throw new Error();
          where += ` and (o.created_at,o.id)<(${bind(at)}::timestamptz,${bind(id)}::uuid)`;
        } catch {
          throw new HttpError(400, "invalid_cursor");
        }
      }
      const sql = `select o.id,o.external_id as "externalId",o.total_cents as "totalCents",o.after_pay as "afterPay",o.released_at as "releasedAt",
        o.created_at as "createdAt",o.created_at::text as "_cursorAt",c.name as "customerName",c.phone as "customerPhone",
        o.tags,author.name as "authorName",s.paid_at as "paidAt",o.tracking_code as "trackingCode",ret.qty_returned as "qtyReturned",
        ret.qty_discarded as "qtyDiscarded",ret.created_at as "returnedAt",ret.id as "returnId",
        case when not pr.private or ${bind(can(g, "products.private.read") || can(g, "products.manage"))} then pr.name end as "productName",
        case when not pr.private or ${bind(can(g, "products.private.read") || can(g, "products.manage"))} then pl.name end as "planName", o.tracking_synced as "trackingSynced", o.tracking_synced_at as "trackingSyncedAt",
        s.platform_status as platform,s.shipping_status as shipping,s.payment_status as payment,
        o.logistics_type as "logisticsType",o.scheduled_for::text as "scheduledFor",s.delivered_at as "deliveredAt",
        coalesce(o.delivery_days, case o.logistics_type when 'correios' then ${bind(dd.c)}::int else ${bind(dd.t)}::int end) as "deliveryDays",
        coalesce(o.scheduled_for,(o.created_at at time zone 'America/Sao_Paulo')::date)::text as "dispatchDate",
        (coalesce(o.scheduled_for,(o.created_at at time zone 'America/Sao_Paulo')::date)
          + coalesce(o.delivery_days, case o.logistics_type when 'correios' then ${bind(dd.c)}::int else ${bind(dd.t)}::int end))::text as "etaDate",
        coalesce(af.name,author.name) as "sellerName",coalesce(afu.avatar_url,case when af.id is null then author.avatar_url end) as "sellerAvatar",
        (af.id is not null) as "sellerIsAffiliate"
        ${orderJoins} left join app_users author on author.id=o.created_by
        left join affiliates af on af.id=o.affiliate_id left join app_users afu on afu.id=af.user_id left join order_returns ret on ret.order_id=o.id where ${where} order by o.created_at desc,o.id desc limit ${bind(limit + 1)}`;
      const fetched = (await c.query(sql, params)).rows as Record<string, any>[];
      const rows = fetched.slice(0, limit);
      const last = rows[rows.length - 1];
      return {
        orders: rows.map(({ _cursorAt, ...r }) => ({
          ...r,
          customerPhone: r.customerPhone ? maskPhone(r.customerPhone) : null,
          buckets: deriveBuckets(t, { platform: r.platform, shipping: r.shipping, payment: r.payment }),
        })),
        nextCursor:
          fetched.length > limit && last
            ? Buffer.from(JSON.stringify([last._cursorAt, last.id, scope])).toString("base64url")
            : null,
      };
    });
  };
  app.get<FilterRoute>("/v1/orders", { preHandler: authenticate }, listOrders);
  app.post<FilterRoute>("/v1/orders/search", { preHandler: authenticate }, listOrders);
  app.get<FilterRoute>("/v1/reports/orders", { preHandler: authenticate }, listOrders);
  app.post<FilterRoute>("/v1/reports/orders/search", { preHandler: authenticate }, listOrders);

  app.get<{ Params: { id: string } }>("/v1/orders/:id", { preHandler: authenticate }, async (req, reply) => {
    const pid = project(req);
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_order" });
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "orders.read_all", "orders.create", "orders.edit", "dashboard.own","reports.read","dashboard.full");
      const o = (await c.query(
        `select o.id, o.created_by, o.total_cents as "totalCents", o.after_pay as "afterPay", o.released_at as "releasedAt", o.external_id as "externalId",o.scheduled_for::text as "scheduledFor",o.tags,o.tracking_code as "trackingCode",
                c.name as "customerName", c.phone, c.email, c.address, c.cpf_encrypted,
                s.platform_status as platform, s.shipping_status as shipping, s.payment_status as payment, s.paid_at as "paidAt", s.delivered_at as "deliveredAt",
                o.logistics_type as "logisticsType",
                coalesce(o.delivery_days, case o.logistics_type when 'correios' then coalesce((p.settings->'delivery_days'->>'correios')::int,10)
                  else coalesce((p.settings->'delivery_days'->>'transportadora')::int,7) end) as "deliveryDays",
                coalesce(o.scheduled_for,(o.created_at at time zone 'America/Sao_Paulo')::date)::text as "dispatchDate"
           from orders o join order_status s on s.order_id = o.id join projects p on p.id = o.project_id left join customers c on c.id = o.customer_id where o.id = $1`, [req.params.id])).rows[0] as Record<string, any> | undefined;
      if (!o || (!can(g, "orders.read_all") && o.created_by !== req.userId)) throw new HttpError(404, "not_found");
      const { cpf_encrypted, created_by, phone, ...rest } = o;
      const returned=(await c.query(`select r.created_at as "createdAt", r.qty_returned as restored,r.qty_discarded as discarded,
        e.payload->>'reason' as reason,e.actor_id as "actorId",u.name as "actorName" from order_returns r
        left join lateral(select actor_id,payload from order_events where order_id=r.order_id and axis='system'
          and to_value in ('returned','discarded') order by id desc limit 1) e on true
        left join app_users u on u.id=e.actor_id where r.order_id=$1`,[req.params.id])).rows[0];
      const events = (await c.query(`select axis, from_value as "from", to_value as "to", occurred_at as "at" from order_events where order_id = $1 order by id`, [req.params.id])).rows;
      const weights = (await c.query(`select weight_grams as "weightGrams", length_cm as "lengthCm", width_cm as "widthCm", height_cm as "heightCm", received_at as "receivedAt" from shipment_weights where order_id = $1 order by received_at desc limit 20`, [req.params.id])).rows;
      return { ...rest, weights, trackingCode: rest.trackingCode ?? null, returnInfo:returned??null, ownAfterDelivery: created_by === req.userId && DELIVERED.includes(rest.shipping), phone: phone ? maskPhone(phone) : null, cpf: cpf_encrypted ? maskCpf(vault.decrypt(cpf_encrypted)) : null, events };
    });
  });

  // Revelar CPF é ação sensível: exige orders.edit e deixa trilha em audit_log.
  app.post<{ Params: { id: string } }>("/v1/orders/:id/reveal-cpf", { preHandler: authenticate }, async (req, reply) => {
    const pid = project(req);
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_order" });
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      need(await granteeIn(c, req.userId!, pid), "orders.edit");
      const o = (await c.query(`select o.organization_id, c.cpf_encrypted from orders o left join customers c on c.id = o.customer_id where o.id = $1`, [req.params.id])).rows[0] as { organization_id: string; cpf_encrypted: Buffer | null } | undefined;
      if (!o || !o.cpf_encrypted) throw new HttpError(404, "not_found");
      await c.query("insert into audit_log (organization_id, project_id, actor_id, action, entity, entity_id) values ($1,$2,$3,'cpf.reveal','order',$4)", [o.organization_id, pid, req.userId, req.params.id]);
      return { cpf: vault.decrypt(o.cpf_encrypted) };
    });
  });

  app.post<{ Params: { id: string } }>("/v1/orders/:id/release", { preHandler: authenticate }, async (req, reply) => {
    const pid = project(req);
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_order" });
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      need(await granteeIn(c, req.userId!, pid), "orders.edit");
      return ((await c.query("select app.release_order($1) as r", [req.params.id])).rows[0] as { r: unknown }).r;
    }).catch((e) => {
      if ((e as { code?: string }).code === "PA001") return reply.code(409).send({ error: "awaiting_analysis" });
      if ((e as { code?: string }).code === "55000") return reply.code(409).send({ error: "insufficient_stock" });
      throw e;
    });
  });

  // Envio (shipping) é dirigido por eventos da transportadora; manualmente só plataforma e pagamento.
  app.post<{ Params: { id: string }; Body: { axis?: string; from?: string; to?: string } }>("/v1/orders/:id/transition", { preHandler: authenticate }, async (req, reply) => {
    const pid = project(req);
    const { axis, from, to } = req.body ?? {};
    if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: "invalid_order" });
    if ((axis !== "platform" && axis !== "payment") || !str(from, 60) || !str(to, 60)) return reply.code(400).send({ error: "invalid_transition" });
    const ok = await tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      const o = (await c.query(`select o.created_by, s.shipping_status from orders o join order_status s on s.order_id = o.id where o.id = $1`, [req.params.id])).rows[0] as { created_by: string | null; shipping_status: string } | undefined;
      if (!o) throw new HttpError(404, "not_found");
      const ownAfterDelivery = can(g, "orders.status.own_after_delivery") && o.created_by === req.userId && DELIVERED.includes(o.shipping_status);
      if (!(can(g, "orders.status.all") || (axis === "payment" && can(g, "billing.status")) || ownAfterDelivery)) throw new HttpError(403, "forbidden");
      if (!canTransitionAxis(await templateOf(c, pid), axis, from!, to!)) throw new HttpError(400, "invalid_transition");
      return ((await c.query("select app.transition_order($1,$2,$3,$4,now(),$5) as ok", [req.params.id, axis, from, to, req.userId])).rows[0] as { ok: boolean }).ok;
    });
    return ok ? { ok: true } : reply.code(409).send({ error: "stale_state" });
  });

  app.post<{Params:{id:string}}>("/v1/orders/:id/contact-phone",{preHandler:authenticate},async(req,reply)=>{
    const pid=project(req);
    if(!UUID_RE.test(req.params.id)) throw new HttpError(400,"invalid_order");
    const phone=await tx(pool,{userId:req.userId!,projectId:pid},async c=>{
      const g=await granteeIn(c,req.userId!,pid);
      need(g,"orders.edit");
      const row=(await c.query(`select c.phone from orders o join customers c on c.id=o.customer_id
        where o.id=$1 and o.project_id=$2 and ($3 or o.created_by=$4)`,
        [req.params.id,pid,can(g,"orders.read_all"),req.userId])).rows[0] as {phone:string|null}|undefined;
      if(!row?.phone)throw new HttpError(404,"not_found");
      await audit(c,req.userId!,pid,"order.contact_phone","order",req.params.id);
      return row.phone;
    });
    return reply.header("cache-control","no-store").send({phone});
  });

  app.patch<{Params:{id:string};Body:{tags:string[];previous:string[]}}>("/v1/orders/:id/tags",{preHandler:authenticate},async req=>{
    const pid=project(req), {tags,previous}=req.body??{};
    if(!UUID_RE.test(req.params.id) || !Array.isArray(tags) || tags.length>20 ||
       tags.some(t=>typeof t!=="string" || !t.trim() || t.length>50) || !Array.isArray(previous) || !previous.every(t=>typeof t==="string"))
      throw new HttpError(400,"invalid_tags");
    const next=[...new Set(tags.map(t=>t.trim()))];
    return tx(pool,{userId:req.userId!,projectId:pid},async c=>{
      const g=await granteeIn(c,req.userId!,pid);
      need(g,"orders.edit");
      const row=(await c.query("select tags from orders where project_id=$1 and id=$2 and ($3 or created_by=$4) for update",[pid,req.params.id,can(g,"orders.read_all"),req.userId])).rows[0] as {tags:string[]}|undefined;
      if(!row) throw new HttpError(404,"not_found");
      if(JSON.stringify(previous)!==JSON.stringify(row.tags)) throw new HttpError(409,"stale_state");
      await c.query("update orders set tags=$1 where id=$2",[next,req.params.id]);
      await audit(c,req.userId!,pid,"order.tags","order",req.params.id,{before:row.tags.length,after:next.length});
      return {tags:next};
    });
  });

  // Tags (menu "Tags"): visão consolidada das etiquetas dos pedidos visíveis, com quantidade e valor em centavos.
  const TAG_OK = (t: unknown): t is string => typeof t === "string" && t.trim().length > 0 && t.length <= 50;
  app.get("/v1/tags", { preHandler: authenticate }, async (req) => {
    const pid = project(req);
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "orders.read_all", "orders.edit", "reports.read");
      const all = can(g, "orders.read_all") || can(g, "reports.read");
      const rows = (await c.query(
        `select t.tag, count(*)::int as orders, sum(o.total_cents)::bigint::text as cents,
                count(*) filter (where s.payment_status in ('pago','parcial'))::int as paid, max(o.created_at) as "lastUsedAt"
           from orders o join order_status s on s.order_id = o.id cross join lateral unnest(o.tags) as t(tag)
          where o.project_id = $1 and ($2 or o.created_by = $3)
          group by t.tag order by count(*) desc, t.tag limit 500`, [pid, all, req.userId])).rows as { tag: string; orders: number; cents: string; paid: number; lastUsedAt: string }[];
      return { tags: rows.map((r) => ({ ...r, cents: Number(r.cents) })) };
    });
  });
  // Renomear/juntar ou remover uma tag em todos os pedidos do projeto. Exige orders.edit + orders.read_all (mexe em pedidos de todos).
  app.post<{ Body: { from?: string; to?: string | null } }>("/v1/tags/rename", { preHandler: authenticate }, async (req) => {
    const pid = project(req);
    const from = req.body?.from, to = req.body?.to ?? null;
    if (!TAG_OK(from) || (to !== null && !TAG_OK(to))) throw new HttpError(400, "invalid_tag");
    const next = to === null ? null : to.trim();
    if (next === from) throw new HttpError(400, "invalid_tag");
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "orders.edit"); need(g, "orders.read_all");
      // array_remove + append sem duplicar: renomear para uma tag que já existe no pedido junta as duas.
      const r = await c.query(
        `update orders set tags = case when $3::text is null or $3 = any(array_remove(tags, $2)) then array_remove(tags, $2)
                                       else array_append(array_remove(tags, $2), $3) end
          where project_id = $1 and $2 = any(tags) returning id`, [pid, from, next]);
      const n = r.rows.length;
      await audit(c, req.userId!, pid, next === null ? "tag.remove" : "tag.rename", "tag", undefined, { orders: n });
      return { orders: n };
    });
  });

  const countOrders = async (req: import("fastify").FastifyRequest<FilterRoute>) => {
    const pid = project(req);
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "orders.read_all", "dashboard.full", "dashboard.own", "orders.create", "orders.edit", "reports.read");
      const q=req.method==="POST"?req.body??{}:req.query;
      const template=await templateOf(c,pid);
      const t=q.board==="exceptions"?{...template,kanban:exceptionBuckets}:template;
      const all = can(g, "orders.read_all");
      const filter = orderQuery(req.method === "POST" ? (req.body ?? {}) : req.query, pid, all ? undefined : req.userId);
      const rows = (
        await c.query(
          `select s.platform_status as platform, s.shipping_status as shipping, s.payment_status as payment, count(*)::int as n,
                  sum(o.total_cents)::bigint::text as cents, max(greatest(o.updated_at, s.updated_at))::text as touched
           ${orderJoinsFor(filter.where)} where ${filter.where} group by 1,2,3`,
          filter.params,
        )
      ).rows as { platform: string; shipping: string; payment: string; n: number; cents: string; touched: string }[];
      const counts: Record<string, number> = Object.fromEntries(t.kanban.map((k) => [k.key, 0]));
      // Valor por coluna em centavos (bigint como texto no pg; Number é exato até 2^53 centavos).
      const cents: Record<string, number> = Object.fromEntries(t.kanban.map((k) => [k.key, 0]));
      for (const r of rows) for (const k of deriveBuckets(t, r)) {
        counts[k] = (counts[k] ?? 0) + r.n;
        cents[k] = (cents[k] ?? 0) + Number(r.cents);
      }
      // Carimbo do recorte: muda quando um pedido entra, sai ou muda de status. O front compara para atualizar ao vivo.
      // Inclui os prazos padrão do projeto: mudá-los altera a previsão dos cartões em outros quadros abertos.
      const dd = (await c.query("select coalesce(settings->'delivery_days','{}'::jsonb)::text as d from projects where id=$1", [pid])).rows[0] as { d: string } | undefined;
      const stamp = createHash("sha256").update((dd?.d ?? "") + "#" + rows.map((r) => `${r.platform}|${r.shipping}|${r.payment}|${r.n}|${r.cents}|${r.touched}`).sort().join(";")).digest("hex").slice(0, 16);
      return {
        total: rows.reduce((sum, r) => sum + r.n, 0),
        totalCents: rows.reduce((sum, r) => sum + Number(r.cents), 0),
        stamp,
        buckets: t.kanban.map((k) => ({ key: k.key, label: k.label, count: counts[k.key], cents: cents[k.key] })),
      };
    });
  };
  app.get<FilterRoute>("/v1/kanban", { preHandler: authenticate }, countOrders);
  app.post<FilterRoute>("/v1/kanban/search", { preHandler: authenticate }, countOrders);

  app.get<{ Querystring: Record<string, string> }>("/v1/rankings", { preHandler: authenticate }, async (req,reply) => {
    const pid = project(req);
    const groups = {
      product: ["pr.id", "pr.name"],
      affiliate: ["a.id", "a.name"],
      operator: ["o.created_by", "u.name"],
    } as const;
    const group = req.query.group ?? "product",
      sort = req.query.sort ?? "orders";
    const sorts:Record<string,string>={orders:"count(*)",gross:"sum(o.total_cents)",paid:"count(*) filter(where "+presets.paid+")",
      conversion:"avg(("+presets.paid+")::int)",frustration:"avg(("+presets.frustrated+")::int)",after:"count(*) filter(where o.after_pay)",pre:"count(*) filter(where not o.after_pay)",ticket:"avg(o.total_cents)"};
    const page=Number(req.query.page??"1");
    if (!Object.hasOwn(groups,group)||!Object.hasOwn(sorts,sort)||!Number.isSafeInteger(page)||page<1||page>100000) throw new HttpError(400,"invalid_filter");
    const csv=req.query.format==="csv";
    const [id, label] = groups[group as keyof typeof groups];
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "reports.read", "dashboard.full", "dashboard.own");
      const f = orderQuery(req.query, pid, can(g, "orders.read_all") ? undefined : req.userId);
      const showPrivate=can(g,"products.manage")||can(g,"products.private.read");
      const name=group==="product" && !showPrivate?"case when not pr.private then pr.name end":label;
      const rows = await c.query(
        `select ${id} as id,${name} as name,count(*)::int as orders,sum(o.total_cents)::text as gross,
        count(*) filter(where o.after_pay)::int as "afterPay",count(*) filter(where not o.after_pay)::int as prepaid,
        count(*) filter(where ${presets.paid})::int as paid,count(*) filter(where ${presets.frustrated})::int as frustrated,
        round(avg(o.total_cents))::int as "ticketCents"
        ${orderJoins} left join affiliates a on a.id=o.affiliate_id left join app_users u on u.id=o.created_by
        where ${f.where} group by ${id},${name} order by ${sorts[sort]} desc,${id} nulls last ${csv?"":`limit 101 offset ${f.bind((page-1)*100)}`}`,
        f.params,
      );
      if(csv){
        const data=toCsv(rows.rows as Record<string,unknown>[],["name","orders","gross","paid","frustrated","afterPay","prepaid","ticketCents"]);
        return reply.type("text/csv; charset=utf-8").header("content-disposition",'attachment; filename="ranking.csv"').send(data);
      }
      return { group, sort, page,more:rows.rows.length>100,rows: rows.rows.slice(0,100) };
    });
  });

  app.get<{ Querystring: Record<string, string> }>("/v1/reports/summary", { preHandler: authenticate }, async (req) => {
    const pid = project(req);
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "reports.read", "dashboard.full", "dashboard.own");
      const f = orderQuery(req.query, pid, can(g, "orders.read_all") ? undefined : req.userId);
      const transit =
        "(select min(e.occurred_at) from order_events e where e.order_id=o.id and e.axis='shipping' and e.to_value='em_transito')";
      const series = await c.query(
        `select (o.created_at at time zone 'America/Sao_Paulo')::date::text as day,
        count(*)::int as orders, sum(o.total_cents)::text as gross,coalesce(sum(o.total_cents) filter(where ${presets.paid}),0)::text as paid
        ${orderJoins} where ${f.where} group by 1 order by 1`,
        f.params,
      );
      const result = await c.query(
        `select count(*)::int as orders,
        ${Object.entries(presets)
          .map(([key, sql]) => `count(*) filter(where ${sql})::int as ${key}`)
          .join(",")},
        count(*) filter(where s.delivered_at>=tr.start)::int as sample,
        avg(extract(epoch from s.delivered_at-tr.start)/86400) filter(where s.delivered_at>=tr.start)::float8 as days,
        now() as "updatedAt" ${orderJoins} cross join lateral(select ${transit} as start) tr where ${f.where}`,
        f.params,
      );
      const byUf=await c.query(`select nullif(upper(c.address->>'uf'),'') as uf,count(*)::int as sample,
        avg(extract(epoch from s.delivered_at-tr.start)/86400)::float8 as days
        ${orderJoins} cross join lateral(select ${transit} as start) tr
        where ${f.where} and s.delivered_at>=tr.start group by 1 order by 1 nulls last`,f.params);
      return { ...(result.rows[0] as Record<string, unknown>), byDay: series.rows, byUf:byUf.rows };
    });
  });

  // Comparativos da referência V2: semana atual × anterior e mês atual × anterior, no mesmo trecho decorrido
  // (ex.: seg 00h → agora × seg 00h → mesmo dia/hora da semana passada). Respeita os demais filtros, não o período.
  app.get<{ Querystring: Record<string, string> }>("/v1/reports/compare", { preHandler: authenticate }, async (req) => {
    const pid = project(req);
    const { from: _from, to: _to, ...rest } = req.query ?? {};
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      const g = await granteeIn(c, req.userId!, pid);
      need(g, "reports.read", "dashboard.full", "dashboard.own");
      const f = orderQuery(rest, pid, can(g, "orders.read_all") ? undefined : req.userId);
      const frustratedAt = "(select min(e.occurred_at) from order_events e where e.order_id=o.id and e.axis='platform' and e.to_value='frustrado')";
      const metrics = (w: string) => `
        count(*) filter (where o.created_at >= ${w}.cs and o.created_at < ${w}.ce)::int as ${w}_orders,
        coalesce(sum(o.total_cents) filter (where o.created_at >= ${w}.cs and o.created_at < ${w}.ce), 0)::bigint as ${w}_gross,
        count(*) filter (where s.paid_at >= ${w}.cs and s.paid_at < ${w}.ce)::int as ${w}_paid,
        coalesce(sum(o.total_cents) filter (where s.paid_at >= ${w}.cs and s.paid_at < ${w}.ce), 0)::bigint as ${w}_paid_value,
        count(*) filter (where o.scheduled_for between (${w}.cs at time zone 'America/Sao_Paulo')::date and (${w}.ce at time zone 'America/Sao_Paulo')::date)::int as ${w}_scheduled,
        count(*) filter (where fr.at >= ${w}.cs and fr.at < ${w}.ce)::int as ${w}_frustrated`;
      const r = (await c.query(
        `with t as (select now() as n, now() at time zone 'America/Sao_Paulo' as l),
         wc as (select (date_trunc('week', t.l) at time zone 'America/Sao_Paulo') as cs, t.n as ce from t),
         wp as (select wc.cs - interval '7 days' as cs, wc.ce - interval '7 days' as ce from wc),
         mc as (select (date_trunc('month', t.l) at time zone 'America/Sao_Paulo') as cs, t.n as ce from t),
         mp as (select (date_trunc('month', t.l) - interval '1 month') at time zone 'America/Sao_Paulo' as cs,
                       least((t.l - interval '1 month') at time zone 'America/Sao_Paulo', date_trunc('month', t.l) at time zone 'America/Sao_Paulo') as ce from t)
         select ${["wc", "wp", "mc", "mp"].map(metrics).join(",")},
                wc.cs as wc_start, wp.cs as wp_start, wp.ce as wp_end, mc.cs as mc_start, mp.cs as mp_start, mp.ce as mp_end
           ${orderJoins} cross join lateral (select ${frustratedAt} as at) fr cross join wc cross join wp cross join mc cross join mp
          where ${f.where}
          group by wc.cs, wp.cs, wp.ce, mc.cs, mp.cs, mp.ce`,
        f.params)).rows[0] as Record<string, unknown> | undefined;
      const pick = (w: string) => ({
        orders: Number(r?.[`${w}_orders`] ?? 0), grossCents: Number(r?.[`${w}_gross`] ?? 0), paid: Number(r?.[`${w}_paid`] ?? 0),
        paidCents: Number(r?.[`${w}_paid_value`] ?? 0), scheduled: Number(r?.[`${w}_scheduled`] ?? 0), frustrated: Number(r?.[`${w}_frustrated`] ?? 0),
      });
      return {
        week: { current: pick("wc"), previous: pick("wp") },
        month: { current: pick("mc"), previous: pick("mp") },
        generatedAt: new Date().toISOString(),
      };
    });
  });

  app.get("/v1/volume", { preHandler: authenticate }, async (req) => {
    const pid = project(req);
    return tx(pool, { userId: req.userId!, projectId: pid }, async (c) => {
      need(await granteeIn(c, req.userId!, pid), "dashboard.full", "orders.read_all", "orders.create", "users.manage");
      const org = ((await c.query("select organization_id from projects where id = $1", [pid])).rows[0] as { organization_id: string }).organization_id;
      return (await c.query("select used, cap, pct, alert, over from app.volume_status($1)", [org])).rows[0];
    });
  });
}
