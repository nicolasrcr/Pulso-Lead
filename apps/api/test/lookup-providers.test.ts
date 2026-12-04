import { describe, it, expect } from "vitest";
import { isValidCep, isValidCnpj, lookupCep, lookupCnpj, normalizeCnpj, ProviderDown, type FetchLike } from "../src/lookup/providers";

type Reply = { status: number; body?: unknown } | "down";
/** fetch falso por prefixo de URL; registra as URLs chamadas. */
function fake(routes: Record<string, Reply>) {
  const calls: string[] = [];
  const f: FetchLike = async (url) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.startsWith(k));
    const r = key ? routes[key]! : { status: 404, body: {} };
    if (r === "down") throw new TypeError("fetch failed");
    return { status: r.status, json: async () => r.body };
  };
  return { f, calls };
}
const BRASIL_CEP = "https://brasilapi.com.br/api/cep/v2/";
const VIACEP = "https://viacep.com.br/ws/";
const BRASIL_CNPJ = "https://brasilapi.com.br/api/cnpj/v1/";
const RECEITAWS = "https://receitaws.com.br/v1/cnpj/";

describe("validação", () => {
  it("CEP: 8 dígitos e não zerado", () => {
    expect(isValidCep("79017241")).toBe(true);
    expect(isValidCep("7901724")).toBe(false);
    expect(isValidCep("00000000")).toBe(false);
  });
  it("CNPJ numérico: dígitos verificadores", () => {
    expect(isValidCnpj("50250071000110")).toBe(true);
    expect(isValidCnpj("50250071000111")).toBe(false);
    expect(isValidCnpj("11111111111111")).toBe(false);
    expect(isValidCnpj(normalizeCnpj("50.250.071/0001-10"))).toBe(true);
  });
  it("CNPJ alfanumérico (IN RFB 2.229/2024)", () => {
    expect(isValidCnpj("12ABC34501DE35")).toBe(true); // exemplo oficial da Receita
    expect(isValidCnpj("12ABC34501DE36")).toBe(false);
    expect(normalizeCnpj("12.abc.345/01de-35")).toBe("12ABC34501DE35");
  });
});

describe("CEP", () => {
  it("BrasilAPI responde: usa e não chama o fallback", async () => {
    const { f, calls } = fake({ [BRASIL_CEP]: { status: 200, body: { state: "MS", city: "Campo Grande", neighborhood: "Jardim Anache", street: "Rua Bem Querer" } } });
    expect(await lookupCep(f, "79017241")).toEqual({ found: true, source: "brasilapi", data: { cep: "79017241", uf: "MS", city: "Campo Grande", district: "Jardim Anache", street: "Rua Bem Querer" } });
    expect(calls).toHaveLength(1);
  });
  it("BrasilAPI fora do ar: cai no ViaCEP", async () => {
    const { f } = fake({ [BRASIL_CEP]: "down", [VIACEP]: { status: 200, body: { uf: "DF", localidade: "Brasília", bairro: "Asa Sul", logradouro: "SBS Quadra 1" } } });
    const r = await lookupCep(f, "70070110");
    expect(r).toMatchObject({ found: true, source: "viacep", data: { uf: "DF", city: "Brasília" } });
  });
  it("BrasilAPI 404 e ViaCEP acha: usa o ViaCEP (bases diferentes)", async () => {
    const { f } = fake({ [BRASIL_CEP]: { status: 404, body: {} }, [VIACEP]: { status: 200, body: { uf: "SP", localidade: "São Paulo", bairro: "", logradouro: "" } } });
    expect(await lookupCep(f, "01001999")).toMatchObject({ found: true, source: "viacep" });
  });
  it("nenhum acha: não encontrado", async () => {
    const { f } = fake({ [BRASIL_CEP]: { status: 404, body: {} }, [VIACEP]: { status: 200, body: { erro: "true" } } });
    expect(await lookupCep(f, "99999999")).toEqual({ found: false });
  });
  it("todos fora do ar (5xx/429): ProviderDown", async () => {
    const { f } = fake({ [BRASIL_CEP]: { status: 503 }, [VIACEP]: { status: 429 } });
    await expect(lookupCep(f, "79017241")).rejects.toBeInstanceOf(ProviderDown);
  });
});

describe("CNPJ", () => {
  it("BrasilAPI: normaliza endereço, telefone e situação", async () => {
    const { f } = fake({ [BRASIL_CNPJ]: { status: 200, body: {
      razao_social: "MGA OUTLIER DIGITAL LTDA", nome_fantasia: "", descricao_situacao_cadastral: "ATIVA", cep: "79017241", uf: "MS",
      municipio: "CAMPO GRANDE", bairro: "JARDIM ANACHE", descricao_tipo_de_logradouro: "RUA", logradouro: "BEM QUERER", numero: "133", complemento: "", ddd_telefone_1: "6791081183",
    } } });
    expect(await lookupCnpj(f, "50250071000110")).toEqual({ found: true, source: "brasilapi", data: {
      cnpj: "50250071000110", legalName: "MGA OUTLIER DIGITAL LTDA", tradeName: "", status: "ATIVA", active: true,
      zip: "79017241", uf: "MS", city: "CAMPO GRANDE", district: "JARDIM ANACHE", street: "RUA BEM QUERER", number: "133", complement: "", phone: "6791081183",
    } });
  });
  it("BrasilAPI fora do ar: cai na ReceitaWS e marca inativo", async () => {
    const { f } = fake({ [BRASIL_CNPJ]: { status: 502 }, [RECEITAWS]: { status: 200, body: {
      nome: "EMPRESA X", fantasia: "X", situacao: "BAIXADA", cep: "79.017-241", uf: "MS", municipio: "CAMPO GRANDE", bairro: "CENTRO",
      logradouro: "RUA A", numero: "1", complemento: "", telefone: "(67) 9108-1183 / (67) 3333-0000",
    } } });
    const r = await lookupCnpj(f, "50250071000110");
    expect(r).toMatchObject({ found: true, source: "receitaws", data: { active: false, status: "BAIXADA", zip: "79017241", phone: "6791081183" } });
  });
  it("ReceitaWS status ERROR = não encontrado", async () => {
    const { f } = fake({ [BRASIL_CNPJ]: { status: 404, body: {} }, [RECEITAWS]: { status: 200, body: { status: "ERROR", message: "CNPJ inválido" } } });
    expect(await lookupCnpj(f, "50250071000110")).toEqual({ found: false });
  });
});
