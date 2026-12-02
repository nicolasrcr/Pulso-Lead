import type { CarrierEvent, ShippingStatus } from "@pulso/domain";

/**
 * Códigos de baixa oficiais da J&T (campo `scanCode` da consulta e do webhook de trajetória):
 * 10 coleta · 50/94 saída · 90 chegada ao centro · 92 entrada · 100 entrega · 110 problemática · 172 retorno · 210 QR de saída.
 * (20, leitura de estoque, está desativado na J&T.)
 */
const BY_SCAN_CODE: Record<string, ShippingStatus> = {
  "10": "coletado", "50": "em_transito", "90": "em_transito", "92": "em_transito", "94": "em_transito",
  "100": "entregue", "110": "entrega_falhou", "172": "retornando", "210": "em_transito",
};

/** `problemType` oficial (motivo da baixa problemática/retorno) → status canônico. */
const BY_PROBLEM: Record<string, ShippingStatus> = {
  P71A: "em_analise", P13A: "endereco_incompleto", P13B: "endereco_incompleto",
  D13A: "endereco_incompleto", D13B: "endereco_incompleto",
  D16A: "nao_entregue", D65A: "nao_entregue", D65B: "nao_entregue", D65N: "nao_entregue",
  D66B: "bloqueado", D66C: "atrasado",
  R17A: "retornando", R73B: "retornando", "83A": "retornando",
  "70A": "roubado", S41A: "perdido", Z41D: "perdido", Z41E: "perdido",
  Z27A: "avariado", Z27B: "avariado",
};

/** Fallback por texto (`scanType`) quando a resposta não traz scanCode. Mantido por compatibilidade. */
const BY_TEXT: Record<string, ShippingStatus> = {
  "COLETA": "coletado", "PICKUP": "coletado", "COLLECTED": "coletado", "COLETADO": "coletado",
  "AGUARDANDO COLETA": "aguardando_coleta", "ORDER_CREATED": "aguardando_coleta",
  "EM TRANSITO": "em_transito", "TRANSIT": "em_transito", "ARRIVAL": "em_transito", "DEPARTURE": "em_transito",
  "SAIDA PARA ENTREGA": "rota_entrega", "OUT_FOR_DELIVERY": "rota_entrega", "DELIVERING": "rota_entrega",
  "ENTREGUE": "entregue", "DELIVERED": "entregue", "SIGNED": "entregue",
  "ENTREGA NAO REALIZADA": "nao_entregue", "DELIVERY_FAILED": "entrega_falhou", "PROBLEMATIC": "entrega_falhou",
  "DEVOLUCAO": "retornando", "RETURNING": "retornando", "DEVOLVIDO": "devolvido", "RETURNED": "devolvido",
  "EXTRAVIADO": "perdido", "LOST": "perdido", "AVARIA": "avariado", "DAMAGED": "avariado",
  "CANCELADO": "cancelado", "CANCELLED": "cancelado",
};

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();

/** Monta o código cru preservado em `rawCode`: `scanCode` ou `scanCode|problemType`; sem scanCode, o texto do scan. */
export function jtRawCode(d: { scanCode?: unknown; problemType?: unknown; scanType?: unknown; status?: unknown }): string {
  const code = d.scanCode !== undefined && d.scanCode !== null && String(d.scanCode).trim() !== "" ? String(d.scanCode).trim() : "";
  const problem = d.problemType ? String(d.problemType).trim() : "";
  if (code) return problem ? `${code}|${problem}` : code;
  return String(d.scanType ?? d.status ?? "");
}

export function normalizeJtEvent(raw: { code: string; occurredAt: Date; trackingCode: string }): CarrierEvent {
  const [code = "", problem = ""] = raw.code.split("|");
  const byCode = BY_SCAN_CODE[code.trim()];
  const byProblem = problem ? BY_PROBLEM[norm(problem)] : undefined;
  // Entrega (100) sempre vence; nos demais, o motivo (problemType) é mais específico que o código.
  const status = byCode === "entregue" ? byCode : (byProblem ?? byCode ?? BY_TEXT[norm(raw.code)] ?? "desconhecido");
  return { trackingCode: raw.trackingCode, status, occurredAt: raw.occurredAt, rawCode: raw.code };
}

/** "yyyy-MM-dd HH:mm:ss" (horário de Brasília, sem horário de verão desde 2019) → Date. */
export function parseJtTime(s: unknown): Date {
  return new Date(String(s ?? "").trim().replace(" ", "T") + "-03:00");
}
