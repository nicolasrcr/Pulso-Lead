import { useState } from "react";
import { Button, Card, saveTextFile,useAction,ActionMsg, Field, Input, Notice, Select, Table, fmtDate, useLoad } from "../ui";
import type { ApiClient } from "../api";
import { formatBrl } from "../format";

const indicators = {sent:"Enviados",pending:"Pagamentos pendentes",failed_delivery:"Falha de entrega",frustrated:"Frustrados",out_for_delivery:"Saiu para entrega", orders: "Pedidos", paid: "Pagos", delivered: "Entregues", overdue: "Inadimplentes", returned: "Devoluções" };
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
  const download=useAction();
  const [pagination,setPagination]=useState({scope:"",page:1});
  const scope=JSON.stringify([filters,group,sort]);
  const page=pagination.scope===scope?pagination.page:1;
  const ranking = useLoad(() => api.rankings({ ...filters, group, sort,page:String(page) }), [api, from, to, dimensions, group, sort,page]);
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
          operation:{label:"Operação",items:[{id:"internal",name:"Internos"},{id:"affiliate",name:"Afiliados"}]},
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
                ? "-"
                : summary.data.days.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " dias"}{" "}
              · Amostra: {summary.data.sample} pedidos
            </p>
            <details><summary>Prazo de entrega por UF</summary><Table rows={summary.data.byUf} rowKey={r=>r.uf??"sem-uf"} cols={[
              {head:"UF",cell:r=>r.uf??"Sem UF"},{head:"Entregas na amostra",cell:r=>r.sample},{head:"Dias corridos",cell:r=>r.days.toLocaleString("pt-BR",{maximumFractionDigits:1})}]}/></details>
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
            <option value="gross">Valor bruto</option><option value="paid">Pagos</option><option value="conversion">Conversão</option>
            <option value="frustration">Frustração</option><option value="after">Pós-pagos</option><option value="pre">Antecipados</option><option value="ticket">Ticket médio</option>
          </Select>
        </Field>
      </div>
      <div className="order-tools">
        <Button kind="secondary" disabled={download.busy} onClick={()=>download.run(async()=>{
          const file=await api.download("/v1/rankings?"+new URLSearchParams({...filters,group,sort,format:"csv"}));saveTextFile(file.filename,file.text);
        })}>Exportar ranking</Button>
        {page>1 && <Button onClick={()=>setPagination({scope,page:page-1})}>Página anterior</Button>}
        {ranking.data?.more && <Button disabled={ranking.loading} onClick={()=>setPagination({scope,page:page+1})}>Próxima página</Button>}
      </div><ActionMsg msg={download.msg}/>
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
              {head:"Pagos",cell:r=>r.paid},{head:"Pós-pagos",cell:r=>r.afterPay},{head:"Antecipados",cell:r=>r.prepaid},
              {head:"Conversão em pagamento",cell:r=>(r.paid/r.orders).toLocaleString("pt-BR",{style:"percent",maximumFractionDigits:1})},
              {head:"Frustração",cell:r=>(r.frustrated/r.orders).toLocaleString("pt-BR",{style:"percent",maximumFractionDigits:1})},
              {head:"Ticket médio",cell:r=>formatBrl(r.ticketCents)},
              { head: "Valor bruto", cell: (r) => formatBrl(Number(r.gross)) },
            ]}
          />
        )
      )}
    </Card>
  );
}
