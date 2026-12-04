import { describe, it, expect } from "vitest";
import { ApiError } from "../src/api";
import { errorText } from "../src/errors";
describe("mensagens de erro", () => {
  it("prioriza o código, depois o status, e nunca vaza detalhe interno", () => {
    expect(errorText(new ApiError(423, "organization_suspended"))).toMatch(/somente leitura/);
    expect(errorText(new ApiError(409, "insufficient_stock"))).toMatch(/Estoque/);
    expect(errorText(new ApiError(403, "forbidden"))).toMatch(/permissão/);
    expect(errorText(new ApiError(500, "internal_error"))).toBe("Erro no servidor. Tente novamente.");
    expect(errorText(new Error("ECONNREFUSED 10.0.0.1"))).toBe("Falha de conexão.");
  });
  it("cadastro: diz o que corrigir em vez de 'dados inválidos'", () => {
    expect(errorText(new ApiError(400, "weak_password"))).toBe("A senha precisa ter pelo menos 10 caracteres.");
    expect(errorText(new ApiError(409, "email_taken"))).toBe("Já existe uma conta com esse e-mail.");
    expect(errorText(new ApiError(400, "invalid_email"))).toBe("Confira o e-mail digitado.");
    expect(errorText(new ApiError(400, "invalid_name"))).toBe("Informe o seu nome.");
    expect(errorText(new ApiError(400, "outro_codigo"))).toBe("Dados inválidos. Revise os campos."); // fallback por status continua
  });
  it("erros de lead e de pesquisa de satisfação têm texto próprio", () => {
    expect(errorText(new ApiError(409, "not_delivered"))).toMatch(/entregue/);
    expect(errorText(new ApiError(400, "invalid_score"))).toMatch(/0 a 10/);
    expect(errorText(new ApiError(400, "invalid_source"))).toMatch(/origem/i);
    expect(errorText(new ApiError(400, "invalid_affiliate"))).toMatch(/afiliado/i);
    expect(errorText(new ApiError(400, "invalid_order"))).toMatch(/pedido/i);
  });
});
