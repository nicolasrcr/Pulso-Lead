import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { buildApp } from "../src/app";
import { PRESETS } from "@pulso/domain";
import { uniq } from "./helpers";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const APP = process.env.TEST_APP_DATABASE_URL;
const run = ADMIN && APP ? describe : describe.skip;
const PASSWORD = "senha-de-teste-123";
let n = 0;

run("API — KPIs de CRM (origem, ciclo, pipeline, leads, satisfação, retenção)", () => {
  let admin: pg.Pool, pool: pg.Pool, app: ReturnType<typeof buildApp>;
  let org: string, orgB: string, p1: string, pb: string;
  interface H { id: string; headers: Record<string, string> }
  let boss: H, op: H, bossB: H;
  let o1: string, o2: string, o3: string, a1: string, a2: string;

  async function user(o: string, project: string, role: string, caps: string[]): Promise<H> {
    const email = uniq("k");
    const reg = await app.inject({ method: "POST", url: "/v1/auth/register", payload: { email, name: "U", password: PASSWORD } });
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email, password: PASSWORD } })).json().token as string;
    await admin.query("insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at) values ($1,$2,$3,$4,$5,now())", [reg.json().id, o, project, role, caps]);
    return { id: reg.json().id, headers: { authorization: `Bearer ${token}`, "x-project-id": project } };
  }
  const post = (h: H, url: string, payload?: unknown) => app.inject({ method: "POST", url, headers: h.headers, payload: payload as object });
  const patch = (h: H, url: string, payload?: unknown) => app.inject({ method: "PATCH", url, headers: h.headers, payload: payload as object });
  const get = (h: H, url: string) => app.inject({ method: "GET", url, headers: h.headers });
  const refresh = async () => { expect((await post(boss, "/v1/dashboard/refresh")).statusCode).toBe(200); return (await get(boss, "/v1/dashboard")).json(); };

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN });
    pool = new pg.Pool({ connectionString: APP });
    app = buildApp({ pool, cpfKey: "f".repeat(64) });
    await admin.query("insert into activity_templates (key, version, definition) values ('pos-pago',1,'{}') on conflict do nothing");
    const mkOrg = async (nm: string) => (await admin.query("insert into organizations (name, slug) values ($1,$2) returning id", [nm, `${nm}-${Date.now()}-${n++}`])).rows[0].id as string;
    const mkProj = async (o: string, nm: string) => (await admin.query("insert into projects (organization_id, name, template_key, template_version) values ($1,$2,'pos-pago',1) returning id", [o, nm])).rows[0].id as string;
    org = await mkOrg("kp"); orgB = await mkOrg("kb");
    p1 = await mkProj(org, "KPI 1"); pb = await mkProj(orgB, "KPI B");
    boss = await user(org, p1, "project_admin", []);
    op = await user(org, p1, "operator", PRESETS.mentorado_atendente!);
    bossB = await user(orgB, pb, "project_admin", []);
    const prod = (await post(boss, "/v1/products", { name: "K" })).json().id;
    const plan = (await post(boss, `/v1/products/${prod}/plans`, { name: "K", priceCents: 10000 })).json().id;
    a1 = (await post(boss, "/v1/affiliates", { name: "A1" })).json().id;
    a2 = (await post(boss, "/v1/affiliates", { name: "A2" })).json().id;
    const mk = async (aff: string) => (await post(op, "/v1/orders", { planId: plan, affiliateId: aff, customer: { name: "C", address: { uf: "sp" } } })).json().id as string;
    o1 = await mk(a1); o2 = await mk(a1); o3 = await mk(a2);
    await post(boss, `/v1/orders/${o1}/transition`, { axis: "payment", from: "sem_status", to: "pendente" });
    await post(boss, `/v1/orders/${o1}/transition`, { axis: "payment", from: "pendente", to: "pago" });
    // o status de envio vem da transportadora (a API recusa), então o teste marca a entrega direto no banco
    await admin.query("update order_status set shipping_status = 'entregue', delivered_at = now() where order_id = $1", [o1]);
    await admin.query("update orders set source = 'payt' where id = $1", [o1]);
  });
  afterAll(async () => { await pool.end(); await admin.end(); await app.close(); });

  it("expõe ticket médio, pipeline, ciclo e origem dos pedidos", async () => {
    const d = await refresh();
    expect(d.total.kpis).toMatchObject({ ticketCents: 10000, paidTicketCents: 10000, pipelineOrders: 2, pipelineCents: 20000 });
    expect(d.total.kpis.cycleDaysX10).toBe(0); // entregue no mesmo dia
    const src = Object.fromEntries(d.bySource.map((s: { source: string; orders: number }) => [s.source, s.orders]));
    expect(src).toEqual({ manual: 2, payt: 1 });
    expect(d.bySource[0].source).toBe("manual"); // ordenado por pedidos
  });

  it("produtividade: pago por afiliado ativo; sem período anterior não há retenção", async () => {
    const d = await get(boss, "/v1/dashboard").then((r) => r.json());
    expect(d.affiliates).toMatchObject({ active: 2, paidPerAffiliateCents: 5000 });
    expect(d.affiliates.retention).toMatchObject({ previous: 0, retained: 0, churned: 0, newcomers: 2, retentionBps: 0 });
  });

  it("satisfação: só pedido entregue, nota 0-10, upsert e NPS no painel", async () => {
    expect((await post(boss, `/v1/orders/${o2}/satisfaction`, { score: 9 })).statusCode).toBe(409); // não entregue
    expect((await post(boss, `/v1/orders/${o1}/satisfaction`, { score: 11 })).statusCode).toBe(400);
    expect((await post(boss, `/v1/orders/${o1}/satisfaction`, { score: 5.5 })).statusCode).toBe(400);
    expect((await post(boss, `/v1/orders/${o1}/satisfaction`, { score: 7, comment: "x".repeat(501) })).statusCode).toBe(400);
    expect((await post(op, `/v1/orders/${o1}/satisfaction`, { score: 9 })).statusCode).toBe(403); // sem orders.edit/read_all
    const ok = await post(boss, `/v1/orders/${o1}/satisfaction`, { score: 10, comment: "ótimo" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ orderId: o1, score: 10, comment: "ótimo" });
    expect((await refresh()).satisfaction).toEqual({ responses: 1, promoters: 1, passives: 0, detractors: 0, nps: 100 });
    expect((await post(boss, `/v1/orders/${o1}/satisfaction`, { score: 6 })).statusCode).toBe(200); // reenvio atualiza
    expect((await get(boss, "/v1/dashboard").then((r) => r.json())).satisfaction).toMatchObject({ responses: 1, detractors: 1, nps: -100 });
    expect((await get(boss, `/v1/orders/${o1}/satisfaction`)).json()).toMatchObject({ score: 6 });
    expect((await post(bossB, `/v1/orders/${o1}/satisfaction`, { score: 9 })).statusCode).toBe(404); // outro projeto
  });

  it("leads: cria com telefone mascarado, valida e acompanha o funil", async () => {
    const bad = await post(op, "/v1/leads", { name: "", source: "site" });
    expect(bad.statusCode).toBe(400);
    expect((await post(op, "/v1/leads", { name: "Sem origem válida", source: "Origem Com Espaço!" })).statusCode).toBe(400);
    expect((await post(op, "/v1/leads", { name: "Afiliado fantasma", affiliateId: "00000000-0000-0000-0000-000000000009" })).statusCode).toBe(400);
    const l1 = await post(op, "/v1/leads", { name: "Lead Um", phone: "(11) 99999-0000", source: "WhatsApp", affiliateId: a1 });
    expect(l1.statusCode).toBe(201);
    expect(l1.json()).toMatchObject({ name: "Lead Um", source: "whatsapp", status: "novo", firstContactAt: null });
    expect(l1.json().phone).not.toContain("99999-0000");
    expect(l1.json().phone).not.toMatch(/99999\d{4}/);
    const l2 = (await post(op, "/v1/leads", { name: "Lead Dois", source: "site" })).json();
    const id1 = l1.json().id as string;

    expect((await patch(op, `/v1/leads/${id1}`, { status: "quase" })).statusCode).toBe(400);
    const c = await patch(op, `/v1/leads/${id1}`, { status: "contatado" });
    expect(c.statusCode).toBe(200);
    expect(c.json().firstContactAt).not.toBeNull();
    const conv = await patch(op, `/v1/leads/${id1}`, { status: "convertido", orderId: o2 });
    expect(conv.json()).toMatchObject({ status: "convertido", orderId: o2 });
    expect((await patch(op, `/v1/leads/${l2.id}`, { orderId: "00000000-0000-0000-0000-000000000009" })).statusCode).toBe(400);

    const list = (await get(op, "/v1/leads")).json();
    expect(list.items.map((l: { name: string }) => l.name).sort()).toEqual(["Lead Dois", "Lead Um"]);
    expect(JSON.stringify(list)).not.toMatch(/99999\d{4}/);
    expect((await get(op, "/v1/leads?status=convertido")).json().items).toHaveLength(1);
    expect((await get(bossB, "/v1/leads")).json().items).toHaveLength(0); // isolamento
    expect((await patch(bossB, `/v1/leads/${id1}`, { status: "perdido" })).statusCode).toBe(404);

    const d = await get(boss, "/v1/dashboard").then((r) => r.json());
    expect(d.leads).toMatchObject({ total: 2, converted: 1, contacted: 1, conversionBps: 5000 });
    expect(Object.fromEntries(d.leads.bySource.map((s: { source: string; total: number }) => [s.source, s.total]))).toEqual({ whatsapp: 1, site: 1 });
  });

  it("retenção e churn de afiliados comparam o período com o anterior", async () => {
    // A2 vendeu só no período anterior (há 40 dias); A1 continua ativo.
    await admin.query("update orders set created_at = now() - interval '40 days' where id = $1", [o3]);
    const d = await refresh();
    expect(d.affiliates.active).toBe(1);
    expect(d.affiliates.retention).toMatchObject({ previous: 1, retained: 0, churned: 1, newcomers: 1, churnBps: 10000, retentionBps: 0 });
  });

  it("quem não tem dashboard.full não vê os KPIs", async () => {
    expect((await get(op, "/v1/dashboard")).statusCode).toBe(403);
  });
});
