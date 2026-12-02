import { describe, it, expect } from "vitest";
import { mapLimit } from "../src/concurrency";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("mapLimit", () => {
  it("nunca excede o limite e processa todos os itens", async () => {
    let running = 0, peak = 0;
    const seen: number[] = [];
    await mapLimit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3, async (n) => {
      running++; peak = Math.max(peak, running);
      await sleep(5); seen.push(n); running--;
    });
    expect(peak).toBe(3);
    expect(seen.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("roda em paralelo de fato (mais rápido que em série)", async () => {
    const t0 = Date.now();
    await mapLimit([1, 2, 3, 4], 4, () => sleep(50));
    expect(Date.now() - t0).toBeLessThan(150);
  });

  it("devolve resultados na ordem de entrada", async () => {
    expect(await mapLimit([30, 1, 10], 3, async (ms) => { await sleep(ms); return ms * 2; })).toEqual([60, 2, 20]);
  });

  it("limite inválido ou maior que a lista não trava; lista vazia devolve []", async () => {
    expect(await mapLimit([], 5, async (x) => x)).toEqual([]);
    expect(await mapLimit([1, 2], 0, async (x) => x)).toEqual([1, 2]);
    expect(await mapLimit([1, 2], 99, async (x) => x)).toEqual([1, 2]);
  });
});
