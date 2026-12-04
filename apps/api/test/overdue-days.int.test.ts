import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { buildApp } from "../src/app";
import { uniq } from "./helpers";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const APP = process.env.TEST_APP_DATABASE_URL;
const run = ADMIN && APP ? describe : describe.skip;
const PASSWORD = "senha-de-teste-123";

run("API — prazo para frustração por projeto (PUT /v1/projects/:id/overdue-days)", () => {
  let admin: pg.Pool, pool: pg.Pool, app: ReturnType<typeof buildApp>;
  let org: string, proj: string, boss: Record<string, string>, op: Record<string, string>;

  async function user(role: string) {
    const email = uniq("od");
    const id = (await app.inject({ method: "POST", url: "/v1/auth/register", payload: { email, name: "U", password: PASSWORD } })).json().id as string;
    await admin.query("insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at) values ($1,$2,$3,$4,'{orders.status.all}',now())", [id, org, role === "org_admin" ? null : proj, role]);
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email, password: PASSWORD } })).json().token as string;
    return { authorization: `Bearer ${token}`, "x-project-id": proj };
  }
  const put = (h: Record<string, string>, days: unknown) => app.inject({ method: "PUT", url: `/v1/projects/${proj}/overdue-days`, headers: h, payload: { days } });

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN });
    pool = new pg.Pool({ connectionString: APP });
    app = buildApp({ pool, cpfKey: "d".repeat(64) });
    await admin.query("insert into activity_templates (key, version, definition) values ('pos-pago',1,'{}') on conflict do nothing");
    org = (await admin.query("insert into organizations (name, slug) values ('OD', $1) returning id", [uniq("org")])).rows[0].id;
    proj = (await admin.query("insert into projects (organization_id, name, template_key, template_version) values ($1,'P','pos-pago',1) returning id", [org])).rows[0].id;
    boss = await user("org_admin");
    op = await user("operator");
  });
  afterAll(async () => { await app.close(); await pool.end(); await admin.end(); });

  it("admin altera e o /v1/me reflete; operador não altera; valida 1..180", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: boss })).json().projects.find((p: { id: string }) => p.id === proj).overdueDays).toBe(15);
    expect((await put(boss, 7)).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: boss })).json().projects.find((p: { id: string }) => p.id === proj).overdueDays).toBe(7);
    expect((await put(op, 5)).statusCode).toBe(403);
    for (const bad of [0, 181, 2.5, "10"]) expect((await put(boss, bad)).json()).toEqual({ error: "invalid_days" });
  });
});
