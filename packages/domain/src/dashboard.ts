export interface DashRow {
  orders: number; grossCents: number; paid: number; paidCents: number;
  delivered: number; lost: number; returned: number; overdue: number;
  /** Opcionais: somas de dias de ciclo (criação até entrega) e pedidos em aberto. Ausentes valem 0. */
  cycleDaysSum?: number; cycleOrders?: number; openCents?: number; openOrders?: number;
}
export interface DashKpis { ticketCents: number; paidTicketCents: number; cycleDaysX10: number; pipelineCents: number; pipelineOrders: number }
export interface DashRates { conversionBps: number; deliveryBps: number; returnBps: number; lossBps: number; overdueBps: number }
export interface DashSummary extends DashRow { rates: DashRates; kpis: DashKpis }

/** Razão em pontos-base inteiros (meio para cima). Divisão por zero = 0, nunca NaN. */
export function rateBps(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.floor((part * 10_000 * 2 + whole) / (whole * 2));
}

/** Média inteira (meio para cima). Divisão por zero = 0. */
export function averageRounded(sum: number, count: number): number {
  if (count <= 0) return 0;
  return Math.floor((sum * 2 + count) / (count * 2));
}
const avg = averageRounded;

/** Soma agregados (puro). Conversão/entrega/devolução/perda sobre pedidos; inadimplência sobre entregues. */
export function summarize(rows: readonly DashRow[]): DashSummary {
  const t: DashRow = { orders: 0, grossCents: 0, paid: 0, paidCents: 0, delivered: 0, lost: 0, returned: 0, overdue: 0 };
  let cycleDays = 0, cycleOrders = 0, openCents = 0, openOrders = 0;
  for (const r of rows) {
    cycleDays += r.cycleDaysSum ?? 0; cycleOrders += r.cycleOrders ?? 0; openCents += r.openCents ?? 0; openOrders += r.openOrders ?? 0;
    t.orders += r.orders; t.grossCents += r.grossCents; t.paid += r.paid; t.paidCents += r.paidCents;
    t.delivered += r.delivered; t.lost += r.lost; t.returned += r.returned; t.overdue += r.overdue;
  }
  return {
    ...t, cycleDaysSum: cycleDays, cycleOrders, openCents, openOrders,
    rates: {
      conversionBps: rateBps(t.paid, t.orders), deliveryBps: rateBps(t.delivered, t.orders),
      returnBps: rateBps(t.returned, t.orders), lossBps: rateBps(t.lost, t.orders),
      overdueBps: rateBps(t.overdue, t.delivered),
    },
    kpis: {
      ticketCents: avg(t.grossCents, t.orders), paidTicketCents: avg(t.paidCents, t.paid),
      cycleDaysX10: avg(cycleDays * 10, cycleOrders), pipelineCents: openCents, pipelineOrders: openOrders,
    },
  };
}

/** O painel lê agregados: se não foram atualizados há mais de `maxMinutes`, o número pode estar defasado. */
export function isStale(refreshedAt: Date | null, now: Date, maxMinutes: number): boolean {
  if (!refreshedAt) return true;
  return now.getTime() - refreshedAt.getTime() > maxMinutes * 60_000;
}
