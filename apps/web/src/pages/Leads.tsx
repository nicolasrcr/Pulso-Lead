import { useState } from "react";
import { LEAD_STATUS_OPTIONS, leadStatusLabel, sourceLabel } from "../format";
import { ActionMsg, Badge, Button, Card, Field, Input, Select, Table, byText, fmtDate, useAction, useLoad } from "../ui";
import type { Lead } from "../api";
import type { PageProps } from "./types";

const TONE: Record<string, "muted" | "ok" | "warn" | "bad"> = { novo: "muted", contatado: "warn", qualificado: "warn", convertido: "ok", perdido: "bad" };

export function Leads({ api, projectId, caps }: PageProps) {
  const [filter, setFilter] = useState("");
  const leads = useLoad(() => api.leads(filter || undefined), [api, projectId, filter]);
  const aff = useLoad(() => api.affiliates().catch(() => ({ affiliates: [] })), [api, projectId]);
  const create = useAction(), change = useAction();
  const [f, setF] = useState({ name: "", phone: "", source: "", affiliateId: "" });
  const canWrite = caps.some((c) => ["orders.create", "orders.edit", "orders.read_all"].includes(c));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    create.run(async () => {
      await api.createLead({ name: f.name, ...(f.phone ? { phone: f.phone } : {}), ...(f.source ? { source: f.source } : {}), ...(f.affiliateId ? { affiliateId: f.affiliateId } : {}) });
      setF({ name: "", phone: "", source: "", affiliateId: "" });
      leads.reload();
    }, "Lead cadastrado.");
  };
  const move = (l: Lead, status: string) => change.run(async () => { await api.updateLead(l.id, { status }); leads.reload(); });

  return (
    <div>
      {canWrite && (
        <Card title="Novo lead">
          <form onSubmit={submit} style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap", alignItems: "flex-end" }}>
            <Field label="Nome"><Input required maxLength={120} value={f.name} onChange={set("name")} /></Field>
            <Field label="Telefone" hint="Aparece mascarado depois de salvo."><Input inputMode="tel" maxLength={30} value={f.phone} onChange={set("phone")} /></Field>
            <Field label="Origem" hint="Ex.: whatsapp, site, indicacao. Vazio = manual."><Input pattern="[a-z0-9_\-]{1,40}" maxLength={40} value={f.source} onChange={set("source")} /></Field>
            <Field label="Afiliado (opcional)">
              <Select value={f.affiliateId} onChange={set("affiliateId")}>
                <option value="">Nenhum</option>
                {aff.data?.affiliates.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
            <Button type="submit" busy={create.busy} disabled={!f.name.trim()}>Cadastrar</Button>
          </form>
          <ActionMsg msg={create.msg} />
        </Card>
      )}
      <Card title="Leads" actions={
        <Field label="Status">
          <Select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">Todos</option>
            {LEAD_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{leadStatusLabel(s)}</option>)}
          </Select>
        </Field>
      }>
        <ActionMsg msg={change.msg} />
        <Table loading={leads.loading} error={leads.error} onRetry={leads.reload} rows={leads.data?.items ?? []} rowKey={(l) => l.id} pageSize={20}
          empty={filter ? "Nenhum lead com esse status." : "Nenhum lead cadastrado ainda."} cols={[
            { head: "Nome", sort: byText((l: Lead) => l.name), cell: (l) => l.name },
            { head: "Telefone", cell: (l) => l.phone ?? "Sem telefone" },
            { head: "Origem", sort: byText((l: Lead) => l.source), cell: (l) => sourceLabel(l.source) },
            { head: "Status", cell: (l) => canWrite
                ? <Select aria-label={`Status de ${l.name}`} value={l.status} disabled={change.busy} onChange={(e) => move(l, e.target.value)}>
                    {LEAD_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{leadStatusLabel(s)}</option>)}
                  </Select>
                : <Badge tone={TONE[l.status] ?? "muted"}>{leadStatusLabel(l.status)}</Badge> },
            { head: "1º contato", cell: (l) => (l.firstContactAt ? fmtDate(l.firstContactAt) : "Sem contato") },
            { head: "Criado em", cell: (l) => fmtDate(l.createdAt) },
          ]} />
      </Card>
    </div>
  );
}
