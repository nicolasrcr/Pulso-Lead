import { useState } from "react";
import { CAPABILITIES, PRESETS } from "@pulso/domain";
import { ActionMsg, Badge, Button, Card, Field, Input, Notice, Select, Table, useAction, useLoad } from "../ui";
import type { PageProps } from "./types";

export function Equipe({ api, projectId, caps, me }: PageProps) {
  const list = useLoad(() => api.members(projectId), [api, projectId]);
  const act = useAction();
  const [preset, setPreset] = useState<Record<string, string>>({});
  const profiles = useLoad(() => api.profiles(), [api, projectId]);
  const [source, setSource] = useState(""),
    [name, setName] = useState(""),
    [selected, setSelected] = useState<string[]>([]);
  const custom = profiles.data?.profiles ?? [];
  const current = custom.find((p) => p.id === source);
  const can = caps.includes("users.manage");
  const admin =
    me?.user.platformAdmin ||
    me?.memberships.some(
      (m) =>
        m.status === "approved" &&
        ((m.role === "project_admin" && m.projectId === projectId) ||
          (m.role === "org_admin" && m.organizationId === me.projects.find((p) => p.id === projectId)?.organizationId)),
    );
  const project=me.projects.find(p=>p.id===projectId);
  const [identity,setIdentity]=useState(project?.identity??{name:project?.name??"",color:"#4338ca"});
  const presets = Object.keys(PRESETS);
  return (
    <Card title="Equipe">
      {list.error && <Notice kind="error">{list.error}</Notice>}
      <ActionMsg msg={act.msg} />
      {admin && (
        <Field label="Visualização inicial de pedidos neste projeto">
          <Select
            defaultValue={me.projects.find((p) => p.id === projectId)?.ordersView ?? "table"}
            disabled={act.busy}
            onChange={(e) => {
              const view = e.target.value as "table" | "board";
              act.run(async () => {
                await api.setOrdersView(projectId, view);
                window.dispatchEvent(new Event("pulso:project-settings"));
              }, "Preferência salva.");
            }}
          >
            <option value="board">Quadro Kanban</option>
            <option value="table">Tabela</option>
          </Select>
        </Field>
      )}
      {admin && <details><summary>Identidade do projeto</summary><form onSubmit={e=>{e.preventDefault();act.run(async()=>{
        await api.setIdentity(projectId,identity.name,identity.color);window.dispatchEvent(new Event("pulso:project-settings"));
      },"Identidade atualizada.");}}><Field label="Nome no seletor de projetos"><Input required maxLength={80} value={identity.name} onChange={e=>setIdentity({...identity,name:e.target.value})}/></Field>
      <Field label="Cor de identificação"><Input type="color" value={identity.color} onChange={e=>setIdentity({...identity,color:e.target.value})}/></Field>
      <Button disabled={act.busy}>Salvar identidade</Button></form></details>}
      {profiles.error && <Notice kind="error">{profiles.error}</Notice>}
      {admin && (
        <details>
          <summary>Perfis do projeto</summary>
          <Field label="Perfil de origem">
            <Select
              value={source}
              onChange={(e) => {
                const id = e.target.value,
                  p = custom.find((p) => p.id === id);
                setSource(id);
                setName(p?.name ?? "");
                setSelected(p?.capabilities ?? PRESETS[id] ?? []);
              }}
            >
              <option value="">Novo perfil</option>
              {presets.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
              {custom.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · v{p.version}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Nome do perfil">
            <Input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <fieldset>
            <legend>Permissões</legend>
            {CAPABILITIES.map((k) => (
              <label key={k} style={{ display: "block" }}>
                <input
                  type="checkbox"
                  checked={selected.includes(k)}
                  onChange={(e) => setSelected(e.target.checked ? [...selected, k] : selected.filter((v) => v !== k))}
                />
                {k}
              </label>
            ))}
          </fieldset>
          <Button
            disabled={!name.trim() || act.busy}
            onClick={() =>
              act.run(async () => {
                const r = await api.saveProfile(name, selected, current);
                setSource(r.id);
                profiles.reload();
              }, "Perfil salvo.")
            }
          >
            {current ? "Salvar nova versão" : "Criar perfil"}
          </Button>
        </details>
      )}
      <Table
        rows={list.data?.members ?? []}
        rowKey={(m) => m.id}
        empty="Sem membros."
        cols={[
          { head: "Nome", cell: (m) => m.name },
          { head: "E-mail", cell: (m) => m.email },
          { head: "Papel", cell: (m) => m.role },
          {
            head: "Status",
            cell: (m) => <Badge tone={m.approved ? "ok" : "warn"}>{m.approved ? "Aprovado" : "Pendente"}</Badge>,
          },
          { head: "Permissões", cell: (m) => m.capabilities.length },
          {
            head: "",
            cell: (m) =>
              can && (m.role === "operator" || m.role === "affiliate" || !m.approved) ? (
                <span style={{ display: "flex", gap: "var(--space-2)" }}>
                  <Select
                    aria-label="Perfil"
                    value={preset[m.id] ?? ""}
                    onChange={(e) => setPreset({ ...preset, [m.id]: e.target.value })}
                  >
                    <option value="">Perfil…</option>
                    {!m.approved &&
                      presets.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    {custom.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · v{p.version}
                      </option>
                    ))}
                  </Select>
                  <Button
                    disabled={act.busy || !preset[m.id]}
                    onClick={() =>
                      act.run(async () => {
                        const p = custom.find((p) => p.id === preset[m.id]);
                        if (p) await api.applyProfile(m.id, p);
                        else await api.approveMembership(m.id, preset[m.id]!);
                        list.reload();
                      }, "Aprovado.")
                    }
                  >
                    {m.approved ? "Aplicar" : "Aprovar"}
                  </Button>
                  {!m.approved && (
                    <Button
                      kind="danger"
                      disabled={act.busy}
                      onClick={() =>
                        act.run(async () => {
                          await api.rejectMembership(m.id);
                          list.reload();
                        }, "Rejeitado.")
                      }
                    >
                      Rejeitar
                    </Button>
                  )}
                </span>
              ) : null,
          },
        ]}
      />
    </Card>
  );
}
