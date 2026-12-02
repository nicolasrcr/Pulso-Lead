import type { ShipmentInput } from "@pulso/domain";
import { businessDigest, type JtCredentials } from "./digest";

export interface JtSender {
  name: string; company: string; postCode: string; taxNumber: string; phone: string;
  prov: string; city: string; area: string; street: string; streetNumber: string; complement?: string;
}
export class JtValidationError extends Error {}

const digits = (s: string) => s.replace(/\D/g, "");
/** Corta no limite de caracteres da documentação J&T (o pedido é recusado se estourar). */
const clip = (s: string, max: number) => Array.from(s.trim()).slice(0, max).join("").trim();
/** Reais inteiros como string, sem decimais (regra validada na homologação J&T). */
const reais = (cents: number) => String(Math.round(cents / 100));

function party(name: string, company: string | undefined, o: {
  postCode: string; taxNumber: string; phone: string; prov: string; city: string; area: string;
  street: string; streetNumber: string; complement?: string;
}) {
  const phone = digits(o.phone);
  const postCode = digits(o.postCode);
  if (postCode.length !== 8) throw new JtValidationError(`CEP inválido: precisa de 8 dígitos (${o.postCode})`);
  const tax = digits(o.taxNumber);
  if (tax.length !== 11 && tax.length !== 14) throw new JtValidationError("documento (CPF/CNPJ) inválido");
  return {
    name: clip(name, 32), ...(company ? { company: clip(company, 100) } : {}), postCode, taxNumber: tax, mobile: phone, phone,
    prov: o.prov, city: clip(o.city, 32), area: clip(o.area, 32), street: clip(o.street, 100), streetNumber: clip(o.streetNumber, 32),
    address: clip(o.complement || "SEM COMPLEMENTO", 150), areaCode: phone.slice(0, 2), ieNumber: "ISENTO",
  };
}

const key44 = (v: string | undefined, what: string) => {
  if (!/^\d{44}$/.test(v ?? "")) throw new JtValidationError(`chave ${what} precisa ter exatamente 44 dígitos`);
  return v as string;
};
const required = (v: string | undefined, what: string) => {
  if (!v?.trim()) throw new JtValidationError(`${what} obrigatório`);
  return v;
};

/** Campos do documento fiscal conforme o tipo: docType 0 (NF-e e CT-e), 1 (declaração de conteúdo), 20 (DC-e). */
function documentFields(inv: NonNullable<ShipmentInput["invoice"]>, money: string): Record<string, string | number> & { docType: number; invoiceAccessKey?: string; invoiceMoney: string } {
  const type = inv.type ?? "nfe";
  const base = { invoiceMoney: money, invoiceIssueDate: required(inv.issuedAt, "data de emissão") };
  if (type === "dc") return { ...base, docType: 1, invoiceNumber: required(inv.number, "número da declaração") };
  if (type === "dce") return { ...base, docType: 20, invoiceAccessKey: key44(inv.accessKey, "da DC-e"), ...(inv.number ? { invoiceNumber: inv.number, invoiceSerialNumber: inv.series } : {}) };
  const nfe = {
    ...base, docType: 0, invoiceType: "NFe", invoiceNumber: required(inv.number, "número da nota"), invoiceSerialNumber: required(inv.series, "série da nota"),
    taxCode: digits(required(inv.issuerTaxId, "CNPJ do emitente")), invoiceAccessKey: key44(inv.accessKey, "da NF-e"),
  };
  if (type === "nfe") return nfe;
  if (type !== "cte") throw new JtValidationError("tipo de documento não suportado");
  const cteKey = key44(inv.cteKey, "do CT-e");
  return { ...nfe, invoiceType: "CT-e", documentCteKey: cteKey, cteKey };
}

export function buildAddOrder(cred: JtCredentials, s: JtSender, i: ShipmentInput, txlogisticId: string) {
  const d = i.destination;
  if (!i.recipientDocument) throw new JtValidationError("documento do destinatário obrigatório");
  if (!i.recipientPhone) throw new JtValidationError("telefone do destinatário obrigatório");
  if (!i.items?.length || i.totalCents === undefined) throw new JtValidationError("itens e total obrigatórios");
  if (!i.invoice) throw new JtValidationError("nota fiscal obrigatória para etiqueta J&T");
  const doc = documentFields(i.invoice, reais(i.totalCents));
  const kg = i.parcel.weightGrams / 1000;
  if (kg < 0.01 || kg > 30) throw new JtValidationError("peso fora do intervalo 0,01–30 kg");

  const sender = party(s.name, s.company, { ...s, taxNumber: s.taxNumber, phone: s.phone });
  const receiver = party(i.recipientName, undefined, {
    postCode: d.zip, taxNumber: i.recipientDocument, phone: i.recipientPhone, prov: d.uf, city: d.city ?? "",
    area: d.district ?? "", street: d.street ?? "", streetNumber: d.number ?? "S/N", complement: d.complement,
  });
  const total = reais(i.totalCents);
  return {
    customerCode: cred.customerCode, digest: businessDigest(cred), txlogisticId,
    expressType: "EZ", orderType: "2", serviceType: "02", deliveryType: "03", payType: "PP_PM",
    sender, receiver, translate: { ...sender },
    goodsType: "bm000006",
    length: Math.round(i.parcel.lengthCm), width: Math.round(i.parcel.widthCm), height: Math.round(i.parcel.heightCm),
    weight: String(Math.round(i.parcel.weightGrams / 10) / 100 /* a J&T lê só 2 casas */), totalQuantity: i.items.reduce((t, x) => t + x.quantity, 0),
    itemsValue: total, priceCurrency: "BRL", remark: clip(`Pedido ${i.orderId}`, 200),
    items: i.items.map((x) => ({
      itemType: "bm000006", itemName: clip(x.name, 30), number: String(x.quantity), itemValue: reais(x.unitCents),
      priceCurrency: "BRL", desc: clip(x.name, 100), itemNcm: x.ncm ?? "00000000",
    })),
    ...doc,
  };
}

export function buildCancel(cred: JtCredentials, txlogisticId: string, reason: string) {
  return { customerCode: cred.customerCode, digest: businessDigest(cred), txlogisticId, reason: clip(reason, 50), orderType: "2" };
}

/** "18.90" / "18,9" / "0" → centavos inteiros, sem passar por float. Valor inválido lança. */
export function decimalToCents(v: unknown): number {
  const m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(String(v ?? "").trim());
  if (!m) throw new JtValidationError(`valor monetário inválido: ${String(v)}`);
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
}
/** Centavos → "150.00" (insuredAmount aceita decimais; só itemsValue/itemValue/invoiceMoney são inteiros). */
export const centsToDecimal = (cents: number) => `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

/** checkFreight (`/spmComCost/getComCostAndTime`): CEPs de 8 dígitos, peso em kg (0,01–30) como string. */
export function buildCheckFreight(cred: JtCredentials, i: { originZip: string; destinationZip: string; weightGrams: number; insuredCents?: number }) {
  const dest = digits(i.destinationZip), orig = digits(i.originZip);
  if (dest.length !== 8) throw new JtValidationError(`CEP de destino inválido: precisa de 8 dígitos (${i.destinationZip})`);
  if (orig && orig.length !== 8) throw new JtValidationError(`CEP de origem inválido: precisa de 8 dígitos (${i.originZip})`);
  const kg = i.weightGrams / 1000;
  if (!(kg >= 0.01 && kg <= 30)) throw new JtValidationError("peso fora do intervalo 0,01–30 kg");
  return {
    customerCode: cred.customerCode, digest: businessDigest(cred),
    ...(orig ? { originZipCode: orig } : {}), destinationZipCode: dest,
    goodsTypeCode: "bm000006", productTypeCode: "EZ", weight: String(kg),
    ...(i.insuredCents ? { insuredAmount: centsToDecimal(i.insuredCents) } : {}),
  };
}

/** trackingQuery (`/logistics/trace`): command 0 = billCodes (string, vírgula, máx. 30). */
export function buildTrace(cred: JtCredentials, billCodes: string[]) {
  if (!billCodes.length || billCodes.length > 30) throw new JtValidationError("rastreio aceita de 1 a 30 códigos por consulta");
  return { customerCode: cred.customerCode, digest: businessDigest(cred), command: "0", billCodes: billCodes.join(",") };
}

/** waybill (`/order/printOrder`): billCode singular; printSize 0 = etiqueta simples, 1 = duas por folha, 2 = A4. */
export function buildPrintOrder(cred: JtCredentials, billCode: string, printSize: 0 | 1 | 2 = 0) {
  if (!billCode.trim()) throw new JtValidationError("billCode obrigatório");
  return { customerCode: cred.customerCode, digest: businessDigest(cred), billCode, printSize };
}

/** getOrders (`/order/getOrders`): command 1 = pelo número do pedido do cliente, 2 = pelo billCode. */
export function buildGetOrders(cred: JtCredentials, by: "txlogisticId" | "billCode", ids: string[]) {
  if (!ids.length || ids.length > 200) throw new JtValidationError("consulta de pedido aceita de 1 a 200 códigos");
  return { customerCode: cred.customerCode, digest: businessDigest(cred), command: by === "txlogisticId" ? 1 : 2, serialNumber: ids };
}

/** Nós de assinatura do push de trajetória, conforme a documentação. */
export const JT_TRACE_NODES = "1&2&3&4&5&10&11&12&13&16";
/** trace/subscribe: pede à J&T que empurre a trajetória desses waybills para a URL cadastrada (máx. 1000 por chamada). */
export function buildSubscribeTrace(apiAccount: string, billCodes: string[]) {
  if (!billCodes.length || billCodes.length > 1000) throw new JtValidationError("assinatura de rastreio aceita de 1 a 1000 waybills");
  return { id: apiAccount, list: billCodes.map((waybillCode) => ({ traceNode: JT_TRACE_NODES, waybillCode })) };
}

/** waybillWeight/subscribe: pede o push de peso e medidas aferidos (máx. 30 waybills por chamada). */
export function buildSubscribeWeight(billCodes: string[]) {
  if (!billCodes.length || billCodes.length > 30) throw new JtValidationError("assinatura de peso aceita de 1 a 30 waybills");
  return { waybillCodes: billCodes };
}

export interface DceInput { recipientName: string; recipientDocument: string; destination: ShipmentInput["destination"]; items: NonNullable<ShipmentInput["items"]> }
/** dce/apply: a J&T emite a DC-e e devolve a chave de acesso (`dceId`). Valores com 2 casas decimais. */
export function buildDceApply(cred: JtCredentials, s: JtSender, i: DceInput) {
  if (!i.items.length) throw new JtValidationError("itens obrigatórios para a DC-e");
  const person = (name: string, taxNumber: string, o: { postCode: string; prov: string; city: string; area: string; street: string; streetNumber: string; complement?: string }) => {
    const postCode = digits(o.postCode), tax = digits(taxNumber);
    if (postCode.length !== 8) throw new JtValidationError(`CEP inválido: precisa de 8 dígitos (${o.postCode})`);
    if (tax.length !== 11 && tax.length !== 14) throw new JtValidationError("documento (CPF/CNPJ) inválido");
    return { name: clip(name, 32), taxNumber: tax, postCode, prov: o.prov, city: clip(o.city, 60), area: clip(o.area, 60),
      street: clip(o.street, 60), streetNumber: clip(o.streetNumber, 32), address: clip(o.complement || "SEM COMPLEMENTO", 60) };
  };
  const d = i.destination;
  return {
    customerCode: cred.customerCode, digest: businessDigest(cred),
    sender: person(s.name, s.taxNumber, s),
    receiver: person(i.recipientName, i.recipientDocument, { postCode: d.zip, prov: d.uf, city: d.city ?? "", area: d.district ?? "", street: d.street ?? "", streetNumber: d.number ?? "S/N", complement: d.complement }),
    items: i.items.map((x) => {
      if (!/^\d{8}$/.test(x.ncm ?? "")) throw new JtValidationError(`NCM de 8 dígitos obrigatório na DC-e (${x.name})`);
      return { itemName: clip(x.name, 30), number: x.quantity, itemValue: centsToDecimal(x.unitCents), itemNcm: x.ncm as string };
    }),
  };
}
