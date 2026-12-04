import { Analise } from "./Analise";
import { formatBps, formatBrl, formatDays, formatMinutes, sourceLabel } from "../format";
import { volumeMessage } from "../volume";
import { Button, Card, Notice, Table, useLoad, useAction, ActionMsg } from "../ui";
import type { ApiClient } from "../api";

const Stat = ({ k, v }: { k: string; v: string }) => (
  <div style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", padding: "var(--space-3)", minWidth: 140 }}>
    <div style={{ color: "var(--color-muted)", fontSize: 13 }}>{k}</div><div style={{ fontSize: 20, fontWeight: 600 }}>{v}</div>
  </div>
);

export function Painel({ api, projectId, caps,onReport }: { api: ApiClient; projectId: string; caps: string[];onReport?:(q:Record<string,string>)=>void }) {
  const dash = useLoad(() => caps.includes("dashboard.full") ? api.dashboard() : Promise.resolve(null), [api, projectId]);
  const kanban = useLoad(() => api.kanban(), [api, projectId]);
  const volume = useLoad(() => caps.some(c=>["orders.read_all","orders.create","users.manage","dashboard.full"].includes(c)) ? api.volume() : Promise.resolve(null), [api, projectId]);
  const act = useAction();
  const vmsg = volume.data ? volumeMessage(volume.data) : null;
  const d = dash.data;
  return (
    <div>
      {onReport && caps.some(c=>["dashboard.full","dashboard.own","reports.read"].includes(c)) && <Analise api={api} projectId={projectId} caps={caps} onReport={onReport}/>}
      {vmsg && <Notice kind={vmsg.level === "danger" ? "error" : "info"}>{vmsg.text}</Notice>}
      {dash.error && <Notice kind="error">{dash.error}</Notice>}
      {d?.anyStale && <Notice kind="error">Alguns números estão desatualizados.{" "}
        {caps.includes("dashboard.full") && <Button kind="secondary" busy={act.busy} onClick={() => act.run(async () => { await api.refreshDashboard(); dash.reload(); })}>Atualizar agora</Button>}</Notice>}
      <ActionMsg msg={act.msg} />
      {d && (
        <>
          <div style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap", marginBottom: "var(--space-4)" }}>
            <Stat k="Pedidos" v={String(d.total.orders)} /><Stat k="Bruto" v={formatBrl(d.total.grossCents)} /><Stat k="Pago" v={formatBrl(d.total.paidCents)} />
            <Stat k="Conversão" v={formatBps(d.total.rates.conversionBps)} /><Stat k="Entrega" v={formatBps(d.total.rates.deliveryBps)} />
            <Stat k="Devolução" v={formatBps(d.total.rates.returnBps)} /><Stat k="Inadimplência" v={formatBps(d.total.rates.overdueBps)} />
          </div>
          {d.total.kpis && (
            <Card title="Indicadores de vendas">
              <div style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap" }}>
                <Stat k="Ticket médio" v={formatBrl(d.total.kpis.ticketCents)} /><Stat k="Ticket médio pago" v={formatBrl(d.total.kpis.paidTicketCents)} />
                <Stat k="Taxa de fechamento" v={formatBps(d.total.rates.conversionBps)} /><Stat k="Taxa de perda" v={formatBps(d.total.rates.lossBps)} />
                <Stat k="Ciclo de vendas" v={formatDays(d.total.kpis.cycleDaysX10)} />
                <Stat k="Pipeline em aberto" v={`${formatBrl(d.total.kpis.pipelineCents)} (${d.total.kpis.pipelineOrders})`} />
              </div>
            </Card>
          )}
          {d.affiliates && (
            <Card title="Afiliados">
              <div style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap" }}>
                <Stat k="Ativos no período" v={String(d.affiliates.active)} /><Stat k="Pago por afiliado" v={formatBrl(d.affiliates.paidPerAffiliateCents)} />
                <Stat k="Retenção" v={formatBps(d.affiliates.retention.retentionBps)} /><Stat k="Churn" v={formatBps(d.affiliates.retention.churnBps)} />
                <Stat k="Novos" v={String(d.affiliates.retention.newcomers)} />
              </div>
              <p style={{ color: "var(--color-muted)", fontSize: 13 }}>Retenção e churn comparam com o período anterior de mesmo tamanho ({d.affiliates.retention.previous} afiliados ativos nele).</p>
            </Card>
          )}
          {d.bySource && (
            <Card title="Origem dos pedidos">
              <Table rows={d.bySource} rowKey={(r) => r.source} empty="Sem pedidos no período." cols={[
                { head: "Origem", cell: (r) => sourceLabel(r.source) }, { head: "Pedidos", align: "right", cell: (r) => r.orders },
                { head: "Pago", align: "right", cell: (r) => formatBrl(r.paidCents) }, { head: "Fechamento", align: "right", cell: (r) => formatBps(r.rates.conversionBps) },
              ]} />
            </Card>
          )}
          {d.leads && (
            <Card title="Funil de leads">
              <div style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap" }}>
                <Stat k="Leads" v={String(d.leads.total)} /><Stat k="Convertidos" v={String(d.leads.converted)} /><Stat k="Conversão de leads" v={formatBps(d.leads.conversionBps)} />
                <Stat k="Perdidos" v={formatBps(d.leads.lostBps)} /><Stat k="Tempo até o 1º contato" v={d.leads.contacted ? formatMinutes(d.leads.avgResponseMinutes) : "Sem contato"} />
              </div>
              {d.leads.bySource.length > 0 && (
                <Table rows={d.leads.bySource} rowKey={(r) => r.source} cols={[
                  { head: "Origem do lead", cell: (r) => sourceLabel(r.source) }, { head: "Leads", align: "right", cell: (r) => r.total }, { head: "Convertidos", align: "right", cell: (r) => r.converted },
                ]} />
              )}
            </Card>
          )}
          {d.satisfaction && (
            <Card title="Satisfação (NPS)">
              <div style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap" }}>
                <Stat k="NPS" v={d.satisfaction.responses ? String(d.satisfaction.nps) : "Sem respostas"} /><Stat k="Respostas" v={String(d.satisfaction.responses)} />
                <Stat k="Promotores" v={String(d.satisfaction.promoters)} /><Stat k="Neutros" v={String(d.satisfaction.passives)} /><Stat k="Detratores" v={String(d.satisfaction.detractors)} />
              </div>
            </Card>
          )}
          <Card title="Por projeto">
            <Table rows={d.byProject} rowKey={(r) => r.projectId} cols={[
              { head: "Projeto", cell: (r) => r.name }, { head: "Pedidos", align: "right", cell: (r) => r.orders },
              { head: "Pago", align: "right", cell: (r) => formatBrl(r.paidCents) }, { head: "Conversão", align: "right", cell: (r) => formatBps(r.rates.conversionBps) },
            ]} />
          </Card>
        </>
      )}
      <Card title="Kanban">
        {kanban.error && <Notice kind="error">{kanban.error}</Notice>}
        <div style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap" }}>
          {kanban.data?.buckets.map((b) => <Stat key={b.key} k={b.label} v={String(b.count)} />)}
        </div>
      </Card>
    </div>
  );
}
