import type { CarrierAdapter, CarrierEvent, Label, Quote, QuoteInput, Shipment, ShipmentInput } from "@pulso/domain";
import { headerDigest, businessDigest, type JtCredentials } from "./digest";
import { jtErrorHint } from "./errors";
import { buildAddOrder, buildDceApply, buildSubscribeWeight, type DceInput, buildCancel, buildCheckFreight, buildGetOrders, buildPrintOrder, buildSubscribeTrace, buildTrace, decimalToCents, JtValidationError, type JtSender } from "./payload";
import { jtRawCode, normalizeJtEvent, parseJtTime } from "./events";

export const JT_HOSTS = { homolog: "https://demoopenapi.jtjms-br.com", production: "https://openapi.jtjms-br.com" } as const;

/** Paths oficiais (documentação J&T Open Platform BR). Todos sobrescrevíveis por conta, se a J&T mudar algum. */
export const JT_PATHS = {
  addOrder: "/webopenplatformapi/api/order/addOrder",
  cancelOrder: "/webopenplatformapi/api/order/cancelOrder",
  getOrders: "/webopenplatformapi/api/order/getOrders",
  printOrder: "/webopenplatformapi/api/order/printOrder",
  checkFreight: "/webopenplatformapi/api/spmComCost/getComCostAndTime",
  trackingQuery: "/webopenplatformapi/api/logistics/trace",
  subscribeTrace: "/webopenplatformapi/api/trace/subscribe",
  subscribeWeight: "/webopenplatformapi/api/waybillWeight/subscribe",
  dceApply: "/webopenplatformapi/api/dce/apply",
};

/** Status do pedido na J&T (`getOrders.orderStatus`). */
export const JT_ORDER_STATUS = { "100": "nao_despachado", "101": "despachado_base", "102": "despachado_vendedor", "103": "coletado", "104": "cancelado" } as const;
export interface JtOrderInfo { billCode?: string; txlogisticId?: string; orderStatus: string; status: (typeof JT_ORDER_STATUS)[keyof typeof JT_ORDER_STATUS] | "desconhecido"; raw: Record<string, unknown> }

export interface JtRequest { url: string; headers: Record<string, string>; body: string }
export interface JtResponse { status: number; json: unknown }
export type JtTransport = (req: JtRequest) => Promise<JtResponse>;

export class JtApiError extends Error {
  readonly hint?: string;
  constructor(public readonly code: string, message: string) {
    const hint = jtErrorHint(code, message);
    super(`J&T ${code}: ${message}${hint ? `. ${hint}` : ""}`);
    this.hint = hint;
  }
}

export interface JtAdapterOptions {
  credentials: JtCredentials;
  sender: JtSender;
  env: keyof typeof JT_HOSTS;
  transport: JtTransport;
  /** Base pública onde a plataforma serve a etiqueta (PDF). */
  labelBaseUrl: string;
  txPrefix?: string;
  paths?: Partial<typeof JT_PATHS>;
  /** Resolve txlogisticId a partir do billCode (persistido em shipments). Fallback: cache em memória. */
  resolveTxId?: (trackingCode: string) => Promise<string | undefined>;
  now?: () => number;
}

/** Tempo máximo (cabeçalho + corpo) de uma chamada à J&T. Sem isso, uma J&T lenta prende a requisição ou o job de rastreio. */
export const JT_TIMEOUT_MS = 15_000;

/**
 * Transporte HTTP real. Timeout cobre a resposta inteira (o signal também interrompe a leitura do corpo).
 * Sem retry aqui: addOrder não é comprovadamente idempotente na J&T; quem decide repetir é o chamador.
 */
export function makeFetchTransport(o: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): JtTransport {
  const f = o.fetchImpl ?? fetch;
  const timeoutMs = o.timeoutMs ?? JT_TIMEOUT_MS;
  return async (req) => {
    try {
      const r = await f(req.url, { method: "POST", headers: req.headers, body: req.body, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      return { status: r.status, json: await r.json().catch((e) => { if (isAbort(e)) throw e; return {}; }) };
    } catch (e) {
      if (isAbort(e)) throw new JtApiError("timeout", `sem resposta em ${timeoutMs} ms`);
      throw new JtApiError("rede", "falha ao contatar a J&T");
    }
  };
}
const isAbort = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");

export const fetchTransport: JtTransport = makeFetchTransport();

type Obj = Record<string, any>;

export class JtAdapter implements CarrierAdapter {
  readonly key = "jt";
  private tx = new Map<string, string>();
  private cancelled = new Set<string>();
  constructor(private readonly o: JtAdapterOptions) {}

  private async call(path: string, payload: Obj): Promise<Obj> {
    const bizContent = JSON.stringify(payload); // serializa UMA vez
    const res = await this.o.transport({
      url: `${JT_HOSTS[this.o.env]}${path}`,
      headers: {
        apiAccount: this.o.credentials.apiAccount,
        digest: headerDigest(bizContent, this.o.credentials.privateKey),
        timestamp: String((this.o.now ?? Date.now)()),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ bizContent }).toString(),
    });
    const j = (res.json ?? {}) as Obj;
    if (res.status >= 400 || String(j.code) !== "1") throw new JtApiError(String(j.code ?? res.status), String(j.msg ?? "falha"));
    return j;
  }

  async quote(i: QuoteInput): Promise<Quote> {
    const j = await this.call(this.o.paths?.checkFreight ?? JT_PATHS.checkFreight, buildCheckFreight(this.o.credentials, {
      originZip: i.origin.zip, destinationZip: i.destination.zip, weightGrams: i.parcel.weightGrams, insuredCents: i.insuredCents,
    }));
    const d = (j.data ?? {}) as Obj;
    const etaDays = Number(d.aging);
    if (d.cost === undefined || !Number.isFinite(etaDays)) throw new JtApiError("resposta_invalida", "cotação sem cost/aging");
    const insurance = d.riskPremiumFee === undefined || d.riskPremiumFee === null || d.riskPremiumFee === "" ? undefined : decimalToCents(d.riskPremiumFee);
    return { carrierKey: this.key, priceCents: decimalToCents(d.cost), etaDays, ...(insurance ? { insuranceCents: insurance } : {}) };
  }

  async createShipment(i: ShipmentInput): Promise<Shipment> {
    const txlogisticId = `${this.o.txPrefix ?? "PL-"}${i.orderId}`;
    const j = await this.call(this.o.paths?.addOrder ?? JT_PATHS.addOrder, buildAddOrder(this.o.credentials, this.o.sender, i, txlogisticId));
    const code = j.data?.orderList?.[0]?.billCode as string | undefined;
    if (!code) throw new JtApiError("sem_billcode", "resposta sem billCode");
    this.tx.set(code, txlogisticId);
    return { trackingCode: code, labelUrl: `${this.o.labelBaseUrl.replace(/\/$/, "")}/${encodeURIComponent(code)}.pdf` };
  }

  /** Até 30 códigos por consulta (limite do trace). Códigos sem resposta voltam com lista vazia. */
  async trackMany(trackingCodes: string[]): Promise<Map<string, CarrierEvent[]>> {
    const out = new Map<string, CarrierEvent[]>(trackingCodes.map((c) => [c, []]));
    for (let k = 0; k < trackingCodes.length; k += 30) {
      const chunk = trackingCodes.slice(k, k + 30);
      const j = await this.call(this.o.paths?.trackingQuery ?? JT_PATHS.trackingQuery, buildTrace(this.o.credentials, chunk));
      const rows = (Array.isArray(j.data) ? j.data : j.data ? [j.data] : []) as Obj[];
      for (const row of rows) {
        // Consulta de 1 código: aceita resposta sem billCode (a ligação é inequívoca).
        const code = String(row.billCode ?? (chunk.length === 1 ? chunk[0] : ""));
        if (!out.has(code)) continue;
        const details = (row.details ?? []) as Obj[];
        out.set(code, details
          .map((d) => this.normalizeEvent({ code: jtRawCode(d), occurredAt: parseJtTime(d.scanTime), trackingCode: code }))
          .filter((e) => !Number.isNaN(e.occurredAt.getTime()))
          .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()));
      }
    }
    return out;
  }
  /** Registra o txlogisticId do envio (prefixo + id do pedido) para cancelar sem depender de consulta ao banco. */
  rememberShipment(trackingCode: string, orderId: string): void { this.tx.set(trackingCode, `${this.o.txPrefix ?? "PL-"}${orderId}`); }
  async cancel(trackingCode: string): Promise<{ cancelled: boolean }> {
    if (this.cancelled.has(trackingCode)) return { cancelled: false };
    const txId = this.tx.get(trackingCode) ?? (await this.o.resolveTxId?.(trackingCode));
    if (!txId) throw new JtApiError("sem_txlogisticId", `pedido não conhecido para ${trackingCode}`);
    await this.call(this.o.paths?.cancelOrder ?? JT_PATHS.cancelOrder, buildCancel(this.o.credentials, txId, "cancelado pela plataforma"));
    this.cancelled.add(trackingCode);
    return { cancelled: true };
  }

  async track(trackingCode: string): Promise<CarrierEvent[]> {
    const j = await this.call(this.o.paths?.trackingQuery ?? JT_PATHS.trackingQuery, buildTrace(this.o.credentials, [trackingCode]));
    const list = (j.data?.[0]?.details ?? j.data?.details ?? []) as Obj[];
    return list
      .map((d) => this.normalizeEvent({ code: jtRawCode(d), occurredAt: parseJtTime(d.scanTime), trackingCode }))
      .filter((e) => !Number.isNaN(e.occurredAt.getTime()))
      .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  }

  /** waybill (printOrder): devolve o PDF da etiqueta (`base64EncodeContent`). `printSize` 0 simples · 1 duas por folha · 2 A4. */
  async getLabel(trackingCode: string, printSize: 0 | 1 | 2 = 0): Promise<Label> {
    const j = await this.call(this.o.paths?.printOrder ?? JT_PATHS.printOrder, buildPrintOrder(this.o.credentials, trackingCode, printSize));
    const b64 = j.data?.base64EncodeContent;
    if (typeof b64 !== "string" || !b64) throw new JtApiError("sem_etiqueta", "resposta sem base64EncodeContent");
    const pdf = Buffer.from(b64, "base64");
    if (pdf.subarray(0, 4).toString("latin1") !== "%PDF") throw new JtApiError("etiqueta_invalida", "conteúdo não é um PDF");
    return { trackingCode: String(j.data?.billCode ?? trackingCode), pdf };
  }

  /** getOrders: consulta o pedido já criado (resolve "perdi o billCode"). Retorna null se a J&T não o conhece (999002000). */
  async getOrder(id: string, by: "txlogisticId" | "billCode" = "txlogisticId"): Promise<JtOrderInfo | null> {
    let j: Obj;
    try { j = await this.call(this.o.paths?.getOrders ?? JT_PATHS.getOrders, buildGetOrders(this.o.credentials, by, [id])); }
    catch (e) { if (e instanceof JtApiError && e.code === "999002000") return null; throw e; }
    const row = (Array.isArray(j.data) ? j.data[0] : j.data) as Obj | undefined;
    if (!row) return null;
    const orderStatus = String(row.orderStatus ?? "");
    return {
      billCode: row.billCode ? String(row.billCode) : undefined, txlogisticId: row.txlogisticId ? String(row.txlogisticId) : (row.customerId ? String(row.customerId) : undefined),
      orderStatus, status: (JT_ORDER_STATUS as Record<string, JtOrderInfo["status"]>)[orderStatus] ?? "desconhecido", raw: row,
    };
  }

  /** trace/subscribe: a J&T passa a empurrar a trajetória desses waybills para a URL cadastrada na conta. Devolve os aceitos. */
  async subscribeTracking(trackingCodes: string[]): Promise<string[]> {
    const ok: string[] = [];
    for (let k = 0; k < trackingCodes.length; k += 1000) {
      const j = await this.call(this.o.paths?.subscribeTrace ?? JT_PATHS.subscribeTrace, buildSubscribeTrace(this.o.credentials.apiAccount, trackingCodes.slice(k, k + 1000)));
      ok.push(...((j.data?.successWaybillCodes ?? []) as string[]));
    }
    return ok;
  }

  /** waybillWeight/subscribe: passa a receber o peso aferido desses waybills. Devolve os aceitos. */
  async subscribeWeight(trackingCodes: string[]): Promise<string[]> {
    const ok: string[] = [];
    for (let k = 0; k < trackingCodes.length; k += 30) {
      const j = await this.call(this.o.paths?.subscribeWeight ?? JT_PATHS.subscribeWeight, buildSubscribeWeight(trackingCodes.slice(k, k + 30)));
      ok.push(...((j.data?.successWaybillCodes ?? j.successWaybillCodes ?? []) as string[]));
    }
    return ok;
  }

  /** dce/apply: emite a DC-e pela J&T. Sem retry: emissão de documento fiscal não é comprovadamente idempotente. */
  async applyDce(i: DceInput): Promise<{ accessKey: string; recordedAt: string }> {
    const j = await this.call(this.o.paths?.dceApply ?? JT_PATHS.dceApply, buildDceApply(this.o.credentials, this.o.sender, i));
    const key = String(j.data?.dceId ?? "");
    if (!/^\d{44}$/.test(key)) throw new JtApiError("dce_recusada", String(j.data?.failReason ?? "resposta sem chave da DC-e"));
    return { accessKey: key, recordedAt: String(j.data?.recordTime ?? "") };
  }

  normalizeEvent(raw: { code: string; occurredAt: Date; trackingCode: string }): CarrierEvent { return normalizeJtEvent(raw); }
}
