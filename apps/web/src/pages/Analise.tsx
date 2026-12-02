import { useState } from "react";
import { Button, Card, Field, Input, Notice, Select, Table, fmtDate, useLoad } from "../ui";
import type { ApiClient } from "../api";
import { formatBrl } from "../format";

const indicators = { orders: "Pedidos", paid: "Pagos", delivered: "Entregues", overdue: "Inadimplentes", returned: "Devoluções" };
export function Analise({
  api,
  onReport,
  caps,
  projectId,
}: {
  api: ApiClient;
  caps: string[];
  projectId: string;
  onReport: (q: Record<string, string>) => void;
}) {
  const [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const [group, setGroup] = useState("product"),
    [sort, setSort] = useState("orders");
  const [dimensions, setDimensions] = useState<Record<string, string>>({});
  const catalog = useLoad(
    () =>
      caps.some((k) => ["dashboard.full", "products.manage", "orders.create", "orders.edit", "orders.read_all"].includes(k))
        ? api.products()
        : Promise.resolve(null),
    [api, projectId],
  );
  const team = useLoad(() => (caps.includes("users.manage") ? api.members(projectId) : Promise.resolve(null)), [api, projectId]);
  const carriers = useLoad(() => (caps.includes("users.manage") ? api.carriers() : Promise.resolve(null)), [api, projectId]);
  const filters: Record<string, string> = { ...dimensions };
  if (from) filters.from = from;
  if (to) filters.to = to;
  const summary = useLoad(() => api.reportSummary(filters), [api, from, to, dimensions]);
  const ranking = useLoad(() => api.rankings({ ...filters, group, sort }), [api, from, to, dimensions, group, sort]);
  return (
    <Card title="Análise de pedidos">
      <div className="order-tools">
        <Field label="Criados desde">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Criados até">
          <Input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <div className="order-filters">
        {Object.entries({
          productId: { label: "Produto", items: catalog.data?.products },
          actorId: { label: "Criado por", items: team.data?.members.map((m) => ({ id: m.userId, name: m.name })) },
          carrierId: { label: "Transportadora", items: carriers.data?.carriers.map((c) => ({ id: c.id, name: c.carrierKey })) },
        }).map(
          ([key, opt]) =>
            opt.items && (
              <Field key={key} label={opt.label}>
                <Select
                  value={dimensions[key] ?? ""}
                  onChange={(e) => {
                    const next = { ...dimensions };
                    if (e.target.value) next[key] = e.target.value;
                    else delete next[key];
                    setDimensions(next);
                  }}
                >
                  <option value="">Todos</option>
                  {opt.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ),
        )}
      </div>
      {summary.error && <Notice kind="error">{summary.error}</Notice>}
      {summary.loading ? (
        <Notice>Calculando indicadores…</Notice>
      ) : (
        !summary.error &&
        summary.data && (
          <>
            <div className="order-tools">
              {Object.entries(indicators).map(([key, title]) => (
                <Button
                  kind="secondary"
                  key={key}
                  onClick={() => onReport(key === "orders" ? filters : { ...filters, preset: key })}
                >
                  {title} · {summary.data![key as keyof typeof indicators]}
                </Button>
              ))}
            </div>
            <p>
              Do primeiro trânsito à entrega:{" "}
              {summary.data.days === null
                ? "—"
                : summary.data.days.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " dias"}{" "}
              · Amostra: {summary.data.sample} pedidos
            </p>
            <details>
              <summary>Faturamento por dia de criação</summary>
              <Table
                rows={summary.data.byDay}
                rowKey={(r) => r.day}
                cols={[
                  { head: "Data", cell: (r) => r.day.split("-").reverse().join("/") },
                  { head: "Pedidos", cell: (r) => r.orders },
                  { head: "Bruto", cell: (r) => formatBrl(Number(r.gross)) },
                  { head: "Pago", cell: (r) => formatBrl(Number(r.paid)) },
                ]}
              />
            </details>
            <small>Atualizado em {fmtDate(summary.data.updatedAt)}</small>
          </>
        )
      )}
      <h3>Ranking</h3>
      <div className="order-tools">
        <Field label="Agrupar por">
          <Select value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="product">Produto</option>
            <option value="affiliate">Afiliado</option>
            <option value="operator">Criador do pedido</option>
          </Select>
        </Field>
        <Field label="Ordenar por">
          <Select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="orders">Quantidade</option>
            <option value="gross">Valor bruto</option>
          </Select>
        </Field>
      </div>
      {ranking.error && <Notice kind="error">{ranking.error}</Notice>}
      {ranking.loading ? (
        <Notice>Carregando ranking…</Notice>
      ) : (
        !ranking.error && (
          <Table
            rows={ranking.data?.rows ?? []}
            rowKey={(r) => r.id ?? "none"}
            cols={[
              { head: "Nome", cell: (r) => r.name ?? "Sem identificação" },
              { head: "Pedidos", cell: (r) => r.orders },
              { head: "Valor bruto", cell: (r) => formatBrl(Number(r.gross)) },
            ]}
          />
        )
      )}
    </Card>
  );
}
