import { describe, expect, it } from "vitest";
import { fillEmpty, isCepComplete, isValidCnpj, lookupNote } from "../src/lookup";

describe("consulta automática de CEP/CNPJ", () => {
  it("CEP dispara só com 8 dígitos", () => {
    expect(isCepComplete("79017-241")).toBe(true);
    expect(isCepComplete("7901724")).toBe(false);
    expect(isCepComplete("00000-000")).toBe(false);
  });
  it("CNPJ numérico e alfanumérico com dígitos verificadores", () => {
    expect(isValidCnpj("50.250.071/0001-10")).toBe(true);
    expect(isValidCnpj("50.250.071/0001-11")).toBe(false);
    expect(isValidCnpj("12.ABC.345/01DE-35")).toBe(true);
    expect(isValidCnpj("00000000000000")).toBe(false);
  });
  it("preenche só o que está vazio", () => {
    const form = { uf: "", city: "Corumbá", street: "  ", number: "10" };
    expect(fillEmpty(form, { uf: "MS", city: "Campo Grande", street: "Rua Bem Querer", number: "133" }))
      .toEqual({ uf: "MS", city: "Corumbá", street: "Rua Bem Querer", number: "10" });
  });
  it("mensagens do campo", () => {
    expect(lookupNote({ status: "not_found" }, "CEP").error).toMatch(/não encontrado/);
    expect(lookupNote({ status: "invalid" }, "CNPJ").error).toBe("CNPJ inválido.");
    expect(lookupNote({ status: "ok", stale: true }, "CEP").hint).toMatch(/cache/);
    expect(lookupNote({ status: "idle" }, "CEP")).toEqual({});
  });
});
