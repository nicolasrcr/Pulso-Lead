import { useState } from "react";
import type { PageProps } from "./types";
import { Button, Card, Field, Input, Notice, ActionMsg, useAction, useLoad, fmtDate } from "../ui";

export function Avisos({ api, projectId, me }: PageProps) {
  const [term, setTerm] = useState(""),
    [pages, setPages] = useState<string[]>([]);
  const [draft, setDraft] = useState({ title: "", body: "", category: "Atualização", urgent: false });
  const [editing, setEditing] = useState(false);
  const act = useAction();
  const before = pages.at(-1);
  const list = useLoad(() => api.notices(term, before), [api, projectId, term, before]);
  const notify = () => {
    list.reload();
    window.dispatchEvent(new Event("pulso:notices"));
  };
  const org = me.projects.find((p) => p.id === projectId)?.organizationId;
  const admin =
    me.user.platformAdmin ||
    me.memberships.some(
      (m) =>
        m.status === "approved" &&
        ((m.role === "org_admin" && m.organizationId === org) || (m.role === "project_admin" && m.projectId === projectId)),
    );
  return (
    <Card
      title="Central de avisos"
      actions={admin && <Button onClick={() => setEditing(!editing)}>{editing ? "Fechar" : "Novo aviso"}</Button>}
    >
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            act.run(async () => {
              await api.publishNotice(draft);
              setEditing(false);
              setDraft({ title: "", body: "", category: "Atualização", urgent: false });
              setTerm("");
              setPages([]);
              notify();
            }, "Aviso publicado.");
          }}
        >
          <Field label="Título">
            <Input
              required
              maxLength={120}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </Field>
          <Field label="Categoria">
            <Input
              required
              maxLength={60}
              value={draft.category}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })}
            />
          </Field>
          <Field label="Comunicado">
            <textarea
              required
              maxLength={4000}
              value={draft.body}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            />
          </Field>
          <Field label="Urgente">
            <input
              type="checkbox"
              checked={draft.urgent}
              onChange={(e) => setDraft({ ...draft, urgent: e.target.checked })}
            />
          </Field>
          <Button disabled={act.busy}>Publicar para este projeto</Button>
        </form>
      )}
      <Field label="Pesquisar avisos">
        <Input
          maxLength={100}
          value={term}
          onChange={(e) => {
            setPages([]);
            setTerm(e.target.value);
          }}
        />
      </Field>
      <ActionMsg msg={act.msg} />
      {list.error && <Notice kind="error">{list.error}</Notice>}
      {list.loading ? (
        <Notice>Carregando avisos…</Notice>
      ) : (
        list.data?.notices.map((n) => (
          <article key={n.id}>
            <h3>{n.title}</h3>
            <small>
              {n.category} · {n.author} · {fmtDate(n.publishedAt)} {n.urgent && "· Urgente"}
            </small>
            <p style={{ whiteSpace: "pre-wrap" }}>{n.body}</p>
            {n.acknowledged ? (
              <span>Ciência registrada</span>
            ) : (
              <Button
                disabled={act.busy}
                onClick={() =>
                  act.run(async () => {
                    await api.acknowledgeNotice(n.id);
                    notify();
                  }, "Ciência registrada.")
                }
              >
                Registrar ciência
              </Button>
            )}
          </article>
        ))
      )}
      {!list.loading && list.data?.notices.length === 0 && <Notice>Nenhum aviso encontrado.</Notice>}
      {pages.length > 0 && <Button onClick={() => setPages((p) => p.slice(0, -1))}>Anterior</Button>}
      {list.data?.next && (
        <Button disabled={list.loading} onClick={() => setPages([...pages, list.data!.next!])}>
          Próxima página
        </Button>
      )}
    </Card>
  );
}
