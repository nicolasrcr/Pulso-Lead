import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { buildApp } from "../src/app";
import { uniq } from "./helpers";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const APP = process.env.TEST_APP_DATABASE_URL;
const run = ADMIN && APP ? describe : describe.skip;
const PASSWORD = "senha-de-teste-123";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const OGG = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(64, 2)]);

run("API — anexos do pedido e cadastro com modo de envio", () => {
  let admin: pg.Pool, pool: pg.Pool, app: ReturnType<typeof buildApp>;
  let org: string, proj: string, plan: string;
  let boss: Record<string, string>, op: Record<string, string>, other: Record<string, string>;

  async function user(role: string, caps: string[]) {
    const email = uniq("an");
    const id = (await app.inject({ method: "POST", url: "/v1/auth/register", payload: { email, name: "U", password: PASSWORD } })).json().id as string;
    await admin.query("insert into memberships (user_id, organization_id, project_id, role, capabilities, approved_at) values ($1,$2,$3,$4,$5,now())", [id, org, role === "org_admin" ? null : proj, role, caps]);
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email, password: PASSWORD } })).json().token as string;
    return { authorization: `Bearer ${token}`, "x-project-id": proj };
  }
  const newOrder = async (h: Record<string, string>, address: object = {}) =>
    app.inject({ method: "POST", url: "/v1/orders", headers: h, payload: { planId: plan, customer: { name: "Cliente", address } } });
  const upload = (h: Record<string, string>, order: string, body: Buffer, type: string, name = "foto.png") =>
    app.inject({ method: "POST", url: `/v1/orders/${order}/attachments?name=${encodeURIComponent(name)}`, headers: { ...h, "content-type": type }, payload: body });

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN });
    pool = new pg.Pool({ connectionString: APP });
    app = buildApp({ pool, cpfKey: "d".repeat(64) });
    await admin.query("insert into activity_templates (key, version, definition) values ('pos-pago',1,'{}') on conflict do nothing");
    org = (await admin.query("insert into organizations (name, slug) values ('AN', $1) returning id", [uniq("org")])).rows[0].id;
    proj = (await admin.query("insert into projects (organization_id, name, template_key, template_version) values ($1,'P','pos-pago',1) returning id", [org])).rows[0].id;
    const prod = (await admin.query("insert into products (organization_id, project_id, name) values ($1,$2,'Prod') returning id", [org, proj])).rows[0].id;
    plan = (await admin.query("insert into product_plans (organization_id, project_id, product_id, name, price_cents) values ($1,$2,$3,'Plano',1000) returning id", [org, proj, prod])).rows[0].id;
    boss = await user("org_admin", []);
    op = await user("operator", ["orders.create"]);
    other = await user("operator", ["orders.create"]);
  });
  afterAll(async () => { await app.close(); await pool.end(); await admin.end(); });

  it("cadastro aceita retirada e S/N; recusa modo desconhecido", async () => {
    const ok = await newOrder(op, { zip: "01001000", number: "S/N", deliveryMode: "pickup" });
    expect(ok.statusCode).toBe(201);
    const detail = (await app.inject({ method: "GET", url: `/v1/orders/${ok.json().id}`, headers: op })).json();
    expect(detail.address).toMatchObject({ number: "S/N", deliveryMode: "pickup" });
    expect((await newOrder(op, { deliveryMode: "drone" })).json()).toEqual({ error: "invalid_delivery_mode" });
  });

  it("anexa imagem e áudio, lista e baixa o mesmo conteúdo", async () => {
    const id = (await newOrder(op)).json().id as string;
    const img = await upload(op, id, PNG, "image/png");
    expect(img.statusCode).toBe(201);
    expect(img.json()).toMatchObject({ kind: "image", mime: "image/png", fileName: "foto.png", sizeBytes: PNG.length });
    expect((await upload(op, id, OGG, "audio/ogg", "recado.ogg")).statusCode).toBe(201);
    const list = (await app.inject({ method: "GET", url: `/v1/orders/${id}/attachments`, headers: op })).json().attachments;
    expect(list.map((a: { kind: string }) => a.kind)).toEqual(["image", "audio"]);
    const file = await app.inject({ method: "GET", url: `/v1/attachments/${img.json().id}`, headers: op });
    expect(file.headers["content-type"]).toBe("image/png");
    expect(file.rawPayload.equals(PNG)).toBe(true);
  });

  it("recusa tipo errado, conteúdo que não bate e arquivo grande demais", async () => {
    const id = (await newOrder(op)).json().id as string;
    expect((await upload(op, id, PNG, "image/gif")).statusCode).toBe(415);
    expect((await upload(op, id, OGG, "image/png")).json()).toEqual({ error: "content_mismatch" });
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    expect((await upload(op, id, big, "image/png")).json()).toEqual({ error: "image_too_large" });
  });

  it("no máximo 5 por pedido", async () => {
    const id = (await newOrder(op)).json().id as string;
    for (let i = 0; i < 5; i++) expect((await upload(op, id, PNG, "image/png")).statusCode).toBe(201);
    expect((await upload(op, id, PNG, "image/png")).json()).toEqual({ error: "too_many_attachments" });
  });

  it("quem não vê o pedido não anexa nem baixa; admin vê tudo e remove", async () => {
    const id = (await newOrder(op)).json().id as string;
    const a = (await upload(op, id, PNG, "image/png")).json().id as string;
    expect((await upload(other, id, PNG, "image/png")).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/v1/attachments/${a}`, headers: other })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/v1/attachments/${a}`, headers: boss })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/v1/attachments/${a}`, headers: boss })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: `/v1/orders/${id}/attachments`, headers: op })).json().attachments).toEqual([]);
  });
});
