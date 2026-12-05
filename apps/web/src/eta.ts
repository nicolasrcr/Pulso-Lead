/** Previsão de chegada do pedido para o cartão do Kanban (visão do cobrador). Datas civis "AAAA-MM-DD" em America/Sao_Paulo. */
export type EtaTone = "ok" | "warn" | "bad" | "muted";
export interface Eta { tone: EtaTone; text: string; detail: string }

const DAY = 86_400_000;
const toUtc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Hoje em São Paulo como "AAAA-MM-DD" (en-CA formata exatamente assim). */
export const todaySp = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);

/** category: categoria do status de transporte no template (success = entregue; failure/cancelled = fora do fluxo). */
export function orderEta(o: { dispatchDate?: string | null; etaDate?: string | null; deliveredAt?: string | null; deliveryDays?: number | null }, category: string | undefined, today = todaySp()): Eta | null {
  if (!o.etaDate || !o.dispatchDate) return null;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const detail = `Envio ${br(o.dispatchDate)} · prazo ${plural(o.deliveryDays ?? 0, "dia")} · chegada até ${br(o.etaDate)}`;
  if (category === "success") {
    const at = o.deliveredAt ? todaySp(new Date(o.deliveredAt)) : null;
    return { tone: "ok", text: at ? `Entregue em ${br(at)}` : "Entregue", detail };
  }
  if (category === "failure" || category === "cancelled") return { tone: "bad", text: "Fora do fluxo de entrega", detail };
  const toDispatch = Math.round((toUtc(o.dispatchDate) - toUtc(today)) / DAY);
  const toArrive = Math.round((toUtc(o.etaDate) - toUtc(today)) / DAY);
  if (toDispatch > 0) return { tone: "muted", text: `Envio em ${plural(toDispatch, "dia")} · chega até ${br(o.etaDate)}`, detail };
  if (toArrive > 1) return { tone: "ok", text: `Chega em até ${plural(toArrive, "dia")} (${br(o.etaDate)})`, detail };
  if (toArrive >= 0) return { tone: "warn", text: toArrive === 0 ? "Chegada prevista hoje" : "Chegada prevista amanhã", detail };
  return { tone: "bad", text: `Atrasado ${plural(-toArrive, "dia")} (previsto ${br(o.etaDate)})`, detail };
}

/** Iniciais para o avatar sem foto: "Jose Nunes" → "JN". */
export function initials(name?: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0]![0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]![0] ?? "" : "")).toUpperCase();
}
