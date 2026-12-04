// Consulta pública de CEP e CNPJ: BrasilAPI primeiro, um fallback por tipo. Puro (fetch injetável) e sem estado;
// o cache e o limite de uso ficam na rota (routes/lookup.ts).

export interface CepInfo { cep: string; uf: string; city: string; district: string; street: string }
export interface CnpjInfo {
  cnpj: string; legalName: string; tradeName: string; status: string; active: boolean;
  zip: string; uf: string; city: string; district: string; street: string; number: string; complement: string; phone: string;
}
export type Source = "brasilapi" | "viacep" | "receitaws";
export type LookupResult<T> = { found: true; data: T; source: Source } | { found: false };
export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ status: number; json(): Promise<unknown> }>;

/** Falha do provedor (rede, timeout, 5xx, 429, resposta inesperada): tenta o próximo. "Não encontrado" não é falha. */
export class ProviderDown extends Error {}

const TIMEOUT_MS = 4000;
const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const str = (s: unknown) => (typeof s === "string" ? s.trim() : "");

// ---------- validação ----------
export const normalizeCep = (raw: string) => digits(raw);
export const isValidCep = (cep: string) => /^\d{8}$/.test(cep) && cep !== "00000000";

/** CNPJ numérico ou alfanumérico (IN RFB 2.229/2024): 12 posições [0-9A-Z] + 2 dígitos verificadores. */
export const normalizeCnpj = (raw: string) => raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
export function isValidCnpj(cnpj: string): boolean {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) return false;
  const val = (c: string) => c.charCodeAt(0) - 48; // '0'..'9' → 0..9, 'A'..'Z' → 17..42
  const dv = (base: string) => {
    const w = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = [...base].reduce((s, c, i) => s + val(c) * w[i]!, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(cnpj.slice(0, 12));
  const d2 = dv(cnpj.slice(0, 12) + d1);
  return cnpj.slice(12) === `${d1}${d2}`;
}

async function getJson(f: FetchLike, url: string): Promise<{ status: number; body: any }> {
  let res;
  try {
    res = await f(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } });
  } catch {
    throw new ProviderDown(`sem resposta: ${url}`);
  }
  if (res.status === 429 || res.status >= 500) throw new ProviderDown(`${res.status}: ${url}`);
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

/** Executa os provedores em ordem: o primeiro que responder (achando ou não) decide; só "fora do ar" passa adiante. */
async function firstAnswer<T>(steps: (() => Promise<LookupResult<T>>)[]): Promise<LookupResult<T>> {
  let down = 0;
  let notFound = false;
  for (const step of steps) {
    try {
      const r = await step();
      if (r.found) return r;
      notFound = true; // segue para o próximo: as bases não são idênticas (CEP novo, por exemplo)
    } catch (e) {
      if (!(e instanceof ProviderDown)) throw e;
      down++;
    }
  }
  if (notFound) return { found: false };
  throw new ProviderDown(`${down} provedores indisponíveis`);
}

// ---------- CEP ----------
export function lookupCep(f: FetchLike, cep: string): Promise<LookupResult<CepInfo>> {
  return firstAnswer<CepInfo>([
    async () => {
      const { status, body } = await getJson(f, `https://brasilapi.com.br/api/cep/v2/${cep}`);
      if (status === 404 || status === 400) return { found: false };
      if (status !== 200 || !body?.state) throw new ProviderDown("brasilapi: resposta inesperada");
      return { found: true, source: "brasilapi", data: { cep, uf: str(body.state), city: str(body.city), district: str(body.neighborhood), street: str(body.street) } };
    },
    async () => {
      const { status, body } = await getJson(f, `https://viacep.com.br/ws/${cep}/json/`);
      if (status === 400 || body?.erro) return { found: false };
      if (status !== 200 || !body?.uf) throw new ProviderDown("viacep: resposta inesperada");
      return { found: true, source: "viacep", data: { cep, uf: str(body.uf), city: str(body.localidade), district: str(body.bairro), street: str(body.logradouro) } };
    },
  ]);
}

// ---------- CNPJ ----------
export function lookupCnpj(f: FetchLike, cnpj: string): Promise<LookupResult<CnpjInfo>> {
  return firstAnswer<CnpjInfo>([
    async () => {
      const { status, body } = await getJson(f, `https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
      if (status === 404 || status === 400) return { found: false };
      if (status !== 200 || !body?.razao_social) throw new ProviderDown("brasilapi: resposta inesperada");
      const status_ = str(body.descricao_situacao_cadastral).toUpperCase();
      const street = [str(body.descricao_tipo_de_logradouro), str(body.logradouro)].filter(Boolean).join(" ");
      return {
        found: true, source: "brasilapi",
        data: {
          cnpj, legalName: str(body.razao_social), tradeName: str(body.nome_fantasia), status: status_, active: status_ === "ATIVA",
          zip: digits(body.cep), uf: str(body.uf), city: str(body.municipio), district: str(body.bairro), street,
          number: str(body.numero), complement: str(body.complemento), phone: digits(body.ddd_telefone_1),
        },
      };
    },
    async () => {
      const { status, body } = await getJson(f, `https://receitaws.com.br/v1/cnpj/${cnpj}`);
      if (body?.status === "ERROR") return { found: false };
      if (status !== 200 || !body?.nome) throw new ProviderDown("receitaws: resposta inesperada");
      const status_ = str(body.situacao).toUpperCase();
      return {
        found: true, source: "receitaws",
        data: {
          cnpj, legalName: str(body.nome), tradeName: str(body.fantasia), status: status_, active: status_ === "ATIVA",
          zip: digits(body.cep), uf: str(body.uf), city: str(body.municipio), district: str(body.bairro), street: str(body.logradouro),
          number: str(body.numero), complement: str(body.complemento), phone: digits(str(body.telefone).split("/")[0]),
        },
      };
    },
  ]);
}
