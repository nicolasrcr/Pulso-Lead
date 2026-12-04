import { describe, it, expect, afterAll } from "vitest";
import { buildApp } from "../src/app";
import { makeEdgeHandler } from "../src/edge";

const SECRET = "c".repeat(40);
describe("Edge Function api — adaptador Request/Response", () => {
  const app = buildApp({ corsOrigins: ["https://site.exemplo"] });
  let runs: string[] = [];
  const handle = makeEdgeHandler(app, { cronSecret: SECRET, jobs: async (j) => { runs.push(j); } });
  const req = (path: string, init?: RequestInit) => handle(new Request(`https://x.supabase.co${path}`, init));
  afterAll(() => app.close());

  it("remove o prefixo /api e responde pela mesma API", async () => {
    const r = await req("/api/health");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: "ok" });
    expect((await req("/api/v1/templates/pos-pago")).status).toBe(200);
    expect((await req("/api/nao-existe")).status).toBe(404);
  });
  it("preflight CORS passa para a origem do site", async () => {
    const r = await req("/api/v1/auth/login", { method: "OPTIONS", headers: { origin: "https://site.exemplo", "access-control-request-method": "POST" } });
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://site.exemplo");
  });
  it("/sync exige o segredo do cron e só aceita jobs conhecidos", async () => {
    const sync = (secret: string, q = "") => req(`/api/sync${q}`, { method: "POST", headers: { "x-cron-secret": secret } });
    expect((await sync("errado")).status).toBe(401);
    expect(runs).toEqual([]);
    expect((await sync(SECRET)).status).toBe(200);
    expect((await sync(SECRET, "?job=hourly")).status).toBe(200);
    expect((await sync(SECRET, "?job=outro")).status).toBe(400);
    expect(runs).toEqual(["frequent", "hourly"]);
  });
  it("sem segredo forte configurado, /sync não existe", async () => {
    const h = makeEdgeHandler(app, { cronSecret: "curto", jobs: async () => {} });
    expect((await h(new Request("https://x/api/sync", { method: "POST" }))).status).toBe(404);
  });
  it("entrega o corpo mesmo quando o runtime não preenche rawPayload (Edge Runtime)", async () => {
    const orig = app.inject.bind(app);
    (app as any).inject = async (o: any) => { const r = await orig(o); return Object.assign(r, { rawPayload: Buffer.alloc(0) }); };
    try {
      const r = await req("/api/health");
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ status: "ok" });
    } finally { (app as any).inject = orig; }
  });
  it("não aceita o cabeçalho de captura vindo do cliente", async () => {
    const r = await req("/api/health", { headers: { "x-pulso-edge-capture": "forjado" } });
    expect(await r.json()).toEqual({ status: "ok" });
  });
});
