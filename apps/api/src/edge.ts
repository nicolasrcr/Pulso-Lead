import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";

export type Job = "frequent" | "hourly";
export interface EdgeDeps { cronSecret?: string; jobs: (job: Job) => Promise<void> }

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Edge Function única `api` do Supabase: entrega a requisição à API sem abrir porta; `/sync` roda os jobs (pg_cron). */
export function makeEdgeHandler(app: FastifyInstance, d: EdgeDeps) {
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
    const res = await app.inject({
      method: request.method as "GET",
      url: path + url.search,
      headers: Object.fromEntries(request.headers),
      payload: body?.length ? body : undefined,
      remoteAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "0.0.0.0",
    });
    const headers = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (v === undefined) continue;
      for (const one of Array.isArray(v) ? v : [v]) headers.append(k, String(one));
    }
    const empty = res.statusCode === 204 || res.statusCode === 304;
    return new Response(empty ? null : new Uint8Array(res.rawPayload), { status: res.statusCode, headers });
  };
}
