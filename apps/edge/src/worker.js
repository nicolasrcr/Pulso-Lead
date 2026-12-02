// Homologação em um único Worker: site (assets) + API Fastify (nodejs_compat) + jobs por cron.
// Segredos (nunca no wrangler.toml): DATABASE_URL (papel app_user), CPF_KEY, SYSTEM_USER_ID, INGEST_FORWARD_TOKEN.
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { buildApp } from "../../api/src/app.ts";
import { makePool } from "../../api/src/db.ts";
import { makeCarrierFactory } from "../../api/src/carriers.ts";
import { makeSecretBox } from "../../api/src/webhooks/secret-box.ts";
import { dispatchDue } from "../../api/src/webhooks/dispatcher.ts";
import { syncTrackingAll } from "../../api/src/tracking/sync.ts";
import { markOverdueAll, refreshAllDashboards } from "../../api/src/jobs.ts";
import { withJobLock } from "../../api/src/job-lock.ts";

const PORT = 3000;
// Workers não permite reaproveitar socket entre requisições: cada conexão é usada uma vez.
const newPool = (e) => {
  const pool = makePool(e.DATABASE_URL, e);
  pool.options.maxUses = 1;
  return pool;
};
// Sem LABEL_BASE_URL, as etiquetas apontam para o próprio Worker. O cron não cria envios, então não precisa de origem.
const labelBaseUrl = (e, origin = "https://labels.invalid") => e.LABEL_BASE_URL ?? `${origin}/v1/labels`;
const list = (v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

// Inicialização preguiçosa, uma vez por isolate. O find-my-way tem patch (patches/) para não usar new Function.
let ready;
async function boot(origin) {
  const app = buildApp({
    pool: newPool(env), cpfKey: env.CPF_KEY, rateLimit: { authPerMin: 20, publicPerMin: 120 },
    systemUserId: env.SYSTEM_USER_ID, ingestToken: env.INGEST_FORWARD_TOKEN, labelBaseUrl: labelBaseUrl(env, origin),
    approvedProviders: list(env.APPROVED_SALES_PROVIDERS), corsOrigins: list(env.CORS_ORIGINS),
  });
  await app.ready();
  app.server.listen(PORT);
  return httpServerHandler({ port: PORT });
}

export default {
  async fetch(request, e, ctx) {
    const { pathname, origin } = new URL(request.url);
    if (pathname.startsWith("/v1/") || pathname.startsWith("/internal/") || pathname === "/health" || pathname === "/ready") {
      if (!e.DATABASE_URL || !e.CPF_KEY) return Response.json({ error: "not_configured" }, { status: 503 });
      ready ??= boot(origin).catch((err) => { ready = undefined; throw err; });
      return (await ready).fetch(request, e, ctx);
    }
    return e.ASSETS.fetch(request);
  },
  async scheduled(event, e) {
    if (!e.SYSTEM_USER_ID) return;
    const pool = newPool(e), id = e.SYSTEM_USER_ID;
    const run = (name, fn) => withJobLock(pool, name, fn).catch((err) => console.error(`job ${name} falhou: ${err.message}`));
    try {
      if (event.cron === "0 * * * *") { await run("dashboards", () => refreshAllDashboards(pool, id)); await run("inadimplencia", () => markOverdueAll(pool, id)); return; }
      await run("webhooks", () => dispatchDue(pool, { systemUserId: id, secretBox: makeSecretBox(e.CPF_KEY) }));
      const carriers = makeCarrierFactory(makeSecretBox(e.CPF_KEY, "integration:secret"), { labelBaseUrl: labelBaseUrl(e) });
      await run("rastreio", () => syncTrackingAll(pool, { systemUserId: id, carriers }));
    } finally { await pool.end(); }
  },
};
