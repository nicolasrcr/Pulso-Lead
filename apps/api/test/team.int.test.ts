import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { buildApp } from "../src/app";
import { uniq } from "./helpers";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const APP = process.env.TEST_APP_DATABASE_URL;
const run = ADMIN && APP ? describe : describe.skip;
const PASSWORD = "senha-de-teste-123";

run("API — admin cria a equipe (POST /v1/team)", () => {
  let admin: pg.Pool, pool: pg.Pool, app: ReturnType<typeof buildApp>;
  let org: string, proj: string;
  const h: Record<string, Record<string, string>> = {};

  async function login(email: string) {
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email, password: PASSWORD } })).json().token as string;
    return { authorization: `Bearer ${token}`, "x-project-id": proj };
  }
  async function user(role: string | null, caps: string[] = []) {
    const email = uniq("t");
    const id = (await app.inject({ method: "POST", url: "/v1/auth/register", payload: { email, name: "U", password: PASSWORD } })).json().id as string;
    if (role) await admin.query("insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at) values ($1,$2,$3,$4,$5,now())",
      [id, org, role === "org_admin" ? null : proj, role, caps]);
    return { email, headers: await login(email) };
  }
  const team = (headers: Record<string, string>, payload: object) => app.inject({ method: "POST", url: "/v1/team", headers, payload });

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN });
    pool = new pg.Pool({ connectionString: APP });
    app = buildApp({ pool, cpfKey: "d".repeat(64) });
    await admin.query("insert into activity_templates (key, version, definition) values ('pos-pago',1,'{}') on conflict do nothing");
    org = (await admin.query("insert into organizations (name, slug) values ('Equipe', $1) returning id", [uniq("org")])).rows[0].id;
    proj = (await admin.query("insert into projects (organization_id, name, template_key, template_version) values ($1,'P','pos-pago',1) returning id", [org])).rows[0].id;
    h.org = (await user("org_admin")).headers;
    h.proj = (await user("project_admin")).headers;
    h.op = (await user("operator", ["orders.create"])).headers;
  });
  afterAll(async () => { await app.close(); await pool.end(); await admin.end(); });

  it("org_admin cria operador com preset e ele já entra com acesso", async () => {
    const email = uniq("novo");
    const r = await team(h.org!, { email, name: "Ana", password: PASSWORD, role: "operator", preset: "cobranca" });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ createdUser: true });
    const me = (await app.inject({ method: "GET", url: "/v1/me", headers: await login(email) })).json();
    expect(me.memberships[0]).toMatchObject({ role: "operator", status: "approved" });
    expect(me.memberships[0].capabilities).toContain("billing.status");
  });
  it("org_admin concede qualquer papel, inclusive administração", async () => {
    for (const role of ["project_admin", "org_admin", "affiliate"]) {
      expect((await team(h.org!, { email: uniq(role), name: role, password: PASSWORD, role })).statusCode).toBe(201);
    }
  });
  it("project_admin cria operador, mas não administrador", async () => {
    expect((await team(h.proj!, { email: uniq("op"), name: "Op", password: PASSWORD, role: "operator", capabilities: ["orders.create"] })).statusCode).toBe(201);
    expect((await team(h.proj!, { email: uniq("pa"), name: "PA", password: PASSWORD, role: "project_admin" })).statusCode).toBe(403);
  });
  it("operador não cria ninguém", async () => {
    expect((await team(h.op!, { email: uniq("x"), name: "X", password: PASSWORD, role: "operator" })).statusCode).toBe(403);
  });
  it("valida a entrada", async () => {
    expect((await team(h.org!, { email: "ruim", name: "X", password: PASSWORD, role: "operator" })).json()).toEqual({ error: "invalid_email" });
    expect((await team(h.org!, { email: uniq("w"), name: "X", password: "curta", role: "operator" })).json()).toEqual({ error: "weak_password" });
    expect((await team(h.org!, { email: uniq("r"), name: "X", password: PASSWORD, role: "dono" })).json()).toEqual({ error: "invalid_role" });
    expect((await team(h.org!, { email: uniq("c"), name: "X", password: PASSWORD, role: "operator", capabilities: ["tudo"] })).json()).toEqual({ error: "unknown_capability" });
    expect((await team(h.org!, { email: uniq("s"), name: "X", role: "operator" })).statusCode).toBe(400);
  });
  it("e-mail já cadastrado: só ganha o vínculo, a senha não muda", async () => {
    const u = await user(null);
    const r = await team(h.org!, { email: u.email, name: "Outro", password: "outra-senha-qualquer", role: "operator" });
    expect(r.statusCode).toBe(201);
    expect(r.json().createdUser).toBe(false);
    expect((await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: u.email, password: PASSWORD } })).statusCode).toBe(200);
  });
});
