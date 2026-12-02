import { describe, it, expect } from "vitest";
import { JtApiError, makeFetchTransport } from "../src/jt/adapter";

const req = { url: "https://x.test/a", headers: { a: "b" }, body: "bizContent=1" };

describe("J&T transporte HTTP: timeout", () => {
  it("aborta e lança JtApiError('timeout') quando a J&T não responde", async () => {
    const hang: typeof fetch = (_u, init) => new Promise((_res, rej) => {
      init!.signal!.addEventListener("abort", () => rej(init!.signal!.reason));
    });
    const t = makeFetchTransport({ timeoutMs: 20, fetchImpl: hang });
    const t0 = Date.now();
    const e = await t(req).catch((x) => x);
    expect(e).toBeInstanceOf(JtApiError);
    expect(e.code).toBe("timeout");
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("repassa o signal ao fetch e não segue redirect", async () => {
    let seen: RequestInit | undefined;
    const ok: typeof fetch = async (_u, init) => { seen = init; return new Response(JSON.stringify({ code: "1" }), { status: 200 }); };
    const r = await makeFetchTransport({ fetchImpl: ok })(req);
    expect(r).toEqual({ status: 200, json: { code: "1" } });
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
    expect(seen?.redirect).toBe("manual");
  });

  it("falha de rede vira JtApiError('rede'), sem vazar a causa nativa", async () => {
    const boom: typeof fetch = async () => { throw new TypeError("fetch failed"); };
    const e = await makeFetchTransport({ fetchImpl: boom })(req).catch((x) => x);
    expect(e).toBeInstanceOf(JtApiError);
    expect(e.code).toBe("rede");
  });

  it("corpo não-JSON continua virando {}", async () => {
    const html: typeof fetch = async () => new Response("<html>", { status: 502 });
    expect(await makeFetchTransport({ fetchImpl: html })(req)).toEqual({ status: 502, json: {} });
  });
});
