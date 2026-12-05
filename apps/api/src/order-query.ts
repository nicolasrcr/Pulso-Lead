import { exceptionBuckets, posPagoV1 } from "@pulso/templates";
import { UUID_RE } from "./db.ts";
import { HttpError } from "./authz.ts";

export const orderJoins = `from orders o join order_status s on s.order_id=o.id
  left join customers c on c.id=o.customer_id left join product_plans pl on pl.id=o.plan_id
  left join products pr on pr.id=pl.product_id left join carrier_accounts ca on ca.id=o.carrier_account_id`;

/**
 * Só os joins que o filtro realmente usa. São todos N:1 por chave primária, então omitir um que ninguém lê
 * não muda a contagem e poupa o trabalho de resolver tabelas que a consulta não olha (contagem do Kanban).
 * Detecta pelo alias no texto do WHERE; os valores do usuário vão em parâmetros e nunca entram nesse texto.
 */
export function orderJoinsFor(where: string): string {
  const uses = (alias: string) => new RegExp(`(?<![\\w.])${alias}\\.`).test(where);
  const pr = uses("pr"), pl = pr || uses("pl");
  return `from orders o join order_status s on s.order_id=o.id`
    + (uses("c") ? ` left join customers c on c.id=o.customer_id` : "")
    + (pl ? ` left join product_plans pl on pl.id=o.plan_id` : "")
    + (pr ? ` left join products pr on pr.id=pl.product_id` : "")
    + (uses("ca") ? ` left join carrier_accounts ca on ca.id=o.carrier_account_id` : "");
}

export function civilDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

export const presets = {
  sent: "s.shipping_status in ('coletado','enviado','em_transito','rota_entrega','entregue','entregue_caixa')",
  pending: "s.payment_status='pendente'",
  failed_delivery: "s.shipping_status in ('nao_entregue','entrega_falhou')",
  frustrated: "s.platform_status='frustrado'",
  out_for_delivery: "s.shipping_status='rota_entrega'",
  paid: "s.payment_status='pago'",
  delivered: "s.shipping_status in ('entregue','entregue_caixa')",
  overdue: "s.platform_status='inadimplente'",
  returned: "exists(select 1 from order_returns r where r.order_id=o.id)",
} as const;

export function orderQuery(q: Record<string, string>, project: string, owner?: string) {
  if (!q || typeof q !== "object" || Array.isArray(q) || Object.values(q).some((v) => typeof v !== "string"))
    throw new HttpError(400, "invalid_filter");
  const params: unknown[] = [];
  const bind = (value: unknown) => {
    params.push(value);
    return "$" + params.length;
  };
  const conditions = ["o.project_id=" + bind(project)];
  if (owner) conditions.push("o.created_by=" + bind(owner));
  for (const [key, column] of Object.entries({
    productId: "pr.id",
    planId: "pl.id",
    actorId: "o.created_by",
    carrierId: "ca.id",
  })) {
    if (!q[key]) continue;
    if (!UUID_RE.test(q[key]!)) throw new HttpError(400, "invalid_filter");
    conditions.push(column + "=" + bind(q[key]));
  }
  for (const axis of ["platform", "shipping", "payment"] as const) {
    if (!q[axis]) continue;
    if (!posPagoV1.axes[axis].statuses.some((s) => s.key === q[axis])) throw new HttpError(400, "invalid_filter");
    conditions.push("s." + axis + "_status=" + bind(q[axis]));
  }
  for (const key of ["from", "to"] as const) {
    if (!q[key]) continue;
    if (!civilDate(q[key])) throw new HttpError(400, "invalid_date");
    const date = bind(q[key]) + "::date";
    conditions.push(
      key === "from"
        ? `o.created_at >= (${date}::timestamp at time zone 'America/Sao_Paulo')`
        : `o.created_at < ((${date}+1)::timestamp at time zone 'America/Sao_Paulo')`,
    );
  }
  if (q.from && q.to && q.from > q.to) throw new HttpError(400, "invalid_range");
  if (q.search) {
    if (typeof q.search !== "string" || q.search.length > 120) throw new HttpError(400, "invalid_search");
    const value = bind(q.search.trim());
    conditions.push(
      `(strpos(lower(c.name),lower(${value}))>0 or strpos(lower(o.external_id),lower(${value}))>0 or o.id::text=${value} or o.tracking_code=${value} or exists(select 1 from order_returns rt where rt.order_id=o.id and rt.id::text=${value}))`,
    );
  }
  if (q.preset) {
    if (!Object.hasOwn(presets, q.preset)) throw new HttpError(400, "invalid_filter");
    conditions.push(presets[q.preset as keyof typeof presets]);
  }
  const matches = (refs: string[]) =>
    `(array['platform:'||s.platform_status,'shipping:'||s.shipping_status,'payment:'||s.payment_status] && ${bind(refs)}::text[])`;
  if (q.board && q.board !== "exceptions") throw new HttpError(400, "invalid_board");
  const columns = q.board ? exceptionBuckets : posPagoV1.kanban;
  if (q.board) conditions.push(matches(columns.flatMap((column) => column.match)));
  if (q.tag) {
    if (q.tag.length > 50) throw new HttpError(400, "invalid_filter");
    conditions.push(bind(q.tag) + "=any(o.tags)");
  }
  if (q.uf) {
    if (!/^[A-Z]{2}$/.test(q.uf)) throw new HttpError(400, "invalid_filter");
    conditions.push("upper(c.address->>'uf')=" + bind(q.uf));
  }
  const choices: Record<string, Record<string, string>> = {
    operation: { affiliate: "o.affiliate_id is not null", internal: "o.affiliate_id is null" },
    paymentType: { after: "o.after_pay", pre: "not o.after_pay" },
    sync: { yes: "o.tracking_synced", no: "not o.tracking_synced" },
    logistics: { transportadora: "o.logistics_type='transportadora'", correios: "o.logistics_type='correios'" },
  };
  for (const [key, values] of Object.entries(choices)) {
    if (!q[key]) continue;
    if (!Object.hasOwn(values, q[key]!)) throw new HttpError(400, "invalid_filter");
    conditions.push(values[q[key]!]!);
  }
  if (q.bucket) {
    const bucket = columns.find((b) => b.key === q.bucket);
    if (!bucket) throw new HttpError(400, "invalid_bucket");
    conditions.push(matches(bucket.match));
  }
  return { where: conditions.join(" and "), params, bind };
}
