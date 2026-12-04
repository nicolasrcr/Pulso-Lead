import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { buildApp } from "../src/app";
import { uniq } from "./helpers";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const APP = process.env.TEST_APP_DATABASE_URL;
const run = ADMIN && APP ? describe : describe.skip;
const PASSWORD = "senha-de-teste-123";

run("API — comparativos semana × semana e mês × mês (GET /v1/reports/compare)", () => {
  let admin: pg.Pool, pool: pg.Pool, app: ReturnType<typeof buildApp>;
  let org: string, proj: string, plan: string, h: Record<string, string>, own: Record<string, string>;

  async function user(role: string, caps: string[]) {
    const email = uniq("cmp");
    const id = (await app.inject({ method: "POST", url: "/v1/auth/register", payload: { email, name: "U", password: PASSWORD } })).json().id as string;
    await admin.query("insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at) values ($1,$2,$3,$4,$5,now())", [id, org, role === "org_admin" ? null : proj, role, caps]);
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email, password: PASSWORD } })).json().token as string;
    return { authorization: `Bearer ${token}`, "x-project-id": proj };
  }
  /** Cria o pedido pela API e ajusta datas pelo admin (simula histórico). */
  async function order(createdAgo: string, opts: { paidAgo?: string; scheduled?: string; frustratedAgo?: string } = {}) {
    const id = (await app.inject({ method: "POST", url: "/v1/orders", headers: h, payload: { planId: plan, customer: { name: "C" } } })).json().id as string;
    await admin.query(`update orders set created_at = now() - $2::interval, scheduled_for = $3::date where id = $1`, [id, createdAgo, opts.scheduled ?? null]);
    if (opts.paidAgo) await admin.query(`update order_status set payment_status = 'pago', paid_at = now() - $2::interval where order_id = $1`, [id, opts.paidAgo]);
    if (opts.frustratedAgo) await admin.query(`insert into order_events (organization_id, project_id, order_id, axis, from_value, to_value, occurred_at)
      select organization_id, project_id, id, 'platform', 'cobrado', 'frustrado', now() - $2::interval from orders where id = $1`, [id, opts.frustratedAgo]);
    return id;
  }

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN });
    pool = new pg.Pool({ connectionString: APP });
    app = buildApp({ pool, cpfKey: "d".repeat(64) });
    await admin.query("insert into activity_templates (key, version, definition) values ('pos-pago',1,'{}') on conflict do nothing");
    org = (await admin.query("insert into organizations (name, slug) values ('CMP', $1) returning id", [uniq("org")])).rows[0].id;
    proj = (await admin.query("insert into projects (organization_id, name, template_key, template_version) values ($1,'P','pos-pago',1) returning id", [org])).rows[0].id;
    const prod = (await admin.query("insert into products (organization_id, project_id, name) values ($1,$2,'Prod') returning id", [org, proj])).rows[0].id;
    plan = (await admin.query("insert into product_plans (organization_id, project_id, product_id, name, price_cents) values ($1,$2,$3,'Plano',1000) returning id", [org, proj, prod])).rows[0].id;
    h = await user("org_admin", []);
    own = await user("operator", ["dashboard.own", "orders.create"]);
    const today = (await admin.query("select (now() at time zone 'America/Sao_Paulo')::date::text as d")).rows[0].d as string;
    await order("1 minute", { paidAgo: "30 seconds", scheduled: today, frustratedAgo: "10 seconds" });
    await order("2 minutes");
    await order("7 days 5 minutes", { paidAgo: "7 days 1 minute" }); // mesma hora da semana passada (um pouco antes)
    await order("1 mon 5 minutes");                                      // mesmo momento do mês passado
  });
  afterAll(async () => { await app.close(); await pool.end(); await admin.end(); });

  it("conta vendas, valor, pagamentos, agendamentos e frustrações em cada janela", async () => {
    const r = (await app.inject({ method: "GET", url: "/v1/reports/compare", headers: h })).json();
    expect(r.week.current).toMatchObject({ orders: 2, grossCents: 2000, paid: 1, paidCents: 1000, scheduled: 1, frustrated: 1 });
    expect(r.week.previous).toMatchObject({ orders: 1, paid: 1 });
    expect(r.month.current.orders).toBeGreaterThanOrEqual(2);
    expect(r.month.previous.orders).toBeGreaterThanOrEqual(1);
  });
  it("ignora o período mas respeita os demais filtros e o escopo do usuário", async () => {
    const all = (await app.inject({ method: "GET", url: "/v1/reports/compare?from=2020-01-01&to=2020-01-02", headers: h })).json();
    expect(all.week.current.orders).toBe(2);
    expect((await app.inject({ method: "GET", url: "/v1/reports/compare?operation=affiliate", headers: h })).json().week.current.orders).toBe(0);
    expect((await app.inject({ method: "GET", url: "/v1/reports/compare", headers: own })).json().week.current.orders).toBe(0);
  });
});
