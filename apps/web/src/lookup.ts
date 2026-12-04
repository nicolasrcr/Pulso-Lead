// Consulta automática de CEP/CNPJ ao terminar de digitar. A API (GET /v1/lookup/...) faz cache e fallback de provedor;
// aqui só disparamos quando o valor está completo e válido, e devolvemos o resultado para a tela preencher o que estiver vazio.
import { useEffect, useRef, useState } from "react";
import type { ApiClient, CepInfo, CnpjInfo } from "./api";
import { ApiError } from "./api";

export const cepDigits = (v: string) => v.replace(/\D/g, "");
export const cnpjChars = (v: string) => v.toUpperCase().replace(/[^0-9A-Z]/g, "");
export const isCepComplete = (v: string) => /^\d{8}$/.test(cepDigits(v)) && cepDigits(v) !== "00000000";

/** CNPJ numérico ou alfanumérico (IN RFB 2.229/2024): 12 posições [0-9A-Z] + 2 dígitos verificadores. */
export function isValidCnpj(v: string): boolean {
  const c = cnpjChars(v);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(.)\1{13}$/.test(c)) return false;
  const dv = (base: string) => {
    const w = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = [...base].reduce((s, ch, i) => s + (ch.charCodeAt(0) - 48) * w[i]!, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(c.slice(0, 12));
  return c.slice(12) === `${d1}${dv(c.slice(0, 12) + d1)}`;
}

export type LookupState = { status: "idle" | "loading" | "ok" | "not_found" | "invalid" | "error"; stale?: boolean };

/** Mensagem curta para o `hint`/`error` do Field. */
export function lookupNote(s: LookupState, kind: "CEP" | "CNPJ"): { hint?: string; error?: string } {
  switch (s.status) {
    case "loading": return { hint: `Consultando ${kind}…` };
    case "ok": return s.stale ? { hint: "Dados preenchidos do cache (consulta pública indisponível agora). Confira." } : { hint: "Preenchido automaticamente. Confira." };
    case "not_found": return { error: `${kind} não encontrado. Preencha manualmente.` };
    case "invalid": return { error: `${kind} inválido.` };
    case "error": return { hint: "Consulta indisponível no momento. Preencha manualmente." };
    default: return {};
  }
}

function useAutoLookup<T>(value: string, key: (v: string) => string | null, invalid: (v: string) => boolean, run: (k: string) => Promise<{ data: T; stale: boolean }>, onFound: (d: T) => void): LookupState {
  const [state, setState] = useState<LookupState>({ status: "idle" });
  const last = useRef<string | null>(null);
  const found = useRef(onFound);
  found.current = onFound;
  const k = key(value);
  const bad = invalid(value);
  useEffect(() => {
    if (bad) { last.current = null; setState({ status: "invalid" }); return; }
    if (!k) { last.current = null; setState({ status: "idle" }); return; }
    if (k === last.current) return; // mesmo valor: não consulta de novo nem sobrescreve o que foi editado
    last.current = k;
    let alive = true;
    setState({ status: "loading" });
    run(k).then(
      (r) => { if (!alive) return; found.current(r.data); setState({ status: "ok", stale: r.stale }); },
      (e) => { if (!alive) return; setState({ status: e instanceof ApiError && e.status === 404 ? "not_found" : "error" }); },
    );
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k, bad]);
  return state;
}

export function useCepLookup(api: Pick<ApiClient, "lookupCep">, value: string, onFound: (d: CepInfo) => void) {
  return useAutoLookup(value, (v) => (isCepComplete(v) ? cepDigits(v) : null), () => false, (k) => api.lookupCep(k), onFound);
}

export function useCnpjLookup(api: Pick<ApiClient, "lookupCnpj">, value: string, onFound: (d: CnpjInfo) => void) {
  const complete = (v: string) => cnpjChars(v).length === 14;
  return useAutoLookup(value, (v) => (complete(v) && isValidCnpj(v) ? cnpjChars(v) : null), (v) => complete(v) && !isValidCnpj(v), (k) => api.lookupCnpj(k), onFound);
}

/** Preenche só os campos vazios do formulário: nunca sobrescreve o que o colaborador já digitou. */
export function fillEmpty<F extends Record<string, unknown>>(form: F, patch: Partial<Record<keyof F, string>>): F {
  const out = { ...form };
  for (const [k, v] of Object.entries(patch) as [keyof F, string | undefined][]) {
    if (v && String(out[k] ?? "").trim() === "") out[k] = v as F[keyof F];
  }
  return out;
}
