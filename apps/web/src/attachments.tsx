// Anexos do pedido (referência V2: imagem PNG/JPG até 5 MB ou áudio). O servidor revalida tipo, assinatura e tamanho.
import { useEffect, useState } from "react";
import type { ApiClient, Attachment } from "./api";
import { ActionMsg, Button, Notice, useAction, useLoad } from "./ui";
import { UserError } from "./errors";

export const ACCEPT = "image/png,image/jpeg,audio/mpeg,audio/ogg,audio/webm,audio/mp4,audio/wav";
export const MAX_ATTACHMENTS = 5;
const AUDIO = ["audio/mpeg", "audio/ogg", "audio/webm", "audio/mp4", "audio/wav"];

/** Mensagem de erro do arquivo, ou null se pode enviar. Mesmos limites do banco. */
export function fileProblem(f: { type: string; size: number; name: string }): string | null {
  if (f.type === "image/png" || f.type === "image/jpeg") return f.size > 5 * 1024 * 1024 ? `${f.name}: imagem acima de 5 MB.` : null;
  if (AUDIO.includes(f.type)) return f.size > 10 * 1024 * 1024 ? `${f.name}: áudio acima de 10 MB.` : null;
  return `${f.name}: use PNG, JPG ou áudio (MP3, OGG, WEBM, M4A, WAV).`;
}
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function Preview({ api, a }: { api: Pick<ApiClient, "attachmentBlob">; a: Attachment }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true, u: string | null = null;
    api.attachmentBlob(a.id).then((b) => { if (!alive) return; u = URL.createObjectURL(b); setUrl(u); }, () => {});
    return () => { alive = false; if (u) URL.revokeObjectURL(u); };
  }, [api, a.id]);
  if (!url) return <small>Carregando…</small>;
  return a.kind === "image"
    ? <a href={url} target="_blank" rel="noopener noreferrer" title="Abrir em tamanho real"><img src={url} alt={a.fileName} style={{ maxWidth: "10rem", maxHeight: "8rem", borderRadius: "var(--radius-sm)", display: "block" }} /></a>
    : <audio controls src={url} preload="metadata" aria-label={a.fileName} />;
}

export function OrderAttachments({ api, orderId, canEdit }: { api: Pick<ApiClient, "attachments" | "uploadAttachment" | "attachmentBlob" | "deleteAttachment">; orderId: string; canEdit: boolean }) {
  const list = useLoad(() => api.attachments(orderId), [api, orderId]);
  const act = useAction();
  const items = list.data?.attachments ?? [];
  return (
    <section aria-label="Anexos do pedido">
      <h3>Anexos</h3>
      {list.error && <Notice kind="error">{list.error}</Notice>}
      {!list.loading && items.length === 0 && <p className="ui-field-note">Nenhum anexo.</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-3)", alignItems: "flex-start" }}>
        {items.map((a) => (
          <figure key={a.id} style={{ margin: 0, display: "grid", gap: "var(--space-1, 4px)" }}>
            <Preview api={api} a={a} />
            <figcaption><small>{a.fileName} · {kb(a.sizeBytes)}{a.author ? ` · ${a.author}` : ""}</small></figcaption>
            {canEdit && <Button kind="secondary" busy={act.busy} onClick={() => { if (confirm(`Remover o anexo ${a.fileName}?`)) act.run(async () => { await api.deleteAttachment(a.id); list.reload(); }, "Anexo removido."); }}>Remover</Button>}
          </figure>
        ))}
      </div>
      {canEdit && items.length < MAX_ATTACHMENTS && (
        <label className="ui-field" style={{ marginTop: "var(--space-2)" }}>
          <span>Adicionar anexo (imagem PNG/JPG até 5 MB ou áudio até 10 MB)</span>
          <input type="file" accept={ACCEPT} disabled={act.busy} onChange={(e) => {
            const f = e.target.files?.[0]; e.target.value = "";
            if (!f) return;
            const p = fileProblem(f);
            act.run(async () => { if (p) throw new UserError(p); await api.uploadAttachment(orderId, f); list.reload(); }, "Anexo enviado.");
          }} />
        </label>
      )}
      <ActionMsg msg={act.msg} />
    </section>
  );
}
