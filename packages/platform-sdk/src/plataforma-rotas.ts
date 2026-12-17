/**
 * Rotas de plataforma do portal `/config` (ADR 0012): só as portas e tipos, sem SQL e sem Fastify. Ficam em
 * `/v1/plataforma/*`, FORA do `/v1/<modulo>`, e trocam a checagem do tenant (perfil → tenant → licença, RN-CORE-02) por
 * "sessão de superadmin válida". Não há `tenant_id` na sessão: o acesso entre tenants é pelas funções SECURITY DEFINER de
 * lista fechada do banco (migração 0033), que revalidam a sessão. Nunca BYPASSRLS.
 *
 * Exceção única, a carga do portal (T-0058, ADR 0013, adendo de 23/11/2026): a rota `transacoes: 'por_etapa'` não roda
 * dentro de uma transação de plataforma; ela abre as próprias, uma de cada vez (`ContextoPlataformaPorEtapa`):
 * `comPlataforma` (papel `macuxierp_config`, sessão posta) e `comTenant` (papel `macuxierp_app`, `app.tenant_id` posto,
 * a RLS valendo como no BKO). O tenant do `comTenant` é o `:id` da rota, já conferido pela função de plataforma da
 * etapa anterior (empresa ativa e licença).
 *
 * O `ContextoRota` dos módulos não muda: uma rota de plataforma não é rota de módulo e não entra em `definirPlugin`.
 * O login, a saída e a troca de senha do superadmin são da apps/api (como o `/v1/auth/*`), não de plugin.
 */
import type { z } from 'zod';
import type { DadosAuditoria } from './auditoria';
import { PADRAO_UUID, type Banco, type Transacao } from './banco';
import { erros } from './erros';
import { NIVEL_PERFIL_PLATAFORMA, permiteParPlataforma, type MatrizPermissoesPlataforma, type ParPermissaoPlataforma, type PerfilPlataforma } from './perfis-plataforma';
import type { ModeloEmailComSenha } from './email-equipe';
import { ACOES_MUTACAO_EQUIPE } from './portal-equipe';
import {
  PluginInvalido,
  validarMultipartDaRota,
  validarTempoMaximoDaRota,
  type EntradaChamada,
  type MetodoHttp,
  type MultipartRota,
  type RespostaRota,
} from './rotas';

/**
 * Ações das rotas do portal e fonte dos nomes gravados na auditoria pelo portal e pelo operador (ADR 0012 §4): toda ação
 * que muda estado é gravada com este nome, e também a que expõe dado pessoal (`plataforma.admin.revelar_email`, T-0050).
 * `plataforma.empresa.ver` é permissão de rota, sem auditoria;
 * `plataforma.superadmin.*` são só de auditoria, sem rota, e ficam fora daqui. Ação nova = linha aqui + ADR (0012 ou nova, como a 0013) + função
 * SQL na lista fechada.
 * Integração FDV: `.ver`, `.configurar` e `.operar` são só permissão de rota (ADR 0013 §2 e §4).
 * Cargas e zerar (T-0058; o zerar é v0.3.5b): `plataforma.cadastros.carga` (situação, modelo, validar, erros e
 * gravar) e `plataforma.cadastros.zerar` são só permissão de rota; a auditoria usa os nomes do módulo.
 */
export const ACOES_PLATAFORMA = [
  'plataforma.empresa.ver',
  'plataforma.empresa.criar',
  'plataforma.empresa.situacao',
  'plataforma.modulos.alterar',
  'plataforma.admin.criar',
  'plataforma.admin.redefinir_senha',
  'plataforma.admin.revelar_email',
  // T-0101 (ADR 0012, emenda da ficha): gravadas pelas funções `empresa_gravar_receita` e `empresa_contato_revelar`
  'plataforma.empresa.atualizar_receita',
  'plataforma.empresa.revelar_contato',
  'plataforma.integracao_fdv.ver',
  'plataforma.integracao_fdv.configurar',
  'plataforma.integracao_fdv.operar',
  'plataforma.cadastros.carga',
  'plataforma.cadastros.zerar',
  // T-0057 E3 (ADR 0014 §4): ler, criar ou trocar e revogar a credencial da /entrada/v1 (as funções `portal_entrada_*` da 0071)
  'plataforma.cadastros.entrada',
  // v0.3.24 (RN-CORE-16): salvar a Ficha da Receita e trocar o CNPJ, gravadas por `empresa_salvar_ficha` e
  // `empresa_trocar_cnpj` da 0077
  'plataforma.empresa.salvar_ficha',
  'plataforma.empresa.trocar_cnpj',
  // v0.3.28: usuários do tenant pelo /config; gravadas pelas funções da 0078 (#883); .ver é só permissão de rota
  'plataforma.usuario.ver',
  'plataforma.usuario.criar',
  'plataforma.usuario.editar',
  'plataforma.usuario.redefinir_senha',
  'plataforma.usuario.inativar',
  'plataforma.usuario.reativar',
  'plataforma.usuario.excluir',
  // T-0140-B (ADR 0012): ações da equipe de plataforma, separadas dos usuários de tenant.
  'plataforma.equipe.ver',
  ...ACOES_MUTACAO_EQUIPE,
  'plataforma.equipe.auditoria',
  // T-0153 (RN-CORE-49): comunicados do sino; só o superadministrador lê a lista e publica
  'plataforma.notificacao.ver',
  'plataforma.notificacao.publicar',
  // T-0165 (ADR 0012 §1-C §8): e-mail editável, senha temporária por e-mail e a tela Perfis (só o Master)
  'plataforma.usuario.trocar_email',
  'plataforma.usuario.enviar_senha_temporaria',
  'plataforma.perfil.ver',
  'plataforma.perfil.editar',
  // REP (0119): Plataforma › Repositórios de programas (leitura aberta a qualquer membro da equipe; escrita = integracao × editar)
  'plataforma.programa.gerir',
  // T-0168 Fase 3C (ADR 0027 §7 e §9.2, migração 0123): API REST Central, webhooks, DLQ e confirmação de carga completa
  'plataforma.api.integracao.ver',
  'plataforma.api.credencial.criar',
  'plataforma.api.credencial.editar',
  'plataforma.api.credencial.rotacionar',
  'plataforma.api.credencial.revogar',
  'plataforma.api.credencial.copiar',
  'plataforma.api.webhook.criar',
  'plataforma.api.webhook.editar',
  'plataforma.api.webhook.rotacionar_segredo',
  'plataforma.api.webhook.testar',
  'plataforma.api.webhook.dlq_reprocessar',
  'plataforma.api.lote.confirmar_inativacao',
  // Frente D (ADR 0028, RN-BD-01): gestão do Banco de Dados no Superadmin (exclusivo Master)
  'plataforma.banco.status',
  'plataforma.banco.testar',
  'plataforma.banco.inspecionar',
  'plataforma.banco.preparar',
  'plataforma.banco.copiar',
  'plataforma.banco.operacao',
  'plataforma.banco.ativar',
  'plataforma.banco.reverter',
  // Frente E (ADR 0029): gestão do Macuxi Mail no Superadmin (exclusivo Master)
  'plataforma.email.ver',
  'plataforma.email.conta_criar',
  'plataforma.email.conta_editar',
  'plataforma.email.conta_redefinir_senha',
  'plataforma.email.caixa_criar',
  'plataforma.email.caixa_editar',
  'plataforma.email.caixa_membros',
  'plataforma.email.assinatura_salvar',
  'plataforma.email.config_salvar',
  'plataforma.email.config_testar',
  'plataforma.email.config_revogar',
  // Paridade ADR 0090: gestão dos provedores de Assistente IA no Superadmin (exclusivo Master)
  'plataforma.ia.ver',
  'plataforma.ia.provedor_salvar',
  'plataforma.ia.provedor_ativar',
  'plataforma.ia.provedor_testar',
  'plataforma.ia.provedor_revogar',
  // Painel E-mail SMTP transacional no Superadmin (exclusivo Master)
  'plataforma.smtp.ver',
  'plataforma.smtp.testar',
  'plataforma.smtp.salvar',
  // T-0238: subdomínio por empresa, DNS automático de e-mail, ativação pré-preenchida e Painel Unificado Contas
  'plataforma.empresa.subdominio',
  'plataforma.email.dns_config_salvar',
  'plataforma.email.subdominio_provisionar',
  'plataforma.email.conta_ativar',
  'plataforma.contas.ver',
  'plataforma.contas.editar',
  'plataforma.contas.inativar',
  // Migração 0160: exclusão permanente de empresa de homologação/teste com trava fiscal rígida (Regra 7)
  'plataforma.empresa.excluir',
] as const;
export type AcaoPlataforma = (typeof ACOES_PLATAFORMA)[number];

/**
 * O par (assunto, verbo) da matriz de cada ação (ADR 0012 §1-C §2; RN-CORE-55), o mesmo da `permissao_da_funcao()` da
 * 0110 para as funções que a ação chama. `null` = fora da matriz: só o Master (Perfis, §3.5; Banco de Dados, ADR 0028; E-mail, ADR 0029; IA, paridade ADR 0090; SMTP). Ação nova sem linha aqui não
 * compila. Trocar e-mail e enviar senha temporária são `editar` no assunto do alvo. A ação de rota que serve a leitura e a
 * escrita (ex.: `plataforma.cadastros.carga`) tem o par da escrita; o `GET` dela pede só o `ver` (`parDaRotaPlataforma`).
 */
export const ASSUNTO_DA_ACAO_PLATAFORMA: Readonly<Record<AcaoPlataforma, ParPermissaoPlataforma | null>> = Object.freeze({
  'plataforma.empresa.ver': { assunto: 'empresas', verbo: 'ver' },
  'plataforma.empresa.criar': { assunto: 'empresas', verbo: 'criar' },
  'plataforma.empresa.situacao': { assunto: 'empresas', verbo: 'inativar' },
  'plataforma.modulos.alterar': { assunto: 'empresas', verbo: 'editar' },
  'plataforma.admin.criar': { assunto: 'usuarios_clientes', verbo: 'criar' },
  'plataforma.admin.redefinir_senha': { assunto: 'usuarios_clientes', verbo: 'editar' },
  'plataforma.admin.revelar_email': { assunto: 'usuarios_clientes', verbo: 'ver' },
  'plataforma.empresa.atualizar_receita': { assunto: 'empresas', verbo: 'editar' },
  'plataforma.empresa.revelar_contato': { assunto: 'empresas', verbo: 'ver' },
  'plataforma.integracao_fdv.ver': { assunto: 'integracao', verbo: 'ver' },
  'plataforma.integracao_fdv.configurar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.integracao_fdv.operar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.cadastros.carga': { assunto: 'empresas', verbo: 'editar' },
  'plataforma.cadastros.zerar': { assunto: 'empresas', verbo: 'inativar' },
  'plataforma.cadastros.entrada': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.empresa.salvar_ficha': { assunto: 'empresas', verbo: 'editar' },
  'plataforma.empresa.trocar_cnpj': { assunto: 'empresas', verbo: 'editar' },
  'plataforma.usuario.ver': { assunto: 'usuarios_clientes', verbo: 'ver' },
  'plataforma.usuario.criar': { assunto: 'usuarios_clientes', verbo: 'criar' },
  'plataforma.usuario.editar': { assunto: 'usuarios_clientes', verbo: 'editar' },
  'plataforma.usuario.redefinir_senha': { assunto: 'usuarios_clientes', verbo: 'editar' },
  'plataforma.usuario.inativar': { assunto: 'usuarios_clientes', verbo: 'inativar' },
  'plataforma.usuario.reativar': { assunto: 'usuarios_clientes', verbo: 'inativar' },
  'plataforma.usuario.excluir': { assunto: 'usuarios_clientes', verbo: 'inativar' },
  'plataforma.equipe.ver': { assunto: 'usuarios_plataforma', verbo: 'ver' },
  'plataforma.equipe.criar': { assunto: 'usuarios_plataforma', verbo: 'criar' },
  'plataforma.equipe.editar': { assunto: 'usuarios_plataforma', verbo: 'editar' },
  'plataforma.equipe.situacao': { assunto: 'usuarios_plataforma', verbo: 'inativar' },
  'plataforma.equipe.trocar_email': { assunto: 'usuarios_plataforma', verbo: 'editar' },
  'plataforma.equipe.enviar_senha_temporaria': { assunto: 'usuarios_plataforma', verbo: 'editar' },
  'plataforma.equipe.auditoria': { assunto: 'auditoria', verbo: 'ver' },
  'plataforma.notificacao.ver': { assunto: 'notificacoes', verbo: 'ver' },
  'plataforma.notificacao.publicar': { assunto: 'notificacoes', verbo: 'criar' },
  'plataforma.usuario.trocar_email': { assunto: 'usuarios_clientes', verbo: 'editar' },
  'plataforma.usuario.enviar_senha_temporaria': { assunto: 'usuarios_clientes', verbo: 'editar' },
  'plataforma.perfil.ver': null,
  'plataforma.perfil.editar': null,
  'plataforma.programa.gerir': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.integracao.ver': { assunto: 'integracao', verbo: 'ver' },
  'plataforma.api.credencial.criar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.credencial.editar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.credencial.rotacionar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.credencial.revogar': { assunto: 'integracao', verbo: 'inativar' },
  'plataforma.api.credencial.copiar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.webhook.criar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.webhook.editar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.webhook.rotacionar_segredo': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.webhook.testar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.webhook.dlq_reprocessar': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.api.lote.confirmar_inativacao': { assunto: 'integracao', verbo: 'editar' },
  'plataforma.banco.status': null,
  'plataforma.banco.testar': null,
  'plataforma.banco.inspecionar': null,
  'plataforma.banco.preparar': null,
  'plataforma.banco.copiar': null,
  'plataforma.banco.operacao': null,
  'plataforma.banco.ativar': null,
  'plataforma.banco.reverter': null,
  'plataforma.email.ver': null,
  'plataforma.email.conta_criar': null,
  'plataforma.email.conta_editar': null,
  'plataforma.email.conta_redefinir_senha': null,
  'plataforma.email.caixa_criar': null,
  'plataforma.email.caixa_editar': null,
  'plataforma.email.caixa_membros': null,
  'plataforma.email.assinatura_salvar': null,
  'plataforma.email.config_salvar': null,
  'plataforma.email.config_testar': null,
  'plataforma.email.config_revogar': null,
  'plataforma.ia.ver': null,
  'plataforma.ia.provedor_salvar': null,
  'plataforma.ia.provedor_ativar': null,
  'plataforma.ia.provedor_testar': null,
  'plataforma.ia.provedor_revogar': null,
  'plataforma.smtp.ver': null,
  'plataforma.smtp.testar': null,
  'plataforma.smtp.salvar': null,
  'plataforma.empresa.subdominio': { assunto: 'empresas', verbo: 'editar' },
  'plataforma.email.dns_config_salvar': null,
  'plataforma.email.subdominio_provisionar': null,
  'plataforma.email.conta_ativar': null,
  'plataforma.contas.ver': { assunto: 'usuarios_clientes', verbo: 'ver' },
  'plataforma.contas.editar': { assunto: 'usuarios_clientes', verbo: 'editar' },
  'plataforma.contas.inativar': { assunto: 'usuarios_clientes', verbo: 'inativar' },
  'plataforma.empresa.excluir': { assunto: 'empresas', verbo: 'inativar' },
});

/**
 * O perfil pode a ação, na matriz vigente (RN-CORE-55)? Ordem: o Master pode tudo → ação fora da matriz (Perfis) só o
 * Master → trava D3 → a matriz vigente (lida do banco no pedido; sem ela, o padrão do perfil). A API usa a matriz da
 * sessão e a função SQL revalida (MXS13/MXS16). A hierarquia sobre a conta alvo é outra checagem
 * (`podeAgirSobrePlataforma`). Função pura.
 */
export function permiteAcaoPlataforma(perfil: PerfilPlataforma, acao: AcaoPlataforma, matriz?: MatrizPermissoesPlataforma): boolean {
  if (perfil === 'superadmin') return true;
  const par = ASSUNTO_DA_ACAO_PLATAFORMA[acao];
  return par !== null && permiteParPlataforma(perfil, par, matriz);
}

/** O par que a ROTA pede: o da ação; num `GET`, só o `ver` do mesmo assunto (a leitura nunca pede mais que ver). */
export function parDaRotaPlataforma(acao: AcaoPlataforma, metodo: MetodoHttp): ParPermissaoPlataforma | null {
  const par = ASSUNTO_DA_ACAO_PLATAFORMA[acao];
  return par && metodo === 'GET' ? { assunto: par.assunto, verbo: 'ver' } : par;
}

/** A rota de plataforma vale para o perfil (a checagem da apps/api antes do corpo e da transação)? Função pura. */
export function permiteRotaPlataforma(perfil: PerfilPlataforma, rota: { acao: AcaoPlataforma; metodo: MetodoHttp }, matriz?: MatrizPermissoesPlataforma): boolean {
  if (perfil === 'superadmin') return true;
  const par = parDaRotaPlataforma(rota.acao, rota.metodo);
  return par !== null && permiteParPlataforma(perfil, par, matriz);
}

/**
 * "É Administrador" da equipe (RD-2459): o perfil pode todas as escritas da equipe. Derivado da matriz
 * (`permiteAcaoPlataforma`), fonte única da apps/api e da apps/web (botões de criar, editar e situação). O Analista nunca
 * (D3). Sem matriz, o padrão do perfil.
 */
export function gereEquipePlataforma(perfil: PerfilPlataforma, matriz?: MatrizPermissoesPlataforma): boolean {
  return ACOES_MUTACAO_EQUIPE.every((acao) => permiteAcaoPlataforma(perfil, acao, matriz));
}

/** "Vê a auditoria" da equipe (RD-2459): a aba e o `GET /equipe/auditoria`, pela mesma matriz. */
export function veAuditoriaEquipe(perfil: PerfilPlataforma, matriz?: MatrizPermissoesPlataforma): boolean {
  return permiteAcaoPlataforma(perfil, 'plataforma.equipe.auditoria', matriz);
}

/**
 * O `perfil` de cada membro na lista: Master e Administrador (nível 2 ou mais, como a `equipe_listar()` da 0110); o
 * Analista não vê o perfil dos outros.
 */
export function vePerfilDaEquipe(perfil: PerfilPlataforma): boolean {
  return NIVEL_PERFIL_PLATAFORMA[perfil] >= 2;
}

/**
 * O UUID do parâmetro de rota `nome` (padrão `id`, o da empresa em `/empresas/:id/...`). Fora do formato = 400 `VALIDACAO`
 * com `{ [nome]: 'UUID inválido' }`. Fonte única para os plugins de plataforma (RD-1820).
 */
export function uuidDaRota(params: Readonly<Record<string, string | undefined>>, nome = 'id'): string {
  const v = params[nome];
  if (typeof v !== 'string' || !PADRAO_UUID.test(v)) throw erros.validacao({ [nome]: 'UUID inválido' });
  return v;
}

/** Sessão do superadmin, lida do cookie `COOKIE_CONFIG` pela apps/api. Sem tenant; o perfil de plataforma fica na sessão lida pela apps/api (T-0140-B). */
export interface SessaoPlataforma {
  superadmin_id: string;
  sessao_id: string;
}

/** Auditoria de plataforma: `tenant_id` é a empresa ALVO; o autor é o `superadmin_id` da sessão (nunca e-mail nem nome). */
export interface DadosAuditoriaPlataforma extends DadosAuditoria {
  tenant_id: string;
}

/**
 * Porta do banco de plataforma (adaptador na apps/api): abre a transação com o papel de plataforma e a sessão posta só
 * nela (`SET LOCAL ROLE` + `set_config(..., true)`), para as funções SECURITY DEFINER conferirem a sessão no banco.
 */
export interface BancoPlataforma {
  comPlataforma<R>(sessao: SessaoPlataforma, fn: (tx: Transacao) => Promise<R>): Promise<R>;
}

/**
 * Porta do login do superadmin (só a apps/api): além da transação com sessão, uma transação no papel de plataforma SEM
 * sessão, para as funções "não" e "troca" da lista fechada (login, falha, abrir sessão, sessão pelo hash do token).
 */
export interface BancoPlataformaComLogin extends BancoPlataforma {
  antesDaSessao<R>(fn: (tx: Transacao) => Promise<R>): Promise<R>;
}

/**
 * Porta da transação de tenant das rotas por etapa (só a apps/api injeta): o `comTenant` do `Banco` da API (`BancoPg` no
 * papel `macuxierp_app`, `app.tenant_id` com `set_config(..., true)`), numa conexão e numa transação NOVAS.
 */
export type BancoTenantPlataforma = Pick<Banco, 'comTenant'>;

/** A parte do pino que a rota de plataforma usa (sem o SDK importar o pino). Nunca segredo, chave, senha nem dado pessoal. */
export interface LogPlataforma {
  warn(campos: Record<string, unknown>, msg: string): void;
}

interface ContextoPlataformaBase {
  sessao: SessaoPlataforma;
  request_id: string;
  agora: Date;
  /** Log do pedido (a apps/api sempre injeta, já com `modulo` e o id do pedido); opcional para os testes de plugin. */
  log?: LogPlataforma;
}

/**
 * Limites do envio de senha temporária pela equipe (RN-CORE-57; ADR 0012 §1-C §5), em memória da API (como o do IP):
 * 20 envios por hora por quem envia; 1 a cada 60 s por alvo (evita o duplo clique e a caixa cheia). Acima, 429
 * `MUITAS_TENTATIVAS` com `Retry-After`. Nenhum dos dois trava o "Esqueci a senha" do titular.
 */
export const LIMITES_ENVIO_SENHA_TEMPORARIA = Object.freeze({
  por_remetente: Object.freeze({ maximo: 20, janela_s: 3600 } as const),
  por_alvo: Object.freeze({ maximo: 1, janela_s: 60 } as const),
} as const);

/**
 * Porta das contas (T-0165; RN-CORE-56 a RN-CORE-58), que a apps/api injeta no `ContextoPlataforma` das rotas comuns
 * (`c.contas`). É o ponto de extensão do plugin do `/config` do modulo-core (usuários dos clientes) e da gestão da equipe:
 * - a senha temporária em claro NUNCA sai da porta: o plugin recebe só o hash argon2id para a função SQL, e o e-mail
 *   (com a senha) sai pela porta de e-mail da API depois do COMMIT da rota (resposta 2xx); rota que falha não envia nada;
 * - os e-mails só saem depois do COMMIT; em homologação e teste (sem SMTP), o envio só é registrado (RN-CORE-13);
 * - nada daqui vai a log (o log leva só o `envio_id` do aceite).
 */
export interface ContasPlataforma {
  /**
   * RN-CORE-57/58: confere os limites (`LIMITES_ENVIO_SENHA_TEMPORARIA`; 429 antes de qualquer escrita), gera a temporária
   * (fonte única, 18 caracteres) e devolve só o hash argon2id; agenda o e-mail do `modelo` ao `para` para depois do
   * COMMIT. `alvo_id` = a conta (equipe ou usuário do cliente); ausente na criação (só o limite por quem envia vale).
   * Uma chamada por pedido e por alvo.
   */
  senhaTemporaria(p: { alvo_id?: string; para: string; modelo: ModeloEmailComSenha }): Promise<{ hash: string }>;
  /** Hash argon2id de um segredo sorteado e descartado: a conta do cliente nasce sem senha que alguém conheça (RN-CORE-58). */
  hashDescartado(): Promise<string>;
  /** D4 A: o HMAC do e-mail para o de/para da auditoria (`hmacEmailAuditoria`); sem a chave do servidor, 503. */
  hmacEmail(email: string): string;
  /** RN-CORE-56: agenda o aviso "Seu e-mail de acesso foi alterado" ao e-mail ANTIGO, para depois do COMMIT. */
  avisarEmailAlterado(para: string): void;
}

/** Contexto da rota de plataforma comum: tudo numa transação só, no papel de plataforma. */
export interface ContextoPlataforma extends ContextoPlataformaBase {
  tx: Transacao;
  auditar(dados: DadosAuditoriaPlataforma): Promise<void>;
  /** T-0165: a porta das contas (a apps/api sempre injeta; opcional para os testes de plugin). */
  contas?: ContasPlataforma;
  /** T-0165: o perfil e a matriz vigentes de quem pede (lidos com a sessão, neste pedido), para a hierarquia na rota. */
  ator?: { perfil: PerfilPlataforma; matriz: MatrizPermissoesPlataforma };
  /** Paridade ADR 0090: chave mestra do cofre de IA (`MACUXIERP_CHAVE_IA`, 32 bytes); ausente = cofre indisponível (503). */
  chaveIa?: Buffer | null;
}

/**
 * Contexto da rota `transacoes: 'por_etapa'` (só a carga do portal, T-0058; ADR 0013, adendo de 23/11/2026). Não há `tx`:
 * cada etapa abre e fecha (COMMIT) a própria transação, uma de cada vez, nunca uma dentro da outra.
 * - `comPlataforma`: transação NOVA no papel `macuxierp_config`, com a sessão do superadmin (as funções SECURITY DEFINER
 *   revalidam). Em deadlock (`40P01`) é refeita uma vez, como nas rotas comuns.
 * - `comTenant`: transação NOVA no papel `macuxierp_app`, com `app.tenant_id` = `tenantId`, FORA de qualquer transação
 *   de plataforma (aberta junto, a escrita do tenant poderia esperar um bloqueio da transação de plataforma ociosa, que
 *   espera a de tenant: impasse que o banco não vê). A RLS vale igual ao BKO. Só aceita o `:id` da rota e só depois de
 *   uma `comPlataforma` concluída (a etapa que confere empresa ativa e licença); fora disso é erro de programação. Sem
 *   retentativa. Com `tempoMaximoMs` na rota, a transação tem o prazo da rota (503 ao passar, contado desde o pedido).
 */
export interface ContextoPlataformaPorEtapa extends ContextoPlataformaBase {
  comPlataforma<R>(fn: (tx: Transacao) => Promise<R>): Promise<R>;
  comTenant<R>(tenantId: string, fn: (tx: Transacao) => Promise<R>): Promise<R>;
}

/**
 * Contexto da rota `transacoes: 'sem_transacao'` (ex.: `/v1/plataforma/banco/*`, que chama o controlador `dbctl` por
 * 25–120 s): não mantém transação SQL nem conexão do pool aberta enquanto operações externas rodam. Cada consulta ou
 * escrita no PostgreSQL abre e fecha sua própria transação curta via `comPlataforma`, uma de cada vez.
 */
export interface ContextoPlataformaSemTransacao extends ContextoPlataformaBase {
  comPlataforma<R>(fn: (tx: Transacao) => Promise<R>): Promise<R>;
}

interface RotaPlataformaBase<TC, TQ> {
  metodo: MetodoHttp;
  /** Relativo a `/v1/plataforma`, começando com `/` (ex.: `/empresas/:id/modulos`). Nunca `/auth/*` (da apps/api). */
  caminho: string;
  acao: AcaoPlataforma;
  corpo?: z.ZodType<TC, z.ZodTypeDef, unknown>;
  consulta?: z.ZodType<TQ, z.ZodTypeDef, unknown>;
  /**
   * `multipart/form-data` (POST, PUT ou PATCH), com as mesmas regras e limites do `RotaModulo.multipart` (a carga do BKO,
   * T-0026): lido depois da sessão e antes de qualquer transação; os arquivos chegam em `e.arquivos`/`e.todosArquivos`.
   */
  multipart?: MultipartRota;
}

/** Rota comum: o `executar` roda dentro de UMA transação de plataforma (`executarPlataforma`). */
export interface RotaPlataformaUnica<TC = unknown, TQ = unknown> extends RotaPlataformaBase<TC, TQ> {
  transacoes?: 'unica';
  /** Mesmo sentido do `RotaModulo.idempotencia` (só POST, PUT e PATCH), guardada no tenant de referência. */
  idempotencia?: 'opcional' | 'obrigatoria';
  tempoMaximoMs?: undefined;
  /**
   * ADR 0024 §3 (T-0143): a rota exige a própria senha do superadmin no corpo (`ConfirmarSenhaEntrada`). Só POST, sem
   * `Idempotency-Key` e sem multipart. A apps/api, depois da sessão (401) e do perfil (403), separa a senha do corpo
   * (`separarSenhaDoCorpo`), aplica o `LIMITE_CONFIRMAR_SENHA` por superadmin (429), confere a senha na mesma transação
   * da rota (400 `VALIDACAO`, sem contar como falha de login) e responde com `no-store`. O `corpo` da rota valida e o
   * `executar` recebe o corpo SEM a senha.
   */
  confirmarSenha?: true;
  /**
   * T-0165 (RN-CORE-56; ADR 0012 §1-C §4): o editar que troca o e-mail exige a senha de quem edita no campo
   * `senha_confirmacao` (`separarSenhaConfirmacao`), só quando o corpo traz `email`. Mesmo limite, mesma conferência e
   * mesma auditoria da recusa do `confirmarSenha`, com 400 em `campos.senha_confirmacao`. Só PATCH ou POST, sem
   * `Idempotency-Key`, sem multipart e sem `confirmarSenha`. A senha é conferida antes do `executar`; o corpo da rota
   * valida e o `executar` recebem o corpo SEM ela.
   */
  confirmarSenhaAoTrocarEmail?: true;
  executar(c: ContextoPlataforma, e: EntradaChamada<TC, TQ>): Promise<RespostaRota>;
}

/**
 * Rota por etapa (só a carga do portal): sem transação em volta e caminho sempre em `/empresas/:id/...` (o tenant do
 * `comTenant`). Sem `Idempotency-Key` (não há uma transação só para a reserva); a carga é tudo ou nada na transação de
 * tenant e a concorrência é o `MXC01`. `tempoMaximoMs` como no `RotaModulo` (até `TEMPO_MAXIMO_ROTA_MS`).
 */
export interface RotaPlataformaPorEtapa<TC = unknown, TQ = unknown> extends RotaPlataformaBase<TC, TQ> {
  transacoes: 'por_etapa';
  idempotencia?: undefined;
  tempoMaximoMs?: number;
  confirmarSenha?: undefined;
  confirmarSenhaAoTrocarEmail?: undefined;
  executar(c: ContextoPlataformaPorEtapa, e: EntradaChamada<TC, TQ>): Promise<RespostaRota>;
}

/**
 * Rota sem transação envolvente (ex.: `/v1/plataforma/banco/*`): evita manter conexão `idle in transaction` no pool
 * durante chamadas externas longas (`dbctl`). Abre transações curtas sob demanda via `c.comPlataforma`.
 */
export interface RotaPlataformaSemTransacao<TC = unknown, TQ = unknown> extends RotaPlataformaBase<TC, TQ> {
  transacoes: 'sem_transacao';
  idempotencia?: undefined;
  tempoMaximoMs?: undefined;
  confirmarSenha?: undefined;
  confirmarSenhaAoTrocarEmail?: undefined;
  executar(c: ContextoPlataformaSemTransacao, e: EntradaChamada<TC, TQ>): Promise<RespostaRota>;
}

/** A rota como o plugin a declara: o `transacoes` escolhe o contexto do `executar`. */
export type DefinicaoRotaPlataforma<TC = unknown, TQ = unknown> =
  | RotaPlataformaUnica<TC, TQ>
  | RotaPlataformaPorEtapa<TC, TQ>
  | RotaPlataformaSemTransacao<TC, TQ>;

/**
 * A rota "apagada" do plugin, como a apps/api e os testes a recebem: o `executar` aceita o contexto do próprio
 * `transacoes` (a apps/api passa o `ContextoPlataforma` só à rota comum, `ContextoPlataformaPorEtapa` só à por etapa e
 * `ContextoPlataformaSemTransacao` só à sem transação).
 */
export interface RotaPlataforma<TC = unknown, TQ = unknown> extends RotaPlataformaBase<TC, TQ> {
  transacoes?: 'unica' | 'por_etapa' | 'sem_transacao';
  idempotencia?: 'opcional' | 'obrigatoria';
  tempoMaximoMs?: number;
  confirmarSenha?: true;
  confirmarSenhaAoTrocarEmail?: true;
  executar(c: ContextoPlataforma | ContextoPlataformaPorEtapa | ContextoPlataformaSemTransacao, e: EntradaChamada<TC, TQ>): Promise<RespostaRota>;
}

/** Ajuda de tipo, como o `definirRota`: infere corpo e consulta e devolve a rota "apagada" para o plugin. */
export function definirRotaPlataforma<TC = undefined, TQ = undefined>(r: DefinicaoRotaPlataforma<TC, TQ>): RotaPlataforma {
  return r as unknown as RotaPlataforma;
}

export interface PluginPlataforma {
  rotas: readonly RotaPlataforma[];
}

/** Prefixo obrigatório da rota por etapa: o `:id` é o tenant do `comTenant`. */
const PREFIXO_POR_ETAPA = '/empresas/:id/';

/**
 * Valida no carregamento: caminho com `/`, fora de `/auth`, sem repetição, idempotência só em escrita, multipart como no
 * `definirPlugin`, na rota por etapa caminho em `/empresas/:id/` sem idempotência e `tempoMaximoMs` no limite, e na rota
 * sem transação sem idempotência nem `tempoMaximoMs`.
 */
export function definirPluginPlataforma(rotas: readonly RotaPlataforma[]): PluginPlataforma {
  const vistas = new Set<string>();
  for (const r of rotas) {
    const id = `${r.metodo} ${r.caminho}`;
    if (!r.caminho.startsWith('/')) throw new PluginInvalido(`plataforma: caminho "${r.caminho}" sem "/" inicial`);
    if (r.caminho === '/auth' || r.caminho.startsWith('/auth/')) throw new PluginInvalido(`plataforma: ${id} é da apps/api (login do superadmin)`);
    if (r.idempotencia && r.metodo !== 'POST' && r.metodo !== 'PUT' && r.metodo !== 'PATCH') {
      throw new PluginInvalido(`plataforma: Idempotency-Key só em POST, PUT ou PATCH (${id})`);
    }
    validarMultipartDaRota('plataforma', id, r);
    if (r.confirmarSenha !== undefined) {
      // ADR 0024 §3: a senha vai só no corpo de um POST e nunca em resposta guardada nem em arquivo.
      if (r.confirmarSenha !== true) throw new PluginInvalido(`plataforma: confirmarSenha só aceita true (${id})`);
      if (r.metodo !== 'POST') throw new PluginInvalido(`plataforma: confirmarSenha só em POST (${id})`);
      if (r.idempotencia) throw new PluginInvalido(`plataforma: confirmarSenha sem Idempotency-Key (${id})`);
      if (r.multipart) throw new PluginInvalido(`plataforma: confirmarSenha sem multipart (${id})`);
      if (r.transacoes === 'por_etapa' || r.transacoes === 'sem_transacao') throw new PluginInvalido(`plataforma: confirmarSenha só na rota de transação única (${id})`);
    }
    if (r.confirmarSenhaAoTrocarEmail !== undefined) {
      // T-0165: a senha de quem edita vai só no corpo de um PATCH ou POST, nunca em resposta guardada nem em arquivo.
      if (r.confirmarSenhaAoTrocarEmail !== true) throw new PluginInvalido(`plataforma: confirmarSenhaAoTrocarEmail só aceita true (${id})`);
      if (r.metodo !== 'PATCH' && r.metodo !== 'POST') throw new PluginInvalido(`plataforma: confirmarSenhaAoTrocarEmail só em PATCH ou POST (${id})`);
      if (r.idempotencia) throw new PluginInvalido(`plataforma: confirmarSenhaAoTrocarEmail sem Idempotency-Key (${id})`);
      if (r.multipart) throw new PluginInvalido(`plataforma: confirmarSenhaAoTrocarEmail sem multipart (${id})`);
      if (r.confirmarSenha) throw new PluginInvalido(`plataforma: confirmarSenhaAoTrocarEmail e confirmarSenha na mesma rota (${id})`);
      if (r.transacoes === 'por_etapa' || r.transacoes === 'sem_transacao') throw new PluginInvalido(`plataforma: confirmarSenhaAoTrocarEmail só na rota de transação única (${id})`);
    }
    if (r.transacoes === 'por_etapa') {
      if (!r.caminho.startsWith(PREFIXO_POR_ETAPA)) throw new PluginInvalido(`plataforma: rota por etapa fora de ${PREFIXO_POR_ETAPA} (${id})`);
      if (r.idempotencia) throw new PluginInvalido(`plataforma: rota por etapa sem Idempotency-Key (${id})`);
      validarTempoMaximoDaRota('plataforma', id, r);
    } else if (r.transacoes === 'sem_transacao') {
      if (r.idempotencia) throw new PluginInvalido(`plataforma: rota sem transação sem Idempotency-Key (${id})`);
      if (r.tempoMaximoMs !== undefined) throw new PluginInvalido(`plataforma: tempoMaximoMs só na rota por etapa (${id})`);
    } else if (r.tempoMaximoMs !== undefined) {
      throw new PluginInvalido(`plataforma: tempoMaximoMs só na rota por etapa (${id})`);
    }
    if (vistas.has(id)) throw new PluginInvalido(`plataforma: rota repetida ${id}`);
    vistas.add(id);
  }
  return Object.freeze({ rotas });
}

export interface PedidoPlataforma<R> {
  sessao: SessaoPlataforma | null;
  banco: BancoPlataforma;
  executar: (tx: Transacao, sessao: SessaoPlataforma) => Promise<R>;
}

/**
 * Ordem de checagem da rota de plataforma: sessão de superadmin (401) → transação de plataforma. Sem licença de tenant e
 * sem perfil de empresa; o perfil de plataforma (`permiteAcaoPlataforma`, T-0140-B) a apps/api confere antes, com o
 * perfil vigente lido junto com a sessão. Separação das credenciais de tenant e de plataforma: ver
 * apps/api/src/plataforma/rotas.ts.
 */
export async function executarPlataforma<R>(p: PedidoPlataforma<R>): Promise<R> {
  const { sessao } = p;
  if (!sessao) throw erros.naoAutenticado();
  return p.banco.comPlataforma(sessao, (tx) => p.executar(tx, sessao));
}

export interface PedidoPlataformaPorEtapa<R> {
  sessao: SessaoPlataforma | null;
  banco: BancoPlataforma;
  bancoTenant: BancoTenantPlataforma;
  /** O `:id` da rota: o único tenant que o `comTenant` aceita. */
  tenantDaRota: string;
  request_id: string;
  agora: Date;
  /** Prazo da transação de tenant (o `transacaoComPrazo` da rota com `tempoMaximoMs`); ausente = sem prazo. */
  prazoTenant?: (tx: Transacao) => Transacao;
  executar: (c: ContextoPlataformaPorEtapa) => Promise<R>;
}

/**
 * Ordem da rota por etapa: sessão de superadmin (401) → `executar` com as transações abertas pela própria rota, uma de
 * cada vez (ver `ContextoPlataformaPorEtapa`). Uso fora da regra (aninhada, em paralelo, tenant que não é o da rota ou
 * `comTenant` antes da 1ª `comPlataforma` concluída) é `Error` de programação (500), nunca `ErroApi`.
 */
export async function executarPlataformaPorEtapa<R>(p: PedidoPlataformaPorEtapa<R>): Promise<R> {
  const { sessao } = p;
  if (!sessao) throw erros.naoAutenticado();
  let aberta = false;
  let conferida = false;
  const uma = async <T>(abrir: () => Promise<T>): Promise<T> => {
    if (aberta) throw new Error('plataforma: transação por etapa aberta dentro de outra (uma de cada vez)');
    aberta = true;
    try {
      return await abrir();
    } finally {
      aberta = false;
    }
  };
  return p.executar({
    sessao,
    request_id: p.request_id,
    agora: p.agora,
    comPlataforma: (fn) =>
      uma(async () => {
        const r = await p.banco.comPlataforma(sessao, fn);
        conferida = true;
        return r;
      }),
    comTenant: (tenantId, fn) => {
      if (!PADRAO_UUID.test(tenantId) || tenantId.toLowerCase() !== p.tenantDaRota.toLowerCase()) {
        return Promise.reject(new Error('plataforma: comTenant só com o tenant do :id da rota'));
      }
      if (!conferida) return Promise.reject(new Error('plataforma: comTenant antes da etapa de plataforma que confere a empresa'));
      const prazo = p.prazoTenant;
      return uma(() => p.bancoTenant.comTenant(tenantId, (tx) => fn(prazo ? prazo(tx) : tx)));
    },
  });
}

export interface PedidoPlataformaSemTransacao<R> {
  sessao: SessaoPlataforma | null;
  banco: BancoPlataforma;
  request_id: string;
  agora: Date;
  log?: LogPlataforma;
  executar: (c: ContextoPlataformaSemTransacao) => Promise<R>;
}

/**
 * Executa rota de plataforma `sem_transacao`: valida sessão (401) e entrega `comPlataforma` para abrir transações
 * curtas (uma por vez, nunca aninhadas), liberando a conexão do pool imediatamente antes de chamadas externas longas.
 */
export async function executarPlataformaSemTransacao<R>(p: PedidoPlataformaSemTransacao<R>): Promise<R> {
  const { sessao } = p;
  if (!sessao) throw erros.naoAutenticado();
  let aberta = false;
  return p.executar({
    sessao,
    request_id: p.request_id,
    agora: p.agora,
    ...(p.log ? { log: p.log } : {}),
    comPlataforma: async (fn) => {
      if (aberta) throw new Error('plataforma: transação aberta dentro de outra (uma de cada vez)');
      aberta = true;
      try {
        return await p.banco.comPlataforma(sessao, fn);
      } finally {
        aberta = false;
      }
    },
  });
}
