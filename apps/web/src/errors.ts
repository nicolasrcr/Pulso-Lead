import { ApiError } from "./api";

const BY_CODE: Record<string, string> = {
  provider_not_approved:"Esta plataforma de vendas aguarda homologação para uso em produção.",
  idempotency_conflict:"Os dados mudaram desde a tentativa anterior. Revise o pedido.",
  organization_suspended: "Organização suspensa: somente leitura. Procure o fornecedor.",
  awaiting_analysis: "Pedido em pré-análise. Autorize antes de liberar estoque ou gerar o envio.",
  insufficient_stock: "Estoque insuficiente para liberar este pedido.",
  stale_state: "O pedido mudou enquanto você olhava. Atualize e tente de novo.",
  invalid_transition: "Essa mudança de status não é permitida.",
  already_shipped: "Este pedido já tem etiqueta.",
  no_carrier: "Nenhuma transportadora ativa configurada.",
  carrier_rejected: "A transportadora recusou o envio. Confira NF, CEP, documento e peso.",
  no_tracking: "O pedido ainda não tem código de rastreio.",
  conflict: "Já existe um registro igual.",
  weak_password: "A senha precisa ter pelo menos 10 caracteres.",
  email_taken: "Já existe uma conta com esse e-mail.",
  invalid_email: "Confira o e-mail digitado.",
  invalid_name: "Informe o seu nome.",
  not_delivered: "A pesquisa de satisfação só vale para pedido já entregue.",
  invalid_score: "A nota precisa ser um número inteiro de 0 a 10.",
  invalid_comment: "O comentário pode ter até 500 caracteres.",
  invalid_source: "Origem inválida: use letras minúsculas, números, hífen ou sublinhado (até 40 caracteres).",
  invalid_affiliate: "Afiliado não encontrado neste projeto.",
  invalid_order: "Pedido não encontrado neste projeto.",
  invalid_status: "Status de lead inválido.",
  invalid_url: "URL inválida: use https e um endereço público.",
};
const BY_STATUS: Record<number, string> = {
  400: "Dados inválidos. Revise os campos.", 401: "Sessão expirada. Entre de novo.", 403: "Sem permissão para esta ação.",
  404: "Não encontrado.", 409: "Conflito com o estado atual.", 423: "Organização suspensa: somente leitura.", 429: "Muitas tentativas. Aguarde um minuto.",
};
export function errorText(e: unknown): string {
  if (e instanceof ApiError) return BY_CODE[e.code] ?? BY_STATUS[e.status] ?? (e.status >= 500 ? "Erro no servidor. Tente novamente." : "Não foi possível concluir.");
  return "Falha de conexão.";
}

/** Campo do cadastro a que o erro se refere, para mostrar a mensagem junto dele. */
export function fieldOfError(e: unknown): "email" | "name" | "password" | null {
  if (!(e instanceof ApiError)) return null;
  if (e.code === "weak_password") return "password";
  if (e.code === "email_taken" || e.code === "invalid_email") return "email";
  if (e.code === "invalid_name") return "name";
  return null;
}
