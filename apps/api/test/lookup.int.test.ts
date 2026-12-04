import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { buildApp } from "../src/app";
import type { FetchLike } from "../src/lookup/providers";
import { uniq } from "./helpers";

const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const APP = process.env.TEST_APP_DATABASE_URL;
const run = ADMIN && APP ? describe : describe.skip;

run("API — consulta de CEP/CNPJ com cache (Postgres real, papel app_user)", () => {
  let admin: pg.Pool, pool: pg.Pool, app: ReturnType<typeof buildApp>;
  let headers: Record<string, string>;
  let calls: string[] = [];
  let mode: "ok" | "down" = "ok";
  const CEP = "79017241", CNPJ = "50250071000110";

  const f: FetchLike = async (url) => {
    calls.push(url);
    if (mode === "down") throw new TypeError("fetch failed");
    if (url.includes("/cep/v2/")) return { status: 200, json: async () => ({ state: "MS", city: "Campo Grande", neighborhood: "Jardim Anache", street: "Rua Bem Querer" }) };
    if (url.includes("/cnpj/v1/")) return { status: 200, json: async () => ({ razao_social: "MGA OUTLIER DIGITAL LTDA", descricao_situacao_cadastral: "ATIVA", cep: CEP, uf: "MS", municipio: "CAMPO GRANDE" }) };
    return { status: 404, json: async () => ({}) };
  };
  const get = (url: string, h = headers) => app.inject({ method: "GET", url, headers: h });

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN });
    pool = new pg.Pool({ connectionString: APP });
    app = buildApp({ pool, cpfKey: "d".repeat(64), lookup: { fetch: f, perUserPerMin: 8 } });
    await admin.query("delete from lookup_cache where key in ($1, $2)", [`cep:${CEP}`, `cnpj:${CNPJ}`]);
    const email = uniq("lookup");
    await app.inject({ method: "POST", url: "/v1/auth/register", payload: { email, name: "L", password: "senha-de-teste-123" } });
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email, password: "senha-de-teste-123" } })).json().token as string;
    headers = { authorization: `Bearer ${token}` };
  });
  afterAll(async () => { await app.close(); await pool.end(); await admin.end(); });

  it("exige login", async () => {
    expect((await get(`/v1/lookup/cep/${CEP}`, {})).statusCode).toBe(401);
  });
  it("valida antes de consultar fora", async () => {
    calls = [];
    expect((await get("/v1/lookup/cep/123")).json()).toEqual({ error: "invalid_cep" });
    expect((await get("/v1/lookup/cnpj/50250071000111")).json()).toEqual({ error: "invalid_cnpj" });
    expect(calls).toEqual([]);
  });
  it("1ª consulta vai ao provedor e grava; 2ª sai do cache sem chamar fora", async () => {
    calls = [];
    const a = await get(`/v1/lookup/cep/79017-241`);
    expect(a.statusCode).toBe(200);
    expect(a.json()).toMatchObject({ source: "brasilapi", cached: false, stale: false, data: { uf: "MS", street: "Rua Bem Querer" } });
    const b = await get(`/v1/lookup/cep/${CEP}`);
    expect(b.json()).toMatchObject({ cached: true, stale: false, data: { city: "Campo Grande" } });
    expect(b.headers["cache-control"]).toBe("private, max-age=3600");
    expect(calls).toHaveLength(1);
    const c = await get(`/v1/lookup/cnpj/50.250.071%2F0001-10`);
    expect(c.json()).toMatchObject({ cached: false, data: { legalName: "MGA OUTLIER DIGITAL LTDA", active: true } });
  });
  it("vencido e provedor fora do ar: serve o dado antigo marcado como stale", async () => {
    await admin.query("update lookup_cache set fetched_at = now() - interval '40 days' where key = $1", [`cep:${CEP}`]);
    mode = "down"; calls = [];
    const r = await get(`/v1/lookup/cep/${CEP}`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ cached: true, stale: true, data: { uf: "MS" } });
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(calls.length).toBeGreaterThan(0);
    mode = "ok";
  });
  it("sem cache e provedores fora do ar: 503", async () => {
    mode = "down";
    const r = await get("/v1/lookup/cep/70070110");
    expect(r.json()).toEqual({ error: "lookup_unavailable" });
    expect(r.headers["cache-control"]).toBe("no-store");
    mode = "ok";
  });
  it("limite por usuário", async () => {
    let last = 0;
    for (let i = 0; i < 10; i++) last = (await get(`/v1/lookup/cep/${CEP}`)).statusCode;
    expect(last).toBe(429);
  });
});
