import { describe, it, expect } from "vitest";
import { publicApiUrl } from "../src/api";

describe("URL pública da API (colada em plataformas de venda)", () => {
  it("usa a base da Edge Function, não o endereço do site", () => {
    expect(publicApiUrl("/v1/hooks/sales/abc", "https://p.supabase.co/functions/v1/api", "https://site.dev"))
      .toBe("https://p.supabase.co/functions/v1/api/v1/hooks/sales/abc");
  });
  it("sem base configurada (dev com proxy), usa a própria origem", () => {
    expect(publicApiUrl("/v1/hooks/sales/abc", "", "http://localhost:5173")).toBe("http://localhost:5173/v1/hooks/sales/abc");
  });
});
