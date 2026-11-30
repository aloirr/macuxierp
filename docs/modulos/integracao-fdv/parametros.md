# integracao-fdv: Parâmetros por seção (T-0152, v0.3.38)

ADR 0026 e desenho `docs/desenho/T-0152.md` (seção 3.2). Rotas `GET|PUT /v1/integracao-fdv/parametros/<seção>`, montadas com
`definirParametros` do SDK. Ação `integracao-fdv.parametro.gerir` (só administrador), tenant e licença do módulo pela API
(sem licença, 403 `MODULO_INATIVO`). O PUT recebe só os campos alterados (campo de outro dono é 400); só o que mudou é gravado e
auditado (`integracao-fdv.parametro.alterado`). Sem evento: quem consome lê na hora do uso.

| Seção | Campo | Onde fica | Padrão | Quem lê | Regra |
|---|---|---|---|---|---|
| integracao | `limite_registros_lote` (1 a 5.000) | `credencial.limite_registros_lote` | 5.000 | envio do lote (`limiteRegistrosDoLote`) | RN-INF-02 |
| integracao | `cadastros_enviados` (as 11 da F2, sem `pedido`) | `credencial.entidades_habilitadas` | nenhuma | envio e consumidor dos cadastros | RN-INF-02 |
| integracao | `frequencia_busca_s` (30 a 3.600) | `integracao_fdv.parametro` `integracao.frequencia_busca_s` | 60 | agenda de busca de pedidos do FDV | a numerar pelo PO (a confirmar) |
| fiscal | `envia_st_ipi` | `integracao_fdv.parametro` `fiscal.envia_st_ipi` | `false` | consumidor do retorno do pedido ao FDV | RN-FIS-05 |

- **Sem credencial do Hub** (a ligação é do superadmin), o PUT da Integração dá 422 `INTEGRACAO_NAO_CONFIGURADA` e o painel é só leitura.
- **Ligar um cadastro** (`cadastros_enviados`) faz o mesmo que o portal: publica `integracao-fdv.carga_inicial.solicitada@1` com as
  recém-ligadas (mais as dependências) e antecipa o primeiro envio. Desligar não pede carga. A credencial é travada na gravação, então a
  lista de antes vem do que está gravado e não do que a tela leu.
- O superadmin continua podendo editar lote e cadastros pelo portal (`PUT /v1/plataforma/empresas/:id/integracao-fdv/configuracao`).
- **ST e IPI**: `TENANTS_ENVIA_ST_IPI` saiu do código; a migração 0100 grava `true` para os tenants da lista antiga (a lista estava vazia
  no `origin/main` de 30/11/2026). Padrão `false`: o retorno sai sem `v_icms_st_cents` e `v_ipi_cents`, igual ao de antes.
- Descritor dos painéis: `modules/integracao-fdv/web/parametros.ts` (`PAINEIS_PARAMETROS_INTEGRACAO_FDV`, validado por `validarDescritores`).
  Os cadastros enviados viram a coluna **Enviar** da aba Conector (N6 a): não há painel de caixas em Parâmetros.
