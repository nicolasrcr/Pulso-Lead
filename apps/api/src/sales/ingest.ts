import { createHash } from "node:crypto";
import type pg from "pg";
import { tx } from "../db.ts";
import { HttpError } from "../authz.ts";
import type { CpfVault } from "../auth/cpf-vault.ts";
import { mapSale, type Provider } from "./mappers.ts";
import { processSaleEvent } from "./processor.ts";

/** Caminho único de entrada de venda (URL pública e worker de ingestão): mesma chave de idempotência nos dois. */
export async function ingestSale(pool: pg.Pool, d: { vault: CpfVault; systemUserId: string }, projectId: string, provider: Provider, payload: unknown, fallbackEventId?: string) {
  const eventId = mapSale(provider, payload)?.eventId ?? fallbackEventId ?? `raw:${createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 40)}`;
  return tx(pool, { userId: d.systemUserId, projectId }, async (c) => {
    // Organização suspensa não recebe vendas novas (o admin da plataforma ignora o bloqueio de escrita, então checamos aqui).
    const susp = ((await c.query("select app.org_suspended(organization_id) as s from projects where id = $1", [projectId])).rows[0] as { s: boolean }).s;
    if (susp) throw new HttpError(423, "organization_suspended");
    const ing = ((await c.query("select app.ingest_sale_event($1,$2,$3,$4::jsonb,true) as r", [projectId, provider, eventId, JSON.stringify(payload)])).rows[0] as { r: { id: string; duplicate: boolean } }).r;
    if (ing.duplicate) return { duplicate: true, status: "duplicate" };
    return { duplicate: false, status: await processSaleEvent(c, d.vault, d.systemUserId, ing.id) };
  });
}
