import type { CarrierEvent, ShippingStatus } from "@pulso/domain";
import { verifyPushDigest, type JtCredentials } from "./digest";
import { jtRawCode, normalizeJtEvent, parseJtTime } from "./events";

/** Resposta que a J&T espera de quem recebe o push (status e trajetória). */
export const JT_PUSH_ACK = { code: "1", msg: "success", data: "SUCCESS" } as const;
export const JT_PUSH_FAIL = { code: "0", msg: "fail", data: "FAIL" } as const;

export class JtPushError extends Error {}

type Obj = Record<string, any>;

/** Extrai o bizContent do corpo `application/x-www-form-urlencoded` do push (string crua, sem reserializar). */
export function bizContentFromForm(body: unknown): string {
  const raw = typeof body === "string" ? body : Buffer.isBuffer(body) ? body.toString("utf8") : "";
  const v = new URLSearchParams(raw).get("bizContent");
  if (!v) throw new JtPushError("bizContent ausente");
  return v;
}

/** Valida a assinatura (header digest sobre o bizContent exato) e devolve o JSON do push. */
export function verifyPush(i: { apiAccount?: string; digest?: string; bizContent: string }, c: Pick<JtCredentials, "apiAccount" | "privateKey">): Obj {
  if (!verifyPushDigest(i, c)) throw new JtPushError("assinatura inválida");
  try { return JSON.parse(i.bizContent) as Obj; } catch { throw new JtPushError("bizContent não é JSON"); }
}

export interface TrajectoryPush { billCode: string; txlogisticId?: string; events: CarrierEvent[] }
/** "Logistics trajectory return": push com `billCode`, `txlogisticId` e `details[]` (mesmos campos da consulta). */
export function parseTrajectoryPush(biz: Obj): TrajectoryPush {
  const billCode = String(biz.billCode ?? "").trim();
  if (!billCode) throw new JtPushError("push de trajetória sem billCode");
  const details = Array.isArray(biz.details) ? (biz.details as Obj[]) : [];
  const events = details
    .map((d) => normalizeJtEvent({ code: jtRawCode(d), occurredAt: parseJtTime(d.scanTime), trackingCode: billCode }))
    .filter((e) => !Number.isNaN(e.occurredAt.getTime()))
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  return { billCode, txlogisticId: biz.txlogisticId ? String(biz.txlogisticId) : undefined, events };
}

export interface StatusPush { txlogisticId: string; billCode?: string; jtOrderId: string; scanType: string; occurredAt: Date; status?: ShippingStatus; networkName?: string; pickStaffName?: string; pickStaffPhone?: string; weightKg?: string; reason?: string }
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/**
 * "Order status return": push quando o pedido muda (vendedor despachado, coletado, cancelado).
 * `scanType` vem em texto livre; a documentação só traz exemplos em chinês, então o mapeamento é conservador:
 * só reconhece coleta e cancelamento; o resto vira `status: undefined` e fica registrado (não avança o envio).
 */
export function parseStatusPush(biz: Obj): StatusPush {
  const txlogisticId = String(biz.txlogisticId ?? "").trim();
  const jtOrderId = String(biz.jtOrderId ?? "").trim();
  if (!txlogisticId && !String(biz.billCode ?? "").trim()) throw new JtPushError("push de status sem txlogisticId/billCode");
  const scanType = String(biz.scanType ?? "");
  const t = norm(scanType);
  const status: ShippingStatus | undefined = /cancel|取消/.test(t) ? "cancelado" : /(^|\b)(coletad|collected|picked)|揽收|揽件|已取件|已入仓/.test(t) ? "coletado" : undefined;
  return {
    txlogisticId, jtOrderId, scanType, status, occurredAt: parseJtTime(biz.time),
    billCode: biz.billCode ? String(biz.billCode) : undefined, networkName: biz.networkName, pickStaffName: biz.pickStaffName,
    pickStaffPhone: biz.pickStaffPhone, weightKg: biz.weight ?? biz.Weight ? String(biz.weight ?? biz.Weight) : undefined, reason: biz.reason,
  };
}

export interface WeightPush { billCode: string; weightGrams: number; lengthCm: number; widthCm: number; heightCm: number }
/** Push de peso aferido: `billCode`, medidas em cm e `packageChargeWeight` (kg, peso faturável). */
export function parseWeightPush(biz: Obj): WeightPush {
  const billCode = String(biz.billCode ?? "").trim();
  const kg = Number(String(biz.packageChargeWeight ?? biz.weight ?? "").replace(",", "."));
  const cm = (v: unknown) => { const n = Math.round(Number(v ?? 0)); return Number.isFinite(n) && n > 0 && n < 100_000 ? n : 0; };
  if (!billCode || !(kg > 0 && kg < 100_000)) throw new JtPushError("push de peso sem billCode ou peso");
  return { billCode, weightGrams: Math.round(kg * 1000), lengthCm: cm(biz.length), widthCm: cm(biz.width), heightCm: cm(biz.height) };
}
