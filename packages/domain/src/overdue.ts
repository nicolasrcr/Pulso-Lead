/** Elegível a partir de 360 horas da primeira entrega. paid inclui pagamento parcial. */
export function isOverdue(i: { deliveredAt: Date | null; paid: boolean; now: Date; graceDays?: number }): boolean {
  return !i.paid && i.deliveredAt !== null && i.now.getTime() - i.deliveredAt.getTime() >= 360 * 3_600_000;
}
