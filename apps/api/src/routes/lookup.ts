import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type pg from "pg";
import { makeDbLimiter } from "../rate-limit.ts";
import {
  isValidCep, isValidCnpj, lookupCep, lookupCnpj, normalizeCep, normalizeCnpj, ProviderDown,
  type FetchLike, type LookupResult, type Source,
} from "../lookup/providers.ts";

/** Prazo do cache: CEP e cadastro de CNPJ mudam pouco. Vencido, consulta de novo; se o provedor cair, serve o antigo (stale). */
export const LOOKUP_TTL_SECONDS = 30 * 24 * 3600;
const PER_USER_PER_MIN = 60;

export interface LookupDeps { fetch?: FetchLike; perUserPerMin?: number }

/**
 * GET /v1/lookup/cep/:cep e /v1/lookup/cnpj/:cnpj — exigem login (não é proxy aberto), limite por usuário.
 * 200 { data, source, cached, stale } · 400 invalid_cep|invalid_cnpj · 404 not_found · 429 · 503 lookup_unavailable.
 */
export function registerLookupRoutes(app: FastifyInstance, pool: pg.Pool, authenticate: preHandlerAsyncHookHandler, d: LookupDeps = {}) {
  const f: FetchLike = d.fetch ?? ((url, init) => fetch(url, init));
  const limiter = makeDbLimiter(pool, d.perUserPerMin ?? PER_USER_PER_MIN, 60_000);

  async function resolve<T>(key: string, fetchFresh: () => Promise<LookupResult<T>>) {
    const hit = (await pool.query("select data, source, age_seconds from app.lookup_get($1)", [key])).rows[0] as { data: T; source: Source; age_seconds: number } | undefined;
    if (hit && hit.age_seconds < LOOKUP_TTL_SECONDS) return { status: 200, body: { data: hit.data, source: hit.source, cached: true, stale: false } };
    try {
      const r = await fetchFresh();
      if (!r.found) return { status: 404, body: { error: "not_found" } };
      await pool.query("select app.lookup_put($1, $2, $3)", [key, JSON.stringify(r.data), r.source]);
      return { status: 200, body: { data: r.data, source: r.source, cached: false, stale: false } };
    } catch (e) {
      if (!(e instanceof ProviderDown)) throw e;
      if (hit) return { status: 200, body: { data: hit.data, source: hit.source, cached: true, stale: true } };
      return { status: 503, body: { error: "lookup_unavailable" } };
    }
  }

  // Só resposta boa e atual pode ficar no cache do navegador; erro, "não encontrado" e dado stale nunca.
  const cacheControl = (r: { status: number; body: { stale?: boolean } }) => (r.status === 200 && !r.body.stale ? "private, max-age=3600" : "no-store");

  const guard = { preHandler: [authenticate, async (req: any, reply: any) => {
    if (!(await limiter.take(`l:${req.userId}`))) return reply.code(429).header("retry-after", "60").send({ error: "too_many_requests" });
  }] };

  app.get<{ Params: { cep: string } }>("/v1/lookup/cep/:cep", guard, async (req, reply) => {
    const cep = normalizeCep(req.params.cep);
    if (!isValidCep(cep)) return reply.code(400).send({ error: "invalid_cep" });
    const r = await resolve(`cep:${cep}`, () => lookupCep(f, cep));
    return reply.code(r.status).header("cache-control", cacheControl(r)).send(r.body);
  });

  app.get<{ Params: { cnpj: string } }>("/v1/lookup/cnpj/:cnpj", guard, async (req, reply) => {
    const cnpj = normalizeCnpj(req.params.cnpj);
    if (!isValidCnpj(cnpj)) return reply.code(400).send({ error: "invalid_cnpj" });
    const r = await resolve(`cnpj:${cnpj}`, () => lookupCnpj(f, cnpj));
    return reply.code(r.status).header("cache-control", cacheControl(r)).send(r.body);
  });
}
