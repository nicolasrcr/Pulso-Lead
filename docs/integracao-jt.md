# Integração J&T Express (BR) — payloads e fluxos

A J&T é a única transportadora da plataforma. Tudo passa por `CarrierAdapter` (`packages/carriers/src/jt/adapter.ts`); o domínio nunca vê código nativo da J&T.

- Hosts: homologação `https://demoopenapi.jtjms-br.com`, produção `https://openapi.jtjms-br.com`.
- Chamadas de saída: `POST` `application/x-www-form-urlencoded` com `bizContent=<JSON>`; cabeçalhos `apiAccount`, `digest`, `timestamp`.
- Digest do cabeçalho: `Base64(MD5(bizContent + privateKey))`, sobre o JSON exato enviado.
- Digest de negócio (dentro do `bizContent`): `Base64(MD5(customerCode + MD5(senha + "jadada236t2").toUpperCase() + privateKey))`.
- Dinheiro sempre em centavos inteiros no domínio; a J&T recebe/devolve decimal em string (`centsToDecimal`/`decimalToCents`).
- Credenciais ficam seladas por conta (`POST /v1/carriers`, `SecretBox`); nunca em arquivo ou variável de repositório.

## Saída (Pulso-Lead → J&T)

| Operação | Caminho J&T | Método do adapter | Rota Pulso-Lead |
| --- | --- | --- | --- |
| Criar pedido/etiqueta | `/webopenplatformapi/api/order/addOrder` | `createShipment` | `POST /v1/orders/:id/shipment` |
| Cancelar | `/webopenplatformapi/api/order/cancelOrder` | `cancel` | `POST /v1/orders/:id/shipment/cancel` (só em `aguardando_coleta`) |
| Frete e prazo | `/webopenplatformapi/api/spmComCost/getComCostAndTime` | `quote` | `POST /v1/shipping/quote` |
| Rastreio | `/webopenplatformapi/api/logistics/trace` | `track`, `trackMany` (até 30/consulta) | job `syncTrackingAll` (5 min) |
| Etiqueta PDF | `/webopenplatformapi/api/order/printOrder` | `getLabel` | `GET /v1/labels/:code` |
| Consultar pedido | `/webopenplatformapi/api/order/getOrders` | `getOrder` | — (uso interno) |
| Assinar push de trajetória | `/webopenplatformapi/api/trace/subscribe` | `subscribeTracking` (lotes de 1000) | automático ao criar o envio; `POST /v1/orders/:id/tracking/subscribe` |

### Exemplos de payload (`bizContent`)

`checkFreight` — `POST /v1/shipping/quote` recebe `{ "destinationZip": "01001-000", "weightGrams": 800 }` e responde `{ "carrier": "jt", "priceCents": 1890, "etaDays": 3 }`. À J&T vai:

```json
{ "customerCode": "…", "digest": "…", "destinationZipCode": "01001000",
  "goodsTypeCode": "bm000006", "productTypeCode": "EZ", "weight": "0.8" }
```

`cancelOrder`:

```json
{ "customerCode": "…", "digest": "…", "txlogisticId": "PL-<id do pedido>",
  "reason": "cancelado pela plataforma", "orderType": "2" }
```

`trace` (rastreio em lote): `{ "command": "0", "billCodes": "JT1,JT2,…" }` (1 a 30 códigos, separados por vírgula).

`printOrder`: `{ "customerCode": "…", "digest": "…", "billCode": "JT1", "printSize": 0 }`; a resposta traz `base64EncodeContent`, que é validado (`%PDF`) antes de servir.

`addOrder`: regras que o adapter já garante (`buildAddOrder`) — `payType` `PP_PM`, `translate` = cópia do remetente, valores monetários como string inteira, chave de acesso da NF com 44 dígitos, CEP com 8 dígitos. `txlogisticId` = `PL-<id do pedido>`.

## Entrada (J&T → Pulso-Lead)

Cadastre na J&T, para a conta de cada projeto (o `:accountId` é o id em `GET /v1/carriers`):

- Trajetória: `POST https://<host-da-api>/v1/hooks/carriers/<accountId>/trajectory`
- Status do pedido (`orderStatus`): `POST https://<host-da-api>/v1/hooks/carriers/<accountId>/status`

Regras: corpo `application/x-www-form-urlencoded`; o digest do cabeçalho é conferido em tempo constante sobre o `bizContent` exato e o `apiAccount` precisa bater com o da conta. Assinatura inválida → `401` e nada é gravado. Sucesso (inclusive pedido desconhecido, para a J&T não reenviar) → `{"code":"1","msg":"success","data":"SUCCESS"}`. Organização suspensa → `423`.

Idempotência: `applyCarrierEvents` ignora evento repetido, mais antigo que o último aplicado e transições inválidas, e completa os passos pulados pela J&T.

## Mapa de eventos

`packages/carriers/src/jt/events.ts`: `problemType` > `scanCode` > texto de `scanType` > `desconhecido`; entrega (`scanCode` 100) sempre vence. Horários `yyyy-MM-dd HH:mm:ss` são interpretados em `-03:00`.

## Pendências conhecidas

- O mapa de `scanType` do push de status é conservador (só coleta/cancelamento) e precisa ser conferido com payload real.
- `printOrder` e `getOrders` só funcionam em produção; validar com um `billCode` real.
- Pushes de transportadora não passam por `webhook_events_raw` (o CHECK de provider cobre só vendas); a idempotência vem de `applyCarrierEvents`.
- Fora do escopo por ora: push e assinatura de peso (`/api/waybillWeight/subscribe`), DCe (`/api/dce/apply`) e CT-e/Minuta.
