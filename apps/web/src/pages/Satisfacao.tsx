import { useState } from "react";
import { ActionMsg, Button, Field, Input, Select, useAction, useLoad } from "../ui";
import type { ApiClient } from "../api";

const SCORES = Array.from({ length: 11 }, (_, i) => i);

/** Nota do cliente (0 a 10) para um pedido entregue; alimenta o NPS do painel. */
export function Satisfacao({ api, id }: { api: ApiClient; id: string }) {
  const cur = useLoad(() => api.satisfaction(id).catch(() => null), [api, id]);
  const act = useAction();
  const [score, setScore] = useState<string>("");
  const [comment, setComment] = useState("");
  const shown = score !== "" ? score : cur.data ? String(cur.data.score) : "";
  return (
    <section>
      <h3>Satisfação do cliente</h3>
      {cur.data && <p>Nota registrada: <strong>{cur.data.score}</strong>{cur.data.comment ? ` (${cur.data.comment})` : ""}</p>}
      <form onSubmit={(e) => { e.preventDefault(); act.run(async () => { await api.rateOrder(id, Number(shown), comment.trim() || undefined); setScore(""); setComment(""); cur.reload(); }, "Nota registrada."); }}
        style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap", alignItems: "flex-end" }}>
        <Field label="Nota de 0 a 10">
          <Select required value={shown} onChange={(e) => setScore(e.target.value)}>
            <option value="">Selecione</option>
            {SCORES.map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Field>
        <Field label="Comentário (opcional)"><Input maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
        <Button type="submit" busy={act.busy} disabled={shown === ""}>{cur.data ? "Atualizar nota" : "Registrar nota"}</Button>
      </form>
      <ActionMsg msg={act.msg} />
    </section>
  );
}
