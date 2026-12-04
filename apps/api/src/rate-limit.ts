/** Janela fixa em memória, por chave. Suficiente para uma instância; com várias, mover para Redis (BullMQ/Fase infra). */
export function makeLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, { n: number; reset: number }>();
  return {
    take(key: string): boolean {
      const t = now();
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
      const h = hits.get(key);
      if (!h || h.reset <= t) { hits.set(key, { n: 1, reset: t + windowMs }); return true; }
      h.n++;
      return h.n <= max;
    },
  };
}

/**
 * Limite compartilhado entre instâncias, guardado no banco (`app.rate_take`, janela fixa).
 * Se o banco falhar, cai no limite em memória: nem libera o login sem freio, nem o bloqueia por uma falha de infraestrutura.
 */
export function makeDbLimiter(pool: Pick<import("pg").Pool, "query">, max: number, windowMs: number) {
  const fallback = makeLimiter(max, windowMs);
  return {
    async take(key: string): Promise<boolean> {
      try {
        const r = await pool.query("select app.rate_take($1, $2, $3) as ok", [key, max, Math.ceil(windowMs / 1000)]);
        return (r.rows[0] as { ok: boolean }).ok;
      } catch {
        return fallback.take(key);
      }
    },
  };
}
