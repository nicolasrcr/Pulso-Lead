import { rateBps, averageRounded } from "./dashboard";
export { averageRounded };

/** Nota de satisfação: inteiro de 0 a 10. */
export function isValidScore(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 10;
}

export interface NpsResult { responses: number; promoters: number; passives: number; detractors: number; nps: number }

/** NPS = % promotores (9-10) menos % detratores (0-6), inteiro de -100 a 100. */
export function npsScore(scores: readonly number[]): NpsResult {
  let promoters = 0, passives = 0, detractors = 0;
  for (const s of scores) {
    if (s >= 9) promoters++; else if (s >= 7) passives++; else detractors++;
  }
  return npsFromCounts(promoters, passives, detractors);
}

/** Mesmo cálculo a partir de contagens já agregadas no banco. */
export function npsFromCounts(promoters: number, passives: number, detractors: number): NpsResult {
  const responses = promoters + passives + detractors;
  const nps = responses === 0 ? 0 : Math.round(((promoters - detractors) * 100) / responses);
  return { responses, promoters, passives, detractors, nps };
}

export interface RetentionResult { previous: number; retained: number; churned: number; newcomers: number; retentionBps: number; churnBps: number }

/** Afiliados ativos no período anterior vs. no atual: retidos, perdidos (churn) e novos. */
export function affiliateRetention(previous: readonly string[], current: readonly string[]): RetentionResult {
  const prev = new Set(previous), curr = new Set(current);
  let retained = 0;
  for (const id of prev) if (curr.has(id)) retained++;
  let newcomers = 0;
  for (const id of curr) if (!prev.has(id)) newcomers++;
  const churned = prev.size - retained;
  return {
    previous: prev.size, retained, churned, newcomers,
    retentionBps: rateBps(retained, prev.size), churnBps: rateBps(churned, prev.size),
  };
}

export const LEAD_STATUSES = ["novo", "contatado", "qualificado", "convertido", "perdido"] as const;
export type LeadStatus = typeof LEAD_STATUSES[number];

export interface LeadInput { status: string; createdAtMs: number; firstContactAtMs: number | null }
export interface LeadKpis { total: number; converted: number; lost: number; contacted: number; conversionBps: number; lostBps: number; avgResponseMinutes: number }

export function leadKpis(leads: readonly LeadInput[]): LeadKpis {
  let converted = 0, lost = 0, contacted = 0, responseMsSum = 0;
  for (const l of leads) {
    if (l.status === "convertido") converted++;
    if (l.status === "perdido") lost++;
    if (l.firstContactAtMs !== null) { contacted++; responseMsSum += Math.max(0, l.firstContactAtMs - l.createdAtMs); }
  }
  return leadKpisFromTotals({ total: leads.length, converted, lost, contacted, responseMsSum });
}

/** Mesmo cálculo a partir de totais já agregados no banco (responseMsSum: soma do tempo até o 1º contato, só de quem teve contato). */
export function leadKpisFromTotals(t: { total: number; converted: number; lost: number; contacted: number; responseMsSum: number }): LeadKpis {
  return {
    total: t.total, converted: t.converted, lost: t.lost, contacted: t.contacted,
    conversionBps: rateBps(t.converted, t.total), lostBps: rateBps(t.lost, t.total),
    avgResponseMinutes: averageRounded(t.responseMsSum / 60_000, t.contacted),
  };
}
