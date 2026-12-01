# Integração FDV no /config, fase 1 (T-0166)

Dono: modulo-integracao-fdv. Regra: RN-INF-14 (texto em `docs/produto/03`, a atualizar pelo gerente: Com erro × Envio parado).

## Situação do cadastro (`domain/situacao-cadastro.ts`)
Precedência: **Desligado > Com erro > Envio parado > Aguardando 1ª nota > Enviando… > Em dia**.
- **Com erro**: só com `com_erro` > 0 (erros por linha abertos, de qualquer lote; `portal_cadastros`, 0109).
- **Envio parado**: `envio_parado_motivo` do `portal_ler` (pausa, `lote_recusado` ou `lote_falhou`); `motivoCurtoEnvioParado` dá o texto curto do selo.
- **Aguardando 1ª nota**: Títulos e Notas sem registro (`aguardaPrimeiraNota`, TST-0018).
- Coluna **Lotes**: `textoColunaLotes(lotes, temCarga)`; sai o "· N lotes" da Última carga.
- `ENTIDADES_DA_JANELA`: a lista da fase 1 (ADR 0014 §2: sem tabela escalonada, transportadora e rota).

## Erros reavaliados (TST-0017)
`domain/fechar-erros.ts` decide e `api/envio-lote.ts` (`fecharErrosReavaliados`) fecha, ao concluir a carga sem erro (completa na última parte, ou delta sem inválidas nem retidas, inclusive o delta sem nada a enviar): o `lote_erro` aberto do registro aceito ou fora do espelho ativo. O inválido firme sem alteração fica aberto. `contagens.retidas` é novo no lote.
`filial_codigo_repetido` no monitor e em `GET /lotes/:id/erros` traz `filiais_com_mesma_ordem` (`{chave, nome}` das outras filiais ativas do espelho; sem CNPJ).

## Rotas de plataforma novas (`api/plataforma.ts`, ação `plataforma.integracao_fdv.configurar`)
- `PUT /v1/plataforma/empresas/:id/integracao-fdv/credencial/nome` corpo `{credencial_id, nome}` → `{id, nome}` (licença do módulo exigida; nome de 1 a 80, sem controle).
- `POST /v1/plataforma/empresas/:id/integracao-fdv/credencial/revogar` corpo `{credencial_id}` → `{id, revogada_em}` (vale sem licença; sem credencial ativa, 409).
- `GET .../integracao-fdv` devolve o `nome` da credencial (SDK). O `envio_parado_motivo` por cadastro vem do `GET .../cadastros` (`ResumoCadastroFdv` do SDK); o `CadastroIntegracaoFdv` do SDK não o tem e o módulo não mantém contrato local (pendência do engenheiro-software, se o GET precisar dele).
Sem contrato local: caminhos e tipos vêm do SDK (`CAMINHOS_INTEGRACAO_FDV_PLATAFORMA`, `MotivoEnvioParadoFdv`). Entidades da janela: Tabela escalonada, Transportadoras e Rotas = "Ainda não integrado" (sem Ações); Títulos e Notas = "Aguardando 1ª nota" (RN-INF-14).
