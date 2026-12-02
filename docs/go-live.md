# Aceite e go-live (Marco 3)

Legenda: ✅ pronto e testado · 🟡 pronto contra contrato/mock, **falta credencial ou payload real** · ⬜ não construído.

## Funcional
- ✅ Multi-tenant (organização → projeto) com RLS e testes de isolamento; RBAC com 15 capacidades
- ✅ Pedido com 3 eixos, kanban derivado, volume/alertas 80/100, estoque (baixa única), devoluções, comissão (ledger imutável)
- ✅ Dashboard agregado, CSV, webhooks de saída assinados, link de afiliado assinado, importação CSV idempotente
- ✅ Back-office, suspensão somente leitura, exportação, descarte seguro, auditoria
- 🟡 **J&T**: adapter, assinatura e payload seguem as regras validadas em homologação (03/08/2026); `addOrder` confirmado. APIs implementadas conforme a doc oficial BR: `addOrder`, `cancelOrder`, `getOrders`, `checkFreight` (`/webopenplatformapi/api/spmComCost/getComCostAndTime`), `trackingQuery` (`/api/logistics/trace`), `waybill`/`printOrder` (etiqueta PDF), assinatura de rastreio (`/api/trace/subscribe`) e receptores de push `orderStatus` e trajetória (`POST /v1/hooks/carriers/:accountId/{trajectory,status}`, assinatura verificada por digest). Falta: credenciais do cliente e validar em produção `printOrder`/`getOrders` e o mapa `scanType` do push de status (conservador, só coleta/cancelamento). Pushes de transportadora não passam por `webhook_events_raw` (o CHECK de provider cobre só vendas); a idempotência vem de `applyCarrierEvents`
- 🟡 **PayT / Braip / B4You / Get Envios**: ingestão idempotente pronta; mapeadores de campo **provisórios** — ajustar com o payload real de cada plataforma (`apps/api/src/sales/mappers.ts`, 1 tabela)
- ⬜ Cobrança Pix/boleto/cartão (`PaymentProvider`) — o MVP opera pós-pago (pagamento na entrega); depende de provedor
- 🟡 Etiqueta PDF: `GET /v1/labels/:code` busca o PDF na J&T (`printOrder`, só funciona em produção) e responde `application/pdf` sem cache; falta validar com conta real
- ⬜ Upload de comprovante (≤ 5 MB): precisa de storage (R2/S3)
- ⬜ Recuperação de senha: precisa de e-mail transacional
- ✅ Telas (fase 8): login/cadastro, painel, pedidos (detalhe, transições, devolução, CPF auditado, etiqueta/rastreio), catálogo (regra de comissão, BOM), estoque (extrato), afiliados/comissões, vendas externas, transportadora, webhooks, equipe, importação, exportação e back-office. Cobertas por testes SSR de renderização; **sem teste E2E em navegador** — fazer um passe manual contra a API de homologação antes do go-live
- ⬜ Telas ainda ausentes: recuperação de senha, upload de comprovante, download de etiqueta em PDF (dependem de e-mail transacional/storage/endpoint)

## Limites conhecidos
- Bloqueio de SSRF por hostname/IP literal; destinos que resolvem para IP privado via DNS não são barrados no envio
- Rate limit em memória (por instância)
- `tracking_synced` considera a primeira entrega de `SHIPPING_REGISTER`; com vários webhooks, o último resultado vence

## Checklist de homologação (com credenciais em mãos)
1. Cadastrar conta J&T em `POST /v1/carriers` (`env: "homolog"`), gerar etiqueta de teste; conferir `999005030` esperado nos endpoints que só funcionam em produção.
2. Trocar para `production`, gerar 1 etiqueta real e conferir rastreio por 24 h.
3. Para cada plataforma de venda: criar conector, apontar o webhook, enviar venda de teste, ajustar mapeador, vincular produto, `reprocess`.
4. Conferir dashboards e comissão com 10 pedidos reais.
5. Definir `SYSTEM_USER_ID`, `CPF_KEY` (backup em cofre) e alertas em `/ready`.
6. Assinatura do cliente: `POST /v1/backoffice/organizations/:id/subscription` → `status ativo` (registra o go-live).

## Atualização V2

Aplique as migrations 0013 a 0019 antes de iniciar a API atualizada. O cadastro manual usa uma chave UUID por intenção. Os vínculos antigos continuam com as permissões anteriores. Uma nova versão de perfil é aplicada individualmente em Equipe.

Para homologar a interface por projeto, escolha Quadro Kanban em Equipe → Visualização inicial de pedidos neste projeto. Projetos legados abrem na tabela até a ativação. Novos projetos que usam a configuração padrão abrem no quadro. A alternância manual continua disponível. A reversão de aplicação pode manter as migrations aditivas.

Em produção (`NODE_ENV=production`), configure `APPROVED_SALES_PROVIDERS` com os identificadores dos provedores já homologados antes de trocar a versão. Uma lista vazia suspende a criação de conectores, ingestão e reprocessamento de vendas. As contas J&T têm configuração independente.

O ranking de criador usa `orders.created_by`, inclusive para importações e pedidos criados por contas técnicas. A amostra logística inclui pedidos criados no período com primeiro evento de trânsito anterior ou igual à entrega. O quadro permite múltiplas colunas por pedido. A contagem única aparece no topo.

### Complemento do inventário operacional

Aplique as migrações até 0020 junto da versão da API. No quadro de Frustrações, cada coluna usa o estado atual do Pulso. Frustrados usa plataforma `frustrado`, Roubos usa plataforma `roubo` ou envio `roubado`, Devolvido com Reverso usa envio `retornado_reverso`, Retornado usa envio `devolvido` e Cancelado Sem Custo usa plataforma `cancelado_sem_custo`. O total conta pedidos únicos. Um mesmo pedido pode contribuir para duas colunas. A partir da migração 0020, Reportados reúne pedidos de qualquer origem até a autorização explícita pela ação “Autorizar e liberar estoque”. O registro de liberação existente comprova a autorização dos pedidos históricos. O job verifica a cada minuto as entregas que completaram 360 horas e move pedidos comerciais em aberto para Frustrados se não houve pagamento integral ou parcial. O processamento requer SYSTEM_USER_ID e também alcança entregas anteriores à atualização.

Os indicadores usam a data de criação do pedido e os filtros do projeto. Enviados reúne os estados atuais coletado, enviado, em trânsito, rota de entrega e entregue (incluindo caixa inteligente). Falha de entrega reúne não entregue e entrega falhou. No ranking, conversão é a quantidade com pagamento pago dividida pelos pedidos do grupo. Frustração é a quantidade com plataforma frustrado dividida pelo mesmo total. Ticket médio divide a soma do valor bruto em centavos pela quantidade de pedidos e arredonda ao centavo. Pós-pago e antecipado usam a modalidade do pedido. As fórmulas são definições do Pulso.

Avisos são internos ao projeto. Administradores publicam, membros consultam, e a ciência é individual e explícita. A identidade editável muda o nome e a cor no seletor interno. Movimentos de estoque anteriores à migration preservam o autor desconhecido.

O cartão apresenta o telefone mascarado. A consulta do número integral exige permissão de edição e acesso ao pedido, é registrada em auditoria e ocorre ao selecionar a ação de contato no detalhe. O link de WhatsApp abre a conversa sem enviar mensagem.
