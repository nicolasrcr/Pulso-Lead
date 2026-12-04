// Entrada da Edge Function `api` (Deno). Empacotada por scripts/build-function.js em supabase/functions/api/index.js.
// Segredos da função: DATABASE_URL (papel app_user), CPF_KEY, SYSTEM_USER_ID, CRON_SECRET, CORS_ORIGINS.
import { buildApp } from "./app.ts";
import { makePool } from "./db.ts";
import { makeCarrierFactory } from "./carriers.ts";
import { makeEdgeHandler } from "./edge.ts";
import { makeSecretBox } from "./webhooks/secret-box.ts";
import { dispatchDue } from "./webhooks/dispatcher.ts";
import { syncTrackingAll } from "./tracking/sync.ts";
import { markOverdueAll, purgeExpired, refreshAllDashboards } from "./jobs.ts";
import { withJobLock } from "./job-lock.ts";
import http from "node:http";

// O node:http do Edge Runtime não define `_hasBody` (no Node é `true` por padrão em toda resposta).
// O light-my-request, usado por app.inject, descarta os chunks quando `_hasBody` é falsy, e toda resposta
// saía com corpo vazio (login sem token). Restaura o padrão do Node; quem precisa de `false` sobrescreve na instância.
if (!("_hasBody" in http.ServerResponse.prototype)) {
  Object.defineProperty(http.OutgoingMessage.prototype, "_hasBody", { value: true, writable: true, configurable: true });
}

declare const Deno: { env: { toObject(): Record<string, string> }; serve(h: (r: Request) => Promise<Response>): void };

const env = Deno.env.toObject();
const list = (v?: string) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

function boot() {
  if (!env.DATABASE_URL || !env.CPF_KEY) return async () => Response.json({ error: "not_configured" }, { status: 503 });
  const pool = makePool(env.DATABASE_URL, { PG_POOL_MAX: "3", PG_IDLE_TIMEOUT_MS: "10000", ...env });
  const labelBaseUrl = env.LABEL_BASE_URL ?? `${env.SUPABASE_URL}/functions/v1/api/v1/labels`;
  const app = buildApp({
    pool, cpfKey: env.CPF_KEY, rateLimit: { authPerMin: 20, publicPerMin: 120 }, systemUserId: env.SYSTEM_USER_ID,
    labelBaseUrl, approvedProviders: list(env.APPROVED_SALES_PROVIDERS), corsOrigins: list(env.CORS_ORIGINS),
  });
  return makeEdgeHandler(app, {
    cronSecret: env.CRON_SECRET,
    jobs: async (job) => {
      const id = env.SYSTEM_USER_ID;
      if (!id) throw new Error("SYSTEM_USER_ID ausente");
      const run = (name: string, fn: () => Promise<unknown>) => withJobLock(pool, name, fn).catch((e) => console.error(`job ${name} falhou: ${(e as Error).message}`));
      if (job === "hourly") {
        await run("dashboards", () => refreshAllDashboards(pool, id));
        await run("inadimplencia", () => markOverdueAll(pool, id));
        await run("limpeza", () => purgeExpired(pool));
        return;
      }
      await run("webhooks", () => dispatchDue(pool, { systemUserId: id, secretBox: makeSecretBox(env.CPF_KEY!) }));
      const carriers = makeCarrierFactory(makeSecretBox(env.CPF_KEY!, "integration:secret"), { labelBaseUrl });
      await run("rastreio", () => syncTrackingAll(pool, { systemUserId: id, carriers, concurrency: 2 }));
    },
  });
}

Deno.serve(boot());
