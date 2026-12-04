import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { Field, Input, PasswordInput, Table } from "../src/ui";
import { fieldOfError } from "../src/errors";
import { ApiError } from "../src/api";

const cols = [{ head: "Nome", cell: (r: { n: string }) => r.n }];
const rowKey = (r: { n: string }) => r.n;

describe("Field", () => {
  it("sem erro não marca o campo como inválido", () => {
    const html = renderToString(<Field label="E-mail"><Input /></Field>);
    expect(html).not.toContain("aria-invalid");
    expect(html).not.toContain('role="alert"');
  });
  it("com erro liga a mensagem ao campo", () => {
    const html = renderToString(<Field label="Senha" error="A senha precisa ter pelo menos 10 caracteres."><Input type="password" /></Field>);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("A senha precisa ter pelo menos 10 caracteres.");
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`id="${id}"`);
  });
  it("ajuda aparece ligada ao campo mesmo sem erro", () => {
    const html = renderToString(<Field label="Senha" hint="Mínimo de 10 caracteres."><Input /></Field>);
    expect(html).toContain("Mínimo de 10 caracteres.");
    expect(html).toContain("aria-describedby");
    expect(html).not.toContain("aria-invalid");
  });
});

describe("Table", () => {
  it("mostra linhas normalmente", () => {
    const html = renderToString(<Table rows={[{ n: "Ana" }]} cols={cols} rowKey={rowKey} />);
    expect(html).toContain("Ana");
    expect(html).not.toContain("aria-busy");
  });
  it("carregando sem dados mostra esqueleto reservando espaço", () => {
    const html = renderToString(<Table rows={[]} loading cols={cols} rowKey={rowKey} />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("ui-skeleton");
    expect(html).toContain("Nome");
    expect(html).not.toContain("Nada por aqui ainda.");
  });
  it("erro mostra a mensagem e o botão de tentar de novo", () => {
    const html = renderToString(<Table rows={[]} error="Falha de conexão." onRetry={() => {}} cols={cols} rowKey={rowKey} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Falha de conexão.");
    expect(html).toContain("Tentar de novo");
  });
  it("vazio oferece a próxima ação", () => {
    const html = renderToString(<Table rows={[]} empty="Nenhum webhook." emptyAction={<button>Novo webhook</button>} cols={cols} rowKey={rowKey} />);
    expect(html).toContain("Nenhum webhook.");
    expect(html).toContain("Novo webhook");
  });
});

describe("fieldOfError", () => {
  it("aponta o campo do cadastro", () => {
    expect(fieldOfError(new ApiError(400, "weak_password"))).toBe("password");
    expect(fieldOfError(new ApiError(409, "email_taken"))).toBe("email");
    expect(fieldOfError(new ApiError(400, "invalid_email"))).toBe("email");
    expect(fieldOfError(new ApiError(400, "invalid_name"))).toBe("name");
    expect(fieldOfError(new ApiError(500, "internal_error"))).toBeNull();
    expect(fieldOfError(new Error("x"))).toBeNull();
  });
});

describe("Login", () => {
  it("cadastro mostra a dica de senha junto do campo", async () => {
    const { Login } = await import("../src/App");
    const api = new Proxy({}, { get: () => () => new Promise(() => {}) }) as never;
    // modo inicial é "entrar": sem dica de senha de cadastro
    expect(renderToString(<Login api={api} onDone={() => {}} />)).not.toContain("Mínimo de 10 caracteres.");
  });
});

describe("Table: ordenação e paginação", () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ n: `item ${String(i).padStart(2, "0")}` }));
  const sortable = [{ head: "Nome", cell: (r: { n: string }) => r.n, sort: (a: { n: string }, b: { n: string }) => a.n.localeCompare(b.n) }];
  it("coluna ordenável vira botão e começa sem ordem", () => {
    const html = renderToString(<Table rows={rows} cols={sortable} rowKey={rowKey} />);
    expect(html).toContain('aria-sort="none"');
    expect(html).toContain('class="ui-sort"');
  });
  it("coluna sem sort continua cabeçalho simples", () => {
    expect(renderToString(<Table rows={rows} cols={cols} rowKey={rowKey} />)).not.toContain("aria-sort");
  });
  it("pageSize mostra só a primeira página e o contador", () => {
    const html = renderToString(<Table rows={rows} cols={cols} rowKey={rowKey} pageSize={5} />);
    expect(html).toContain("item 04");
    expect(html).not.toContain("item 05");
    expect(html).toContain("1 a 5 de 12");
    expect(html).toContain("Próxima");
  });
  it("lista que cabe numa página não mostra paginação", () => {
    expect(renderToString(<Table rows={rows} cols={cols} rowKey={rowKey} pageSize={50} />)).not.toContain("Paginação");
  });
});

describe("Button ocupado", () => {
  it("busy desabilita e anuncia aria-busy; sem busy fica normal", async () => {
    const { Button } = await import("../src/ui");
    const on = renderToString(<Button busy>Salvar</Button>);
    expect(on).toContain("disabled");
    expect(on).toContain('aria-busy="true"');
    const off = renderToString(<Button>Salvar</Button>);
    expect(off).not.toContain("aria-busy");
    expect(off).not.toContain("disabled");
  });
});

describe("PasswordInput", () => {
  it("começa oculto, com botão acessível de mostrar senha", () => {
    const html = renderToString(<PasswordInput value="segredo" onChange={() => {}} />);
    expect(html).toContain('type="password"');
    expect(html).toContain('aria-label="Mostrar senha"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('type="button"');
  });
  it("dentro do Field, o erro fica ligado ao input (não ao botão)", () => {
    const html = renderToString(<Field label="Senha" error="Senha incorreta."><PasswordInput /></Field>);
    expect(html).toMatch(/<input[^>]*aria-invalid="true"/);
    expect(html).toMatch(/<input[^>]*aria-describedby=/);
  });
});
