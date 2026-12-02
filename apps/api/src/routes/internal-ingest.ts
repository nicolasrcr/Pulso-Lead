import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type pg from "pg";
import { tx, UUID_RE } from "../db.ts";
import { HttpError } from "../authz.ts";
import type { SecretBox } from "../webhooks/secret-box.ts";
import type { CpfVault } from "../auth/cpf-vault.ts";
import { PROVIDERS, type Provider } from "../sales/mappers.ts";
import { ingestSale } from "../sales/ingest.ts";

export interface InternalDeps { token: string; systemUserId: string; box: SecretBox; vault: CpfVault; approvedProviders?: readonly string[] }

/** Rotas usadas só pelo worker `webhook-ingest`, autenticadas por INGEST_FORWARD_TOKEN. */
export function registerInternalIngestRoutes(app: FastifyInstance, pool: pg.Pool, d: InternalDeps) {
  const expected = Buffer.from(`Bearer ${d.token}`);
  const guard = (req: FastifyRequest) => {
    const given = Buffer.from(req.headers.authorization ?? "");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, "unauthorized");
  };
  const target = (projectId: unknown, provider: unknown) => {
    if (typeof projectId !== "string" || !UUID_RE.test(projectId) || !(PROVIDERS as readonly string[]).includes(String(provider))) throw new HttpError(404, "not_found");
    if (d.approvedProviders !== undefined && !d.approvedProviders.includes(String(provider))) throw new HttpError(409, "provider_not_approved");
    return { projectId, provider: provider as Provider };
  };
  const activeSecret = async (projectId: string, provider: Provider) => {
    const row = await tx(pool, { userId: d.systemUserId, projectId }, async (c) =>
      (await c.query("select secret_sealed from sale_connectors where project_id = $1 and provider = $2 and active order by created_at desc limit 1", [projectId, provider])).rows[0] as { secret_sealed: string } | undefined);
    if (!row) throw new HttpError(404, "not_found");
    return d.box.open(row.secret_sealed);
  };

  app.get<{ Querystring: { project?: string; provider?: string } }>("/internal/webhook-secret", async (req, reply) => {
    guard(req);
    const t = target(req.query.project, req.query.provider);
    return reply.header("cache-control", "no-store").send({ secret: await activeSecret(t.projectId, t.provider) });
  });

  app.post<{ Body: { projectId?: string; provider?: string; eventId?: string; raw?: string } }>("/internal/ingest", async (req) => {
    guard(req);
    const b = req.body ?? {};
    const t = target(b.projectId, b.provider);
    if (typeof b.eventId !== "string" || !b.eventId || b.eventId.length > 200 || typeof b.raw !== "string") throw new HttpError(400, "invalid_event");
    let payload: unknown;
    try { payload = JSON.parse(b.raw); } catch { throw new HttpError(422, "invalid_json"); }
    await activeSecret(t.projectId, t.provider); // conector desativado não recebe
    return ingestSale(pool, d, t.projectId, t.provider, payload, b.eventId);
  });
}
