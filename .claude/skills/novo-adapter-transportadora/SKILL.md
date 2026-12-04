---
name: novo-adapter-transportadora
description: Cria o esqueleto de uma nova integração de transportadora (CarrierAdapter) com o teste de contrato. Use ao adicionar a segunda transportadora depois da J&T.
disable-model-invocation: true
---

# Nova transportadora

Argumento: nome da transportadora (por exemplo `loggi`).

1. Leia `packages/domain/src/carrier.ts` (interface `CarrierAdapter`) e `packages/domain/src/carrier-contract.ts` (`runCarrierContract`). A J&T em `packages/carriers/src/jt/` é o modelo.
2. Crie `packages/carriers/src/<chave>/` com `adapter.ts`, `errors.ts`, `events.ts` (tabela de código nativo para status canônico) e `payload.ts`. Exporte em `packages/carriers/src/index.ts`.
3. Escreva primeiro `packages/carriers/test/<chave>-adapter.test.ts` chamando `runCarrierContract(...)` com um transporte falso (RED), como em `jt-adapter.test.ts`.
4. Implemente o adapter até o contrato passar:
   - `normalizeEvent` traduz o código nativo para o status canônico; código nativo nunca vaza para o domínio.
   - Transporte HTTP com `AbortSignal.timeout`; sem retry em operação que cria envio sem prova de idempotência.
   - Segredos só pelo `secret-box`; nunca em log.
5. Registre a transportadora na fábrica (`makeCarrierFactory`) e cubra o rastreio (`track`/`trackMany`) e `getLabel`.
6. `pnpm --filter @pulso/carriers test` e `pnpm typecheck` verdes. A homologação com o ambiente real da transportadora é parte do aceite e não pode ser cortada.
