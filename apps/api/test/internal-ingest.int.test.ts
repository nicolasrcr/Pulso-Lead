import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { buildApp } from "../src/app";
import { makeSecretBox } from "../src/webhooks/secret-box";
import { uniq } from "./helpers";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const APP = process.env.TEST_APP_DATABASE_URL;
const run = ADMIN && APP ? describe : describe.skip;
const KEY = "6".repeat(64), TOKEN = "t".repeat(40), SECRET = "segredo-do-conector";

run("API — rotas internas do webhook-ingest", () => {
  let admin: pg.Pool, pool: pg.Pool, app: ReturnType<typeof buildApp>, bare: ReturnType<typeof buildApp>;
  let p1: string, p2: string;
  const auth = { authorization: `Bearer ${TOKEN}` };
  const secretOf = (project: string, headers: Record<string, string> = auth) => app.inject({ method: "GET", url: `/internal/webhook-secret?project=${project}&provider=braip`, headers });
  const ingest = (project: string, raw: string, headers: Record<string, string> = auth) => app.inject({ method: "POST", url: "/internal/ingest", headers, payload: { projectId: project, provider: "braip", eventId: "evt_1", raw } });

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN }); pool = new pg.Pool({ connectionString: APP });
    const sys = (await admin.query("insert into app_users (email, name, platform_admin) values ($1,'Sys',true) returning id", [uniq("sys")])).rows[0].id as string;
    app = buildApp({ pool, cpfKey: KEY, systemUserId: sys, ingestToken: TOKEN });
    bare = buildApp({ pool, cpfKey: KEY, systemUserId: sys });
    await admin.query("insert into activity_templates (key, version, definition) values ('pos-pago',1,'{}') on conflict do nothing");
    const org = (await admin.query("insert into organizations (name, slug) values ('oi',$1) returning id", [`oi-${Date.now()}`])).rows[0].id;
    const mp = async (nm: string) => (await admin.query("insert into projects (organization_id, name, template_key, template_version) values ($1,$2,'pos-pago',1) returning id", [org, nm])).rows[0].id as string;
    p1 = await mp("I1"); p2 = await mp("I2");
    await admin.query("insert into sale_connectors (organization_id, project_id, provider, secret_sealed) values ($1,$2,'braip',$3)", [org, p1, makeSecretBox(KEY, "integration:secret").seal(SECRET)]);
  });
  afterAll(async () => { await app.close(); await bare.close(); await pool.end(); await admin.end(); });

  it("sem token configurado, as rotas não existem", async () => {
    expect((await bare.inject({ method: "GET", url: `/internal/webhook-secret?project=${p1}&provider=braip`, headers: auth })).statusCode).toBe(404);
  });
  it("token ausente ou errado: 401 e nada é gravado", async () => {
    expect((await secretOf(p1, {})).statusCode).toBe(401);
    expect((await ingest(p1, "{}", { authorization: "Bearer errado" })).statusCode).toBe(401);
    expect((await admin.query("select count(*)::int as n from webhook_events_raw where project_id = $1", [p1])).rows[0].n).toBe(0);
  });
  it("entrega o segredo só do projeto que tem o conector", async () => {
    expect((await secretOf(p1)).json()).toEqual({ secret: SECRET });
    expect((await secretOf(p2)).statusCode).toBe(404);
    expect((await ingest(p2, "{}")).statusCode).toBe(404);
  });
  it("grava o evento cru uma única vez", async () => {
    const raw = JSON.stringify({ id: "evt_1" });
    expect((await ingest(p1, raw)).json().duplicate).toBe(false);
    expect((await ingest(p1, raw)).json().duplicate).toBe(true);
    expect((await admin.query("select count(*)::int as n from webhook_events_raw where project_id = $1", [p1])).rows[0].n).toBe(1);
  });
});
