2026-11-21 — T-0006 — core completo (contracts, domain, api /v1/core, web do BKO em dados): RF-CORE-01..07, A1 AES-256-GCM (ADR 0005), RN-CORE-01/06/08; previsão por etapa (dono + 15%): contracts 1h09, domain+testes 2h53, api 3h27, web 1h44 = 9h12. Pedidos: engenheiro-software (ligar criarPluginCore em apps/api/src/modulos.ts, cabeçalho If-Match e multipart, executor core.exportar_dados no worker, selo do A1 no /v1/auth/eu); banco-dados (testes db quando o adaptador pg da T-0004b entrar). Recados não enviados (GitHub de recados inacessível até a T-0025); registrados no commit.
2026-11-21 — T-0006 — correções do PR #14: AuditoriaConsulta via ListaConsulta.pick, idDoParam, no-store em POST /usuarios, porta PortaA1 (a1ValidoDaFilial)
2026-11-21 — T-0006 — 2ª rodada PR #14: avaliarValidadeA1 única (RD-0006), idDoParam direto (RD-0007), token updated_at atômico no UPDATE (409) e trava FOR UPDATE dos administradores (RN-CORE-01)
2026-11-21 — T-0031 — resíduos do core: RD-0008 (teste redundante de avaliarValidadeA1), RD-0009 (comentários de concorrência só no repositorio-sql), 3 avisos hora-fixa, teste de banco de concorrência (409 do token e RN-CORE-01); previsão (dono + 15%): ~1h
2026-11-21 — T-0031 — rodada PR #18: RD-0012 (teste de banco no pg-testes), sequência única alterarUsuarioComTrava na rota e no teste, teste com segundo tenant
2026-11-21 — T-0031 — RD-0013 (PatchUsuario único em portas.ts), RD-0014 (OpcoesAlterarUsuario exportado) e teste de banco do 409 do token de usuário (mutação confirmada)
2026-11-21 — T-0033 — api do core exporta lerChaveA1, diasParaVencer e alertaVencimento (RD-0018/RD-0019); testes de arredondamento (floor) e do caminho público; RD-0020..0022 aplicados (casos de floor em regras.test.ts, index.test.ts só de identidade e 29,9 dias, comentário do index); previsão (dono + 15%): ~20min
2026-11-21 — T-0030 — RN-CORE-08 (ADR 0006): avaliarTrocaAmbienteTenant, rota só volta para homologação (produção 422), porta tipada, PADRAO_RECADO_APROVACAO removido, web e testes (todas as combinações)
2026-11-24 — T-0087 — API (filtro usuario_id, CSV, perfis só do administrador), descritores de lista do core e testes de RLS/licença; telas no apps/web pendentes do engenheiro-apps
2026-11-24 — T-0088 — core: tela de empresa e ambiente fiscal (só exibição, sem ação de troca; troca segue só pela rota da T-0030)
2026-11-27 — T-0101 — v0.3.24 RN-CORE-16: cnpj_em_uso revalidado no domínio (empresa_cnpj_em_uso), db.test da ficha contra a 0077 (#850), revisão do corretor aplicada; PR depende do #850, do PR do engenheiro (401 por etapa) e do R-1 do testes.
2026-11-28 — T-0134/T-0135 — tem_fdv mapeado (default false), external_id excluído = 409, rótulos de permissão e vocabulário da licença
2026-11-28 — RD-2419 — auditoria do BKO: ação/entidade em pt-BR, nome do usuário (join plataforma.usuario), filtro por nome, sem coluna Registro
2026-11-28 — T-0130 — rota GET /v1/plataforma/empresas/:id/filiais (0086)
2026-11-30 — T-0151 — modulo-core lote 1: contratos da hierarquia (ADR 0025) e domínio hierarquia.ts (RN-CORE-43 a 46)
2026-11-30 — T-0152 — rótulos das 4 ações *.parametro.gerir em textos-permissoes (mapa tipado Acao + união prevista), entra antes do SDK
2026-11-30 — T-0153 — sino de notificações: contrato core.notificacao@v1, domain RN-CORE-48 a 50, rotas /v1/core e /v1/plataforma, descritores web e clientes
2026-11-30 — T-0153 — ajuste no branch nuvem/T-0153-modulo-core-notificacoes-b (commit único que substitui o anterior): ações core.notificacao.ver e plataforma.notificacao.ver/publicar, rótulo compatível com os dois SDKs
