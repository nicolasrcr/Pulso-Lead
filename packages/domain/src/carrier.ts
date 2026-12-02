import type { ShippingStatus } from "./shipping-state";

export interface Address { zip: string; uf: string; city?: string; street?: string; number?: string; district?: string; complement?: string }
export interface Parcel { weightGrams: number; lengthCm: number; widthCm: number; heightCm: number }
export interface QuoteInput { origin: Address; destination: Address; parcel: Parcel; insuredCents?: number }
export interface Quote { carrierKey: string; priceCents: number; etaDays: number; insuranceCents?: number }
export interface ShipmentItem { name: string; quantity: number; unitCents: number; ncm?: string }
/** Documento fiscal do envio: NF-e (padrão), declaração de conteúdo, DC-e ou CT-e (subcontratação/redespacho). */
export type ShipmentDocType = "nfe" | "dc" | "dce" | "cte";
export interface ShipmentInvoice { type?: ShipmentDocType; number: string; series: string; accessKey: string; issuedAt: string; issuerTaxId: string; cteKey?: string }
export interface ShipmentInput {
  orderId: string; destination: Address; parcel: Parcel; recipientName: string;
  /** Exigidos por transportadoras que emitem etiqueta com NF (J&T). Opcionais para o contrato mínimo. */
  recipientDocument?: string; recipientPhone?: string;
  items?: ShipmentItem[]; totalCents?: number; invoice?: ShipmentInvoice;
}
export interface Shipment { trackingCode: string; labelUrl: string }
/** Etiqueta em PDF obtida da transportadora (não é URL: o PDF vem no corpo da resposta). */
export interface Label { trackingCode: string; pdf: Uint8Array }
export interface CarrierEvent { trackingCode: string; status: ShippingStatus; occurredAt: Date; rawCode: string }

/** Contrato único. A J&T é a primeira implementação; outras transportadoras entram sem mexer na máquina de estados. */
export interface CarrierAdapter {
  readonly key: string;
  quote(input: QuoteInput): Promise<Quote>;
  createShipment(input: ShipmentInput): Promise<Shipment>;
  cancel(trackingCode: string): Promise<{ cancelled: boolean }>;
  track(trackingCode: string): Promise<CarrierEvent[]>;
  /** Rastreio em lote (opcional): uma consulta para vários códigos. Devolve os eventos por código. */
  trackMany?(trackingCodes: string[]): Promise<Map<string, CarrierEvent[]>>;
  /** Baixa o PDF da etiqueta de um envio já criado. */
  getLabel(trackingCode: string): Promise<Label>;
  /** Traduz o código nativo da transportadora para o status canônico. Nunca vaza código nativo para o domínio. */
  normalizeEvent(raw: { code: string; occurredAt: Date; trackingCode: string }): CarrierEvent;
}
