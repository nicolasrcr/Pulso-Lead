const nf = new Intl.NumberFormat("pt-BR");
/** Centavos inteiros -> "R$ 1.234,56" sem passar por float de dinheiro. */
export function formatBrl(cents: number): string {
  const neg = cents < 0, abs = Math.abs(cents);
  const s = `R$ ${nf.format(Math.floor(abs / 100))},${String(abs % 100).padStart(2, "0")}`;
  return neg ? `-${s}` : s;
}
export function formatBps(bps: number): string {
  const whole = Math.floor(bps / 100), frac = bps % 100;
  return frac === 0 ? `${whole}%` : `${whole},${String(frac).padStart(2, "0").replace(/0$/, "")}%`;
}

/** Ciclo de vendas: entrada em décimos de dia ("2,5 dias"). */
export function formatDays(x10: number): string {
  const whole = Math.floor(x10 / 10), frac = x10 % 10;
  const n = frac === 0 ? String(whole) : `${whole},${frac}`;
  return `${n} ${x10 === 10 || x10 === 0 ? "dia" : "dias"}`;
}
/** Minutos inteiros em "45 min", "1h30", "2h" ou "2d 1h". */
export function formatMinutes(min: number): string {
  if (min < 60) return `${min} min`;
  if (min < 60 * 24) { const h = Math.floor(min / 60), m = min % 60; return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`; }
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60);
  return h === 0 ? `${d}d` : `${d}d ${h}h`;
}
const SOURCES: Record<string, string> = { manual: "Manual", import: "Importação", payt: "PayT", braip: "Braip", b4you: "B4You", getenvios: "Get Envios" };
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** Origem de pedido ou de lead em texto para a tela; origens livres viram "Meu canal 2". */
export function sourceLabel(key: string): string { return SOURCES[key] ?? cap(key.replace(/[-_]+/g, " ")); }
export const LEAD_STATUS_OPTIONS = ["novo", "contatado", "qualificado", "convertido", "perdido"] as const;
export function leadStatusLabel(s: string): string { return cap(s); }
