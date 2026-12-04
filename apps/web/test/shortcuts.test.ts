import { describe, expect, it } from "vitest";
import { normalizeDensity, shouldFocusSearch } from "../src/shortcuts";

const ev = (key: string, tag = "BODY", extra: Record<string, unknown> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: tag, isContentEditable: false }, ...extra });

describe("atalho '/' para a busca", () => {
  it("'/' fora de campo foca a busca", () => expect(shouldFocusSearch(ev("/"))).toBe(true));
  it("'/' digitado dentro de campo não é capturado", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) expect(shouldFocusSearch(ev("/", tag))).toBe(false);
    expect(shouldFocusSearch(ev("/", "DIV", { target: { tagName: "DIV", isContentEditable: true } }))).toBe(false);
  });
  it("com Ctrl, Cmd ou Alt não é capturado (atalho do navegador)", () => {
    expect(shouldFocusSearch(ev("/", "BODY", { ctrlKey: true }))).toBe(false);
    expect(shouldFocusSearch(ev("/", "BODY", { metaKey: true }))).toBe(false);
    expect(shouldFocusSearch(ev("/", "BODY", { altKey: true }))).toBe(false);
  });
  it("outras teclas não fazem nada", () => expect(shouldFocusSearch(ev("a"))).toBe(false));
});

describe("densidade", () => {
  it("aceita só os dois modos; o resto vira confortável", () => {
    expect(normalizeDensity("compact")).toBe("compact");
    expect(normalizeDensity("comfortable")).toBe("comfortable");
    expect(normalizeDensity("x")).toBe("comfortable");
    expect(normalizeDensity(null)).toBe("comfortable");
  });
});
