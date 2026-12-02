/**
 * Executa `fn` sobre `items` com no máximo `limit` chamadas simultâneas; devolve os resultados na ordem de entrada.
 * Não captura erros: quem precisa de isolamento de falha trata dentro de `fn` (uma rejeição interrompe o lote).
 */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, Math.floor(limit) || 1), items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]!, i); }
  });
  await Promise.all(workers);
  return out;
}
