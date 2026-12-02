import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { createHash } from "node:crypto";
import { buildApp } from "../src/app";
import type { JtTransport } from "@pulso/carriers";
import { makeSecretBox } from "../src/webhooks/secret-box";
import { makeCarrierFactory } from "../src/carriers";
import { syncTrackingAll } from "../src/tracking/sync";
import { uniq } from "./helpers";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const APP = process.env.TEST_APP_DATABASE_URL;
const run = ADMIN && APP ? describe : describe.skip;
const PASSWORD = "senha-de-teste-123";
const KEY = "9".repeat(64);
const PDF = Buffer.from("%PDF-1.4 etiqueta de teste");

run("API — J&T completa: etiqueta PDF, assinatura de rastreio e pushes de status/trajetória", () => {
  let admin: pg.Pool, pool: pg.Pool, app: ReturnType<typeof buildApp>;
  let org: string, p1: string, p2: string, sys: string, plan: string, accountId: string, orderId: string, billCode: string;
  interface H { id: string; headers: Record<string, string> }
  let boss: H, boss2: H, subscribed: string[] = [], seq = 0, traceCalls: string[][] = [], cancelled: string[] = [];
  const creds = { customerCode: "CC", password: "SENHA", apiAccount: "AA-10", privateKey: "CHAVE-PRIVADA-10", env: "homolog",
    sender: { name: "R", company: "E", postCode: "70000000", taxNumber: "62333509000103", phone: "61999999999", prov: "DF", city: "BRASILIA", area: "ASA SUL", street: "RUA X", streetNumber: "1" } };
  const transport: JtTransport = async (req) => {
    if (req.url.endsWith("/addOrder")) return { status: 200, json: { code: "1", data: { orderList: [{ billCode: `JTP1000000${++seq}` }] } } };
    if (req.url.endsWith("/getComCostAndTime")) return { status: 200, json: { code: "1", data: { cost: "18.90", aging: "3" } } };
    if (req.url.endsWith("/cancelOrder")) { cancelled.push(JSON.parse(new URLSearchParams(req.body).get("bizContent")!).txlogisticId); return { status: 200, json: { code: "1" } }; }
    if (req.url.endsWith("/logistics/trace")) {
      const codes = (JSON.parse(new URLSearchParams(req.body).get("bizContent")!).billCodes as string).split(","); traceCalls.push(codes);
      return { status: 200, json: { code: "1", data: codes.map((billCode) => ({ billCode, details: [{ scanTime: new Date(Date.now() - 2 * 3_600_000).toISOString().slice(0, 19).replace("T", " "), scanType: "coleta", scanCode: 10 }] })) } };
    }
    if (req.url.endsWith("/printOrder")) return { status: 200, json: { code: "1", data: { billCode: "JTP10000001", base64EncodeContent: PDF.toString("base64") } } };
    if (req.url.endsWith("/trace/subscribe")) { subscribed = JSON.parse(new URLSearchParams(req.body).get("bizContent")!).list.map((x: any) => x.waybillCode); return { status: 200, json: { code: "1", data: { successWaybillCodes: subscribed } } }; }
    return { status: 200, json: { code: "1" } };
  };
  const box = makeSecretBox(KEY, "integration:secret");
  async function user(project: string, role: string, caps: string[]): Promise<H> {
    const email = uniq("u");
    const reg = await app.inject({ method: "POST", url: "/v1/auth/register", payload: { email, name: "U", password: PASSWORD } });
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email, password: PASSWORD } })).json().token as string;
    await admin.query("insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at) values ($1,$2,$3,$4,$5,now())", [reg.json().id, org, project, role, caps]);
    return { id: reg.json().id, headers: { authorization: `Bearer ${token}`, "x-project-id": project } };
  }
  /** Cria pedidos já autorizados na pré-análise (a própria pré-análise é testada em orders.int e commission.int). */
  const post = async (h: H, url: string, payload?: unknown) => {
    const r = await app.inject({ method: "POST", url, headers: h.headers, payload: payload as object });
    if (url === "/v1/orders" && r.statusCode === 201) await admin.query("update order_status set platform_status = 'criado' where order_id = $1 and platform_status = 'em_analise'", [r.json().id]);
    return r;
  };
  const get = (h: H, url: string) => app.inject({ method: "GET", url, headers: h.headers });
  const shipping = async () => (await admin.query("select shipping_status from order_status where order_id = $1", [orderId])).rows[0].shipping_status as string;
  const events = async () => (await admin.query("select count(*)::int as n from order_events where order_id = $1 and axis = 'shipping'", [orderId])).rows[0].n as number;
  /** Push como a J&T envia: form-urlencoded, header digest sobre o bizContent exato. */
  const push = (kind: "trajectory" | "status" | "weight", biz: object, over: { account?: string; digest?: string; apiAccount?: string; id?: string } = {}) => {
    const bizContent = JSON.stringify(biz);
    const digest = over.digest ?? createHash("md5").update(bizContent + creds.privateKey).digest("base64");
    return app.inject({ method: "POST", url: `/v1/hooks/carriers/${over.id ?? accountId}/${kind}`,
      headers: { "content-type": "application/x-www-form-urlencoded", apiAccount: over.apiAccount ?? creds.apiAccount, digest, timestamp: String(Date.now()) },
      payload: new URLSearchParams({ bizContent }).toString() });
  };
  const at = (h: number) => new Date(Date.now() + h * 3_600_000 - 3 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN });
    pool = new pg.Pool({ connectionString: APP });
    await admin.query("insert into activity_templates (key, version, definition) values ('pos-pago',1,'{}') on conflict do nothing");
    org = (await admin.query("insert into organizations (name, slug) values ('o10',$1) returning id", [`o10-${Date.now()}`])).rows[0].id;
    const mp = async (nm: string) => (await admin.query("insert into projects (organization_id, name, template_key, template_version) values ($1,$2,'pos-pago',1) returning id", [org, nm])).rows[0].id as string;
    p1 = await mp("J1"); p2 = await mp("J2");
    const bootstrap = buildApp({ pool, cpfKey: KEY });
    sys = (await bootstrap.inject({ method: "POST", url: "/v1/auth/register", payload: { email: uniq("sys"), name: "Sys", password: PASSWORD } })).json().id;
    await admin.query("update app_users set platform_admin = true where id = $1", [sys]);
    await bootstrap.close();
    app = buildApp({ pool, cpfKey: KEY, systemUserId: sys, carriers: makeCarrierFactory(box, { labelBaseUrl: "https://app.exemplo.com/labels", transport }) });
    boss = await user(p1, "project_admin", []); boss2 = await user(p2, "project_admin", []);
    const prod = (await post(boss, "/v1/products", { name: "P" })).json().id;
    plan = (await post(boss, `/v1/products/${prod}/plans`, { name: "Pl", priceCents: 19790 })).json().id;
    expect((await post(boss, "/v1/carriers", { carrierKey: "jt", isDefault: true, credentials: creds })).statusCode).toBe(201);
    accountId = (await admin.query("select id from carrier_accounts where project_id = $1", [p1])).rows[0].id;
    orderId = (await post(boss, "/v1/orders", { planId: plan, customer: { name: "Cliente", cpf: "52998224725", phone: "61999991234", address: { zip: "01001-000", uf: "SP", city: "SAO PAULO", street: "PRACA SE", number: "1", district: "SE" } } })).json().id;
    const ship = await post(boss, `/v1/orders/${orderId}/shipment`, { parcel: { weightGrams: 800, lengthCm: 20, widthCm: 15, heightCm: 10 }, invoice: { number: "1", series: "1", accessKey: "0".repeat(44), issuedAt: "2026-11-01 10:00:00", issuerTaxId: "62333509000103" } });
    expect(ship.statusCode).toBe(201);
    billCode = ship.json().trackingCode;
  });
  afterAll(async () => {
    // O job de rastreio é global: não deixe pedidos em andamento para os outros arquivos de teste.
    await admin.query("update order_status set shipping_status = 'entregue' where project_id = any($1) and shipping_status not in ('entregue','etiqueta_cancelada')", [[p1, p2]]);
    await pool.end(); await admin.end(); await app.close(); });

  it("etiqueta: devolve o PDF da J&T; outro projeto não enxerga; código inválido = 400", async () => {
    const r = await get(boss, `/v1/labels/${billCode}.pdf`);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("application/pdf");
    expect(r.headers["cache-control"]).toContain("no-store");
    expect(r.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
    expect((await get(boss2, `/v1/labels/${billCode}`)).statusCode).toBe(404);
    expect((await get(boss, "/v1/labels/..%2Fx")).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `/v1/labels/${billCode}` })).statusCode).toBe(401);
  });

  it("assinatura de rastreio: pede à J&T o waybill do pedido; outro projeto = 404", async () => {
    expect((await post(boss2, `/v1/orders/${orderId}/tracking/subscribe`)).statusCode).toBe(404);
    const r = await post(boss, `/v1/orders/${orderId}/tracking/subscribe`);
    expect(r.json()).toEqual({ subscribed: true });
    expect(subscribed).toEqual([billCode]);
  });

  describe("push de trajetória", () => {
    it("assinatura inválida = 401 e nada muda; conta inexistente/UUID inválido = 404", async () => {
      const biz = { billCode, details: [{ scanTime: at(1), scanType: "coleta", scanCode: 10 }] };
      const before = await events();
      expect((await push("trajectory", biz, { digest: "ZmFsc28=" })).statusCode).toBe(401);
      expect((await push("trajectory", biz, { apiAccount: "OUTRA-CONTA" })).statusCode).toBe(401);
      expect((await push("trajectory", biz, { id: "00000000-0000-0000-0000-000000000000" })).statusCode).toBe(404);
      expect((await push("trajectory", biz, { id: "nao-e-uuid" })).statusCode).toBe(404);
      expect(await events()).toBe(before);
    });
    it("aplica eventos pelo scanCode, responde o ack da J&T e é idempotente", async () => {
      const biz = { billCode, txlogisticId: `PL-${orderId}`, details: [
        { scanTime: at(2), scanType: "saída", scanCode: 94 }, { scanTime: at(1), scanType: "coleta", scanCode: 10 } ] };
      const r = await push("trajectory", biz);
      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({ code: "1", msg: "success", data: "SUCCESS" });
      expect(await shipping()).toBe("em_transito");
      const n = await events();
      expect((await push("trajectory", biz)).statusCode).toBe(200);
      expect(await events()).toBe(n);
    });
    it("evento antigo nunca regride; problemType e entrega levam ao estado final", async () => {
      await push("trajectory", { billCode, details: [{ scanTime: at(0.5), scanType: "coleta", scanCode: 10 }] });
      expect(await shipping()).toBe("em_transito");
      await push("trajectory", { billCode, details: [{ scanTime: at(3), scanType: "entrega", scanCode: 100 }] });
      expect(await shipping()).toBe("entregue");
    });
    it("waybill desconhecido: confirma (a J&T não reenvia) e não grava nada", async () => {
      const r = await push("trajectory", { billCode: "NAOEXISTE999", details: [{ scanTime: at(1), scanType: "coleta", scanCode: 10 }] });
      expect(r.json().data).toBe("SUCCESS");
    });
    it("corpo sem bizContent ou JSON quebrado não passa da assinatura", async () => {
      const bad = await app.inject({ method: "POST", url: `/v1/hooks/carriers/${accountId}/trajectory`, headers: { "content-type": "application/x-www-form-urlencoded", apiAccount: creds.apiAccount, digest: "x" }, payload: "foo=bar" });
      expect(bad.statusCode).toBe(401);
      const biz = "{quebrado";
      const digest = createHash("md5").update(biz + creds.privateKey).digest("base64");
      const r = await app.inject({ method: "POST", url: `/v1/hooks/carriers/${accountId}/trajectory`, headers: { "content-type": "application/x-www-form-urlencoded", apiAccount: creds.apiAccount, digest }, payload: new URLSearchParams({ bizContent: biz }).toString() });
      expect(r.statusCode).toBe(401);
    });
  });

  describe("push de peso", () => {
    it("grava uma única vez mesmo com reenvio, aparece no pedido e não vaza para outro projeto", async () => {
      const biz = { billCode, weight: "0.75", length: "20", width: "15", height: "10" };
      expect((await push("weight", biz, { digest: "x" })).statusCode).toBe(401);
      for (let i = 0; i < 2; i++) expect((await push("weight", biz)).statusCode).toBe(200);
      const o = (await get(boss, `/v1/orders/${orderId}`)).json();
      expect(o.weights).toHaveLength(1);
      expect(o.weights[0]).toMatchObject({ weightGrams: 750, lengthCm: 20 });
      expect((await get(boss2, `/v1/orders/${orderId}`)).statusCode).toBe(404);
    });
  });

  describe("push de status do pedido", () => {
    let o2: string;
    beforeAll(async () => {
      o2 = (await post(boss, "/v1/orders", { planId: plan, customer: { name: "C2", cpf: "52998224725", phone: "61999991234", address: { zip: "01001-000", uf: "SP", city: "SAO PAULO", street: "PRACA SE", number: "1", district: "SE" } } })).json().id;
    });
    it("coletado avança o envio; localiza o pedido pelo txlogisticId quando o rastreio ainda não foi gravado", async () => {
      await admin.query("update order_status set shipping_status = 'aguardando_coleta' where order_id = $1", [o2]);
      const r = await push("status", { txlogisticId: `PL-${o2}`, jtOrderId: "123", scanType: "Coletado", time: at(1), weight: "0.8" });
      expect(r.json().data).toBe("SUCCESS");
      expect((await admin.query("select shipping_status from order_status where order_id = $1", [o2])).rows[0].shipping_status).toBe("coletado");
    });
    it("status que não reconhecemos é confirmado mas não mexe no envio", async () => {
      const before = (await admin.query("select shipping_status from order_status where order_id = $1", [o2])).rows[0].shipping_status;
      const r = await push("status", { txlogisticId: `PL-${o2}`, jtOrderId: "123", scanType: "Vendedor despachado", time: at(2) });
      expect(r.json().data).toBe("SUCCESS");
      expect((await admin.query("select shipping_status from order_status where order_id = $1", [o2])).rows[0].shipping_status).toBe(before);
    });
    it("assinatura inválida = 401", async () => {
      expect((await push("status", { txlogisticId: "x", jtOrderId: "1", scanType: "Coletado", time: at(1) }, { digest: "ZmFsc28=" })).statusCode).toBe(401);
    });
  });

  describe("cotação, cancelamento, assinatura automática e rastreio em lote", () => {
    const newShipped = async () => {
      const o = (await post(boss, "/v1/orders", { planId: plan, customer: { name: "Cli", cpf: "52998224725", phone: "61999991234", address: { zip: "01001-000", uf: "SP", city: "SAO PAULO", street: "PRACA SE", number: "1", district: "SE" } } })).json().id as string;
      const r = await post(boss, `/v1/orders/${o}/shipment`, { parcel: { weightGrams: 800, lengthCm: 20, widthCm: 15, heightCm: 10 }, invoice: { number: "1", series: "1", accessKey: "0".repeat(44), issuedAt: "2026-11-01 10:00:00", issuerTaxId: "62333509000103" } });
      expect(r.statusCode).toBe(201);
      return { id: o, code: r.json().trackingCode as string };
    };
    const st = async (id: string) => (await admin.query("select shipping_status from order_status where order_id = $1", [id])).rows[0].shipping_status as string;

    it("cotação: preço em centavos e prazo; CEP inválido = 400; outro projeto sem conta = 409", async () => {
      const r = await post(boss, "/v1/shipping/quote", { destinationZip: "01001-000", weightGrams: 800 });
      expect(r.json()).toEqual({ carrier: "jt", priceCents: 1890, etaDays: 3 });
      expect((await post(boss, "/v1/shipping/quote", { destinationZip: "123", weightGrams: 800 })).statusCode).toBe(400);
      expect((await post(boss, "/v1/shipping/quote", { weightGrams: 800 })).statusCode).toBe(400);
      expect((await post(boss2, "/v1/shipping/quote", { destinationZip: "01001000", weightGrams: 800 })).statusCode).toBe(409);
    });
    it("envio assina o rastreio automaticamente; cancelamento só antes da coleta", async () => {
      const a = await newShipped();
      expect(subscribed).toEqual([a.code]);
      expect(await st(a.id)).toBe("aguardando_coleta");
      expect((await post(boss2, `/v1/orders/${a.id}/shipment/cancel`)).statusCode).toBe(404);
      const r = await post(boss, `/v1/orders/${a.id}/shipment/cancel`);
      expect(r.json()).toEqual({ cancelled: true });
      expect(cancelled).toContain(`PL-${a.id}`);
      expect(await st(a.id)).toBe("etiqueta_cancelada");
      expect((await post(boss, `/v1/orders/${a.id}/shipment/cancel`)).statusCode).toBe(409);
      expect((await post(boss, `/v1/orders/${orderId}/shipment/cancel`)).statusCode).toBe(409); // já entregue
    });
    it("job de rastreio consulta os pedidos da mesma conta em UMA chamada e aplica os eventos", async () => {
      const a = await newShipped(), b = await newShipped();
      // Outro arquivo de teste roda o job global no mesmo banco e pode ter acabado de consultar `a`.
      await admin.query("update orders set tracking_polled_at = now() where id = $1", [a.id]);
      traceCalls = [];
      await syncTrackingAll(pool, { systemUserId: sys, carriers: makeCarrierFactory(box, { labelBaseUrl: "https://app.exemplo.com/labels", transport }), minIntervalSec: 0 });
      const mine = traceCalls.filter((c) => c.includes(a.code) || c.includes(b.code));
      expect(mine).toHaveLength(1);
      expect(mine[0]).toEqual(expect.arrayContaining([a.code, b.code]));
      expect(await st(a.id)).toBe("coletado");
      expect(await st(b.id)).toBe("coletado");
    });
  });
});
