/** Orientação em pt-BR para as recusas mais frequentes da J&T (documento "Erros da API mais frequentes"). */
const HINTS: [RegExp, string][] = [
  [/business (parameter )?signature|145003031/i, "Assinatura do bizContent recusada: confira customer code, senha e private key do ambiente certo."],
  [/headers? signature|145003030/i, "Assinatura do cabeçalho recusada: confira a private key e o API account do ambiente."],
  [/shipment type/i, "Tipo de envio inválido: a J&T aceita apenas EZ."],
  [/sender postcode/i, "CEP do remetente vazio ou inválido: revise a conta da transportadora."],
  [/quantity is inconsistent/i, "Quantidade de volumes inconsistente com o pedido."],
  [/m[uú]ltiplos volumes|multiple (volumes|parcels)/i, "O contrato não permite múltiplos volumes: fale com o executivo J&T."],
  [/illegal parameters|145003050/i, "Parâmetro inválido: revise endereço, documento, peso e nota fiscal."],
];
export function jtErrorHint(code: string, message: string): string | undefined {
  return HINTS.find(([re]) => re.test(`${code} ${message}`))?.[1];
}
