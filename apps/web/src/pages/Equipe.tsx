import { useState } from "react";
import { CAPABILITIES, PRESETS } from "@pulso/domain";
import { ActionMsg, Badge, Button, Card, Field, Input, Notice, PasswordInput, SecretOnce, Select, Table, useAction, useLoad } from "../ui";
import type { PageProps } from "./types";

const ROLE_LABEL: Record<string, string> = { org_admin: "Administrador da organização", project_admin: "Administrador do projeto", operator: "Operador", affiliate: "Afiliado" };
type Role = "org_admin" | "project_admin" | "operator" | "affiliate";

/** Senha temporária legível (sem 0/O/1/l), 14 caracteres. O membro troca depois. */
function tempPassword(): string {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint32Array(14));
  return [...r].map((n) => a[n % a.length]).join("");
}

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
  const orgId = me.projects.find((p) => p.id === projectId)?.organizationId;
  const orgAdmin = me?.user.platformAdmin || me?.memberships.some((m) => m.status === "approved" && m.role === "org_admin" && m.organizationId === orgId);
  const roles: Role[] = orgAdmin ? ["operator", "affiliate", "project_admin", "org_admin"] : ["operator", "affiliate"];
  const blank = { email: "", name: "", password: "", role: "operator" as Role, perfil: "" };
  const [nm, setNm] = useState(blank);
  const [access, setAccess] = useState<{ label: string; value: string } | null>(null);
  const adminRole = nm.role === "org_admin" || nm.role === "project_admin";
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
      <Button busy={act.busy}>Salvar identidade</Button></form></details>}
      {(admin || can) && (
        <details open={!list.data?.members?.length}>
          <summary>Adicionar membro</summary>
          {access && <SecretOnce label={access.label} value={access.value} onClose={() => setAccess(null)} />}
          <form onSubmit={(e) => { e.preventDefault(); act.run(async () => {
            const p = custom.find((x) => x.id === nm.perfil);
            const r = await api.addTeamMember({ email: nm.email.trim(), name: nm.name.trim(), password: nm.password || undefined, role: nm.role,
              ...(adminRole || !nm.perfil ? {} : p ? { profileId: p.id, profileVersion: p.version } : { preset: nm.perfil }) });
            setAccess(r.createdUser && nm.password
              ? { label: `Acesso de ${nm.name.trim()}`, value: `E-mail: ${nm.email.trim()}\nSenha temporária: ${nm.password}` }
              : null);
            setNm(blank); list.reload();
          }, "Membro adicionado. Se o e-mail já tinha conta, ele entra com a senha que já usa."); }}
            style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: "var(--space-3)", alignItems: "end" }}>
            <Field label="Nome"><Input required maxLength={120} value={nm.name} onChange={(e) => setNm({ ...nm, name: e.target.value })} /></Field>
            <Field label="E-mail"><Input required type="email" maxLength={200} autoComplete="off" value={nm.email} onChange={(e) => setNm({ ...nm, email: e.target.value })} /></Field>
            <Field label="Senha temporária" hint="Mínimo de 10 caracteres. Se o e-mail já tiver conta, a senha dele é mantida.">
              <PasswordInput minLength={10} maxLength={200} autoComplete="new-password" value={nm.password} onChange={(e) => setNm({ ...nm, password: e.target.value })} />
            </Field>
            <div><Button type="button" kind="secondary" onClick={() => setNm({ ...nm, password: tempPassword() })}>Gerar senha</Button></div>
            <Field label="Papel"><Select value={nm.role} onChange={(e) => setNm({ ...nm, role: e.target.value as Role, perfil: "" })}>
              {roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
            {!adminRole && <Field label="Perfil de permissões"><Select value={nm.perfil} onChange={(e) => setNm({ ...nm, perfil: e.target.value })}>
              <option value="">Sem permissões extras</option>
              {presets.map((k) => <option key={k} value={k}>{k}</option>)}
              {custom.map((p) => <option key={p.id} value={p.id}>{p.name} · v{p.version}</option>)}</Select></Field>}
            {adminRole && <Notice>{nm.role === "org_admin" ? "Acesso total a todos os projetos da organização." : "Acesso total a este projeto."}</Notice>}
            <div><Button type="submit" busy={act.busy} disabled={!nm.email || !nm.name}>Adicionar</Button></div>
          </form>
        </details>
      )}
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
          { head: "Papel", cell: (m) => ROLE_LABEL[m.role] ?? m.role },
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
