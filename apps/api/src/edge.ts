import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";

export type Job = "frequent" | "hourly";
export interface EdgeDeps { cronSecret?: string; jobs: (job: Job) => Promise<void> }

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// No Edge Runtime do Supabase, o node:http não entrega ao light-my-request os chunks escritos na resposta
// (rawPayload chegava vazio: login sem token). O corpo é capturado no onSend, já serializado pelo Fastify.
const CAPTURE_HEADER = "x-pulso-edge-capture";
const captured = new Map<string, unknown>();
const hooked = new WeakSet<FastifyInstance>();

function captureBodies(app: FastifyInstance) {
  if (hooked.has(app)) return;
  hooked.add(app);
  app.addHook("onSend", async (req, _reply, payload) => {
    const k = req.headers[CAPTURE_HEADER];
    if (typeof k === "string" && captured.has(k)) captured.set(k, payload);
    return payload;
  });
}

function bodyOf(raw: Buffer | undefined, cap: unknown): Uint8Array<ArrayBuffer> {
  if (raw?.length) return new Uint8Array(raw);
  if (typeof cap === "string") return new TextEncoder().encode(cap);
  if (cap instanceof Uint8Array) return new Uint8Array(cap);
  return new Uint8Array(0);
}

/** Edge Function única `api` do Supabase: entrega a requisição à API sem abrir porta; `/sync` roda os jobs (pg_cron). */
export function makeEdgeHandler(app: FastifyInstance, d: EdgeDeps) {
  captureBodies(app);
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^(\/functions\/v1)?\/api(?=\/|$)/, "") || "/";
    if (path === "/sync") {
      if ((d.cronSecret?.length ?? 0) < 32) return Response.json({ error: "not_found" }, { status: 404 });
      if (request.method !== "POST" || !same(request.headers.get("x-cron-secret") ?? "", d.cronSecret!)) return Response.json({ error: "unauthorized" }, { status: 401 });
      const job = url.searchParams.get("job") ?? "frequent";
      if (job !== "frequent" && job !== "hourly") return Response.json({ error: "invalid_job" }, { status: 400 });
      await d.jobs(job);
      return Response.json({ ok: true });
    }
    await app.ready();
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : Buffer.from(await request.arrayBuffer());
    const key = crypto.randomUUID();
    captured.set(key, undefined);
    let res;
    let cap: unknown;
    try {
      res = await app.inject({
        method: request.method as "GET",
        url: path + url.search,
        headers: { ...Object.fromEntries(request.headers), [CAPTURE_HEADER]: key },
        payload: body?.length ? body : undefined,
        remoteAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "0.0.0.0",
      });
    } finally {
      cap = captured.get(key);
      captured.delete(key);
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (v === undefined) continue;
      for (const one of Array.isArray(v) ? v : [v]) headers.append(k, String(one));
    }
    const empty = res.statusCode === 204 || res.statusCode === 304;
    headers.delete("content-length"); // o runtime recalcula a partir do corpo entregue
    return new Response(empty ? null : bodyOf(res.rawPayload, cap), { status: res.statusCode, headers });
  };
}
