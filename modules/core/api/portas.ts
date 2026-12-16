/**
 * Portas do plugin do core. A API monta as implementações (PostgreSQL, argon2id, S3, chave do secret) e passa a
 * `criarPluginCore`; os testes usam `RepositorioCoreMemoria`. Linhas com `Date`: a serialização para o contrato é das rotas.
 */
import type { Armazenamento, ModeloEmailComSenha, Transacao } from '@macuxierp/platform-sdk';
import type { OrigemCertificado } from '@macuxierp/platform-sdk/certificado-origem';
import type {
  BasePerfilAcesso,
  HierarquiaDoUsuario,
  MatrizPerfisAcesso,
  OrigemPerfilAcesso,
  OuvinteUsuarioGravado,
  Perfil,
  ResumoUsuario,
} from '../contracts';

/** Colunas cifradas do A1 em `core.certificado`; o formato (cifrado, tag, nonce) está em `colunas-a1.ts`. */
export interface A1Cifrado {
  pfx_cifrado: Buffer;
  pfx_nonce: Buffer;
  senha_cifrada: Buffer;
  senha_nonce: Buffer;
}

export interface LinhaEmpresa {
  id: string;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string;
  ie: string | null;
  /** @deprecated RN-CORE-52: o fuso é do tenant (`plataforma.tenant.fuso`); a coluna `core.empresa.fuso` não é mais lida nem editada. */
  fuso?: string;
  updated_at: Date;
}

export interface LinhaUsuario {
  id: string;
  nome: string;
  /** ADR 0025: nulo no usuário sem acesso (RN-CORE-46). */
  email: string | null;
  perfil: Perfil;
  filial_ids: string[];
  ativo: boolean;
  external_id: string | null;
  /** ADR 0025 (0097): ausente (repositório antigo, dublê) = acessa. */
  acessa_sistema?: boolean;
  /** Dado pessoal: só na resposta da API, nunca em log, evento nem auditoria. */
  telefone?: string | null;
  data_nascimento?: string | null;
  email_recuperacao?: string | null;
  superior_id?: string | null;
  /** RN-CORE-43 e RN-CORE-45: preenchidos pela rota (`enriquecer`), não pela consulta do usuário. */
  superior?: ResumoUsuario | null;
  gerente?: ResumoUsuario | null;
  ultimo_acesso_em: Date | null;
  /** Trava do login (falhas): vigente = situação bloqueado (RN-CORE-17). */
  bloqueado_ate?: Date | null;
  updated_at: Date;
}

export type PatchUsuario = Partial<
  Pick<
    LinhaUsuario,
    'nome' | 'perfil' | 'filial_ids' | 'ativo' | 'email' | 'telefone' | 'data_nascimento' | 'email_recuperacao' | 'acessa_sistema' | 'superior_id'
  >
> & {
  /** Dar acesso a quem não tinha (RN-CORE-46): a senha provisória nasce junto, senão o CHECK do banco recusa. */
  senha_hash?: string;
};

export interface NovoUsuario extends Omit<LinhaUsuario, 'ultimo_acesso_em' | 'updated_at' | 'superior' | 'gerente'> {
  /** Nulo no usuário sem acesso. */
  senha_hash: string | null;
}

/** Filtros da lista e do resumo (RN-CORE-47: `restrito_a` = ids da equipe do gerente ou supervisor). */
export interface FiltroUsuarios {
  limite: number;
  cursor?: string;
  busca?: string;
  inativos: boolean;
  perfil?: string;
  superior_id?: string;
  acessa_sistema?: boolean;
  restrito_a?: readonly string[];
}

export interface LinhaHistoricoSuperior {
  id: string;
  superior_de: ResumoUsuario | null;
  superior_para: ResumoUsuario | null;
  perfil: Perfil;
  alterado_em: Date;
  alterado_por_nome: string | null;
}

export interface CandidatoSuperiorLinha extends ResumoUsuario {
  perfil: Perfil;
}

export interface LinhaLicenca {
  modulo: string;
  ativo: boolean;
  valido_ate: Date | null;
}

/** Resumo do certificado: nunca as colunas cifradas (o app nem tem permissão de lê-las, ADR 0005). */
export interface LinhaCertificado {
  id: string;
  filial_id: string;
  titular: string;
  cnpj: string;
  valido_de: Date;
  valido_ate: Date;
  impressao_digital: string;
  ativo: boolean;
  origem: OrigemCertificado;
}

export interface NovoCertificado extends Omit<LinhaCertificado, 'ativo' | 'origem'>, A1Cifrado {
  chave_versao: number;
  /** Omitida = ORIGEM_CERTIFICADO_PADRAO; o A1 de teste do operador informa 'teste'. */
  origem?: OrigemCertificado;
}

export interface LinhaAmbiente {
  filial_id: string;
  ambiente: 'homologacao' | 'producao';
  recado_aprovacao: string | null;
}

export interface LinhaAuditoria {
  id: string;
  usuario_id: string | null;
  usuario_nome?: string | null;
  acao: string;
  entidade: string;
  entidade_id: string | null;
  antes: unknown;
  depois: unknown;
  ocorrido_em: Date;
}

export interface LinhaExportacao {
  id: string;
  estado: 'pendente' | 'gerando' | 'pronta' | 'falhou' | 'expirada';
  arquivo_id: string | null;
  concluida_em: Date | null;
  expira_em: Date | null;
}

/** T-0153 (RN-CORE-50): notificação da empresa com a leitura do usuário da sessão; a retirada nem sai do repositório. */
export interface LinhaNotificacao {
  id: string;
  tipo: string;
  titulo: string;
  texto: string;
  link: string | null;
  publicado_em: Date;
  lida: boolean;
  /** Texto opaco `<microssegundos>.<id>` montado no SQL (sem perder os microssegundos de `publicado_em`). */
  cursor: string;
}

export interface RepositorioCore {
  empresa(tx: Transacao): Promise<LinhaEmpresa | null>;
  /** token: 0 linhas = null */
  atualizarEmpresa(tx: Transacao, dados: Pick<LinhaEmpresa, 'razao_social' | 'nome_fantasia' | 'ie'>, agora: Date, token?: Date): Promise<LinhaEmpresa | null>;

  listarUsuarios(tx: Transacao, f: FiltroUsuarios): Promise<LinhaUsuario[]>;
  /** ADR 0025: trio do momento (`plataforma.hierarquia_do_usuario`); lote = uma consulta. Sem linha = usuário fora do tenant. */
  hierarquias(tx: Transacao, ids: readonly string[]): Promise<HierarquiaDoUsuario[]>;
  /** RN-CORE-45/47: ids vivos abaixo do usuário (diretos e indiretos, 10 níveis); filtro opcional por perfil. */
  subordinados(tx: Transacao, usuarioId: string, perfil?: string): Promise<string[]>;
  /** RN-CORE-43: subordinados diretos vivos (trocar perfil, inativar ou excluir é recusado enquanto houver). */
  contarSubordinadosDiretos(tx: Transacao, usuarioId: string): Promise<number>;
  resumos(tx: Transacao, ids: readonly string[]): Promise<ResumoUsuario[]>;
  /** RN-CORE-43: usuários vivos e ativos de um dos perfis (candidatos a superior), por nome. */
  candidatosSuperior(tx: Transacao, perfis: readonly string[]): Promise<CandidatoSuperiorLinha[]>;
  historicoSuperior(tx: Transacao, usuarioId: string, f: { limite: number; cursor?: string }): Promise<LinhaHistoricoSuperior[]>;
  /** ADR 0025 §1.2: `set_config('app.usuario_id', id, true)` na transação; o gatilho do histórico lê o autor daqui. */
  definirAutor(tx: Transacao, usuarioId: string): Promise<void>;
  /** RN-CORE-46: cria (ou mantém) o vendedor sem acesso com o id dado. Idempotente. */
  garantirVendedorSemAcesso(tx: Transacao, d: { id: string; nome: string; filial_id: string; external_id: string | null; ativo?: boolean }): Promise<void>;
  usuarioPorId(tx: Transacao, id: string): Promise<LinhaUsuario | null>;
  usuarioPorEmail(tx: Transacao, email: string): Promise<LinhaUsuario | null>;
  usuarioPorExternalId(tx: Transacao, externalId: string): Promise<LinhaUsuario | null>;
  /** RN-CORE-40 (0090): dos ids recebidos, só os de filiais vivas do tenant da sessão (outro tenant ou excluída não volta). */
  filiaisDoTenant(tx: Transacao, ids: readonly string[]): Promise<string[]>;
  criarUsuario(tx: Transacao, u: NovoUsuario, agora: Date): Promise<LinhaUsuario>;
  /** token: 0 linhas = null. Inativar (`ativo: false`), tirar acesso (`acessa_sistema: false`) ou trocar `senha_hash` revoga as sessões vivas na mesma transação (2A-02). */
  atualizarUsuario(tx: Transacao, id: string, patch: PatchUsuario, agora: Date, token?: Date): Promise<LinhaUsuario | null>;
  /** RN-CORE-17: exclusão lógica (ativo = false e deleted_at); some da lista, libera o e-mail e revoga as sessões vivas na mesma transação (2A-02). Já excluído = null. */
  excluirUsuario(tx: Transacao, id: string, agora: Date): Promise<LinhaUsuario | null>;
  /** Zera também `senha_temporaria_hash` e `senha_temporaria_expira_em` (RN-CORE-13) e revoga todas as sessões vivas do usuário na mesma transação (2A-02). */
  definirSenha(tx: Transacao, id: string, senhaHash: string, agora: Date): Promise<void>;
  /** 2A-02 (RN-CORE-17, RN-CORE-58): revoga todas as sessões vivas (`revogada_em IS NULL`) do usuário em `plataforma.sessao` na transação corrente (RLS isola o tenant). */
  revogarSessoesUsuario?(tx: Transacao, usuarioId: string, agora?: Date): Promise<number>;
  /**
   * RN-CORE-13: o primeiro login certo com a senha atual cancela a temporária pendente. Zera `senha_temporaria_hash` e
   * `senha_temporaria_expira_em` só se havia hash (vencida também é limpa: não há motivo para guardar hash morto).
   * Devolve true se cancelou (a API audita `core.usuario.senha_temporaria_cancelada`, sem a senha), false se não havia.
   * Nunca toca em `senha_hash` nem em `deve_trocar_senha`.
   */
  cancelarSenhaTemporaria(tx: Transacao, usuarioId: string): Promise<boolean>;
  /** RN-CORE-56: o hash argon2id da senha atual de quem edita, para conferir `senha_confirmacao`; `null` = sem usuário. Nunca vai a log nem a resposta. */
  hashDaSenha(tx: Transacao, usuarioId: string): Promise<string | null>;
  /** RN-CORE-13: grava a temporária (hash argon2id) e a expiração, em paralelo à senha atual, que não muda; um pedido novo substitui a temporária anterior. */
  emitirSenhaTemporaria(tx: Transacao, usuarioId: string, hash: string, expiraEm: Date): Promise<void>;
  /** RN-CORE-01: chamar antes de contar. */
  travarAdministradoresAtivos(tx: Transacao): Promise<void>;
  contarAdministradoresAtivos(tx: Transacao, exceto: string): Promise<number>;

  licencas(tx: Transacao): Promise<LinhaLicenca[]>;

  certificados(tx: Transacao, filialId?: string): Promise<LinhaCertificado[]>;
  /** Marca o ativo da filial como substituído e grava o novo, na mesma transação. */
  substituirCertificado(tx: Transacao, novo: NovoCertificado, agora: Date): Promise<void>;

  ambientes(tx: Transacao, filialId?: string): Promise<LinhaAmbiente[]>;
  gravarAmbiente(tx: Transacao, a: LinhaAmbiente & { ambiente: 'homologacao'; alterado_por: string }, agora: Date): Promise<void>;

  auditoria(tx: Transacao, f: { entidade?: string; usuario_id?: string; usuario?: string; de?: Date; ate?: Date; limite: number; cursor?: string }): Promise<LinhaAuditoria[]>;

  criarExportacao(tx: Transacao, id: string, pedidoPor: string, agora: Date): Promise<LinhaExportacao>;
  exportacao(tx: Transacao, id: string): Promise<LinhaExportacao | null>;
  chaveDoArquivo(tx: Transacao, arquivoId: string): Promise<string | null>;

  /** T-0153: vivas da empresa, da mais nova para a mais antiga, a partir do cursor opaco (exclusivo); a rota pede `limite + 1`. */
  notificacoes(tx: Transacao, f: { usuario_id: string; cursor: string | null; limite: number }): Promise<LinhaNotificacao[]>;
  /** RN-CORE-50: vivas ainda não lidas pelo usuário (a retirada não conta). */
  contarNotificacoesNaoLidas(tx: Transacao, usuarioId: string): Promise<number>;
  /** `false` = não existe, é de outra empresa ou foi retirada (404). Repetir não muda nada (ON CONFLICT DO NOTHING). */
  marcarNotificacaoLida(tx: Transacao, p: { id: string; usuario_id: string; agora: Date }): Promise<boolean>;
  /** RN-CORE-50: só as do próprio usuário; devolve quantas passaram a lidas. */
  marcarNotificacoesLidas(tx: Transacao, p: { usuario_id: string; agora: Date }): Promise<number>;

  /**
   * RN-CORE-52: fuso do tenant (`plataforma.tenant.fuso`), lido na hora do uso, na transação do tenant. Sem linha visível = `FUSO_PADRAO`.
   * Quem tem `c.fuso` (rota) usa ele; esta leitura é para a porta pública, que não tem o contexto da rota.
   */
  fusoDoTenant(tx: Transacao): Promise<string>;
  /**
   * RN-CORE-52: grava o fuso do tenant da sessão pela `plataforma.gravar_fuso` (0100, SECURITY DEFINER; não recebe tenant).
   * Devolve o fuso anterior. Fuso fora do catálogo IANA do banco = `erros.validacao` (400).
   */
  gravarFusoDoTenant(tx: Transacao, fuso: string): Promise<string>;

  /** P2 (0120, RN-CORE-60): perfis de acesso editáveis da empresa. */
  listarPerfisAcesso(tx: Transacao, f: { busca?: string; situacao: 'ativos' | 'inativos' | 'todos' }): Promise<LinhaPerfilAcesso[]>;
  perfilAcessoPorId(tx: Transacao, id: string): Promise<LinhaPerfilAcesso | null>;
  criarPerfilAcesso(tx: Transacao, novo: NovoPerfilAcesso, agora: Date): Promise<LinhaPerfilAcesso>;
  editarPerfilAcesso(tx: Transacao, id: string, dados: EditarPerfilAcessoBanco, agora: Date): Promise<LinhaPerfilAcesso | null>;
  definirSituacaoPerfilAcesso(tx: Transacao, id: string, ativo: boolean, agora: Date): Promise<LinhaPerfilAcesso | null>;
  excluirPerfilAcesso(tx: Transacao, id: string, agora: Date): Promise<boolean>;
  /** T-0054 (0125, RN-PLA-02/04): situação das licenças da empresa corrente via `plataforma.licencas_do_tenant()`. */
  situacaoLicencas?(tx: Transacao): Promise<import('@macuxierp/platform-sdk').SituacaoLicencasTenant | null>;
  /** T-0054 (0125, ADR 0022 §8): ficha da assinatura da empresa corrente (sob RLS). */
  fichaAssinatura?(tx: Transacao, tenantId: string): Promise<import('@macuxierp/platform-sdk').FichaAssinatura | null>;
  /** 0135: lista planos comerciais ativos (última versão de cada código, sem internos) para o BKO. */
  listarPlanos?(tx: Transacao): Promise<import('@macuxierp/platform-sdk').Plano[]>;
  /** 0135: ajusta adicionais ou troca o plano da empresa corrente via `plataforma.tenant_alterar_assinatura`. */
  alterarAssinatura?(
    tx: Transacao,
    entrada: {
      planoId: string;
      ciclo: import('@macuxierp/platform-sdk').CicloAssinatura;
      adicionais: import('@macuxierp/platform-sdk').AdicionaisContratados;
      vendedoresFdv: number | null;
      pedidoId: string | null;
    },
  ): Promise<import('@macuxierp/platform-sdk').FichaAssinatura>;
  /** T-0238 (0146): subdomínio único (`slug_subdominio`) da empresa da sessão (`plataforma.tenant_subdominio()`). */
  subdominioDoTenant?(tx: Transacao): Promise<string | null>;
  /** T-0238 (0146): provisiona/reativa acesso local aproveitando `email` e `senha_hash` Argon2id da identidade única. */
  liberarAcessoIdentidade?(
    tx: Transacao,
    entrada: {
      tenantId: string;
      email: string;
      nome: string;
      perfil: Perfil;
      senhaHash: string;
      filialIds: string[];
      requestId: string;
    },
    agora: Date,
  ): Promise<LinhaUsuario>;
}

export interface LinhaPerfilAcesso {
  id: string;
  codigo: string;
  nome: string;
  origem: OrigemPerfilAcesso;
  base_perfil: BasePerfilAcesso;
  escopo: string;
  permissoes: MatrizPerfisAcesso;
  ativo: boolean;
  usuarios: number;
  updated_at: Date;
}

export interface NovoPerfilAcesso {
  id: string;
  codigo: string;
  nome: string;
  base_perfil: BasePerfilAcesso;
  escopo: string;
  permissoes: MatrizPerfisAcesso;
}

export interface EditarPerfilAcessoBanco {
  nome: string;
  origem: OrigemPerfilAcesso;
  base_perfil: BasePerfilAcesso;
  escopo: string;
  permissoes: MatrizPerfisAcesso;
}

export interface DadosPfx {
  titular: string;
  cnpj: string;
  valido_de: Date;
  valido_ate: Date;
  impressao_digital: string;
  /** DER do certificado do titular e dos intermediários/raiz do .pfx (T-0079, cadeia ICP-Brasil em produção). */
  certificado_der?: Buffer;
  cadeia_der?: readonly Buffer[];
}

export class PfxInvalido extends Error {
  override readonly name = 'PfxInvalido';
}

/** Abre o `.pfx` com a senha. Lança `PfxInvalido` (senha errada ou arquivo corrompido); CNPJ ausente, divergente ou com DV inválido sai como `ErroCertificado` do SDK. */
export interface LeitorPfx {
  abrir(pfx: Buffer, senha: string): Promise<DadosPfx>;
}

/**
 * Porta das contas do BKO (T-0165; RN-CORE-56 a RN-CORE-58), a implementação da apps/api (a mesma `ContasDoPedido` do
 * `/config`, ligada ao pedido). A senha temporária em claro NUNCA sai da porta: o módulo recebe só o hash argon2id; o e-mail
 * (com a senha, ou o aviso ao e-mail antigo) sai pela porta de e-mail da API depois do COMMIT do pedido (2xx); pedido que
 * falha não envia nada. Em homologação e teste (sem SMTP) o envio só é registrado. Nada daqui vai a log. Os limites
 * (20 por hora por quem envia, 1 a cada 60 s por alvo) são do módulo (`LIMITES_BKO`), não da porta.
 */
export interface ContasBko {
  /** Gera a temporária (fonte única do SDK), devolve só o hash e agenda o e-mail do `modelo` ao `para` para depois do COMMIT. */
  senhaTemporaria(p: { para: string; modelo: ModeloEmailComSenha }): Promise<{ hash: string }>;
  /** Hash argon2id de um segredo sorteado e descartado: a conta nasce sem senha que alguém conheça (RN-CORE-58). */
  hashDescartado(): Promise<string>;
  /** D4 A: o HMAC do e-mail para o de/para da auditoria (`hmacEmailAuditoria`); sem a chave do servidor, 503. */
  hmacEmail(email: string): string;
  /** RN-CORE-56: agenda o aviso "Seu e-mail de acesso foi alterado" ao e-mail ANTIGO, sem citar o novo, para depois do COMMIT. */
  avisarEmailAlterado(para: string): void;
}

export interface DependenciasCore {
  repo: RepositorioCore;
  /**
   * T-0165: a porta das contas do pedido (a apps/api monta uma por pedido). Sem ela, criar usuário com acesso, redefinir a senha,
   * enviar a temporária e trocar o e-mail respondem 503: nenhuma senha de terceiro sai na resposta (RN-CORE-58).
   */
  contas?: (c: { sessao: { usuario_id: string; tenant_id: string }; request_id: string }) => ContasBko;
  /** RN-CORE-56: confere a senha de quem edita (argon2id da plataforma) contra o hash lido; não conta como falha de login. */
  verificarSenha?(hash: string, senha: string): Promise<boolean>;
  /** argon2id da plataforma (apps/api/src/auth/senha.ts): o módulo não conhece o algoritmo. */
  hashSenha(senha: string): Promise<string>;
  leitorPfx: LeitorPfx;
  /** MACUXIERP_CHAVE_A1, já lida com `lerChaveA1` no arranque. */
  chaveA1: Buffer;
  /** Versão da chave mestra gravada em `chave_versao` (rotação futura). */
  chaveVersao?: number;
  armazenamento: Armazenamento;
  /** Bytes aleatórios seguros (padrão: `crypto.randomBytes`). */
  aleatorios?: (n: number) => Uint8Array;
  novoId?: () => string;
  /**
   * ADR 0025: ouvintes síncronos de todo usuário gravado, chamados na mesma transação da gravação (a projeção do
   * vendedor no cadastros). Lista viva: quem monta a API registra depois de criar o plugin.
   */
  ouvintesUsuario?: OuvinteUsuarioGravado[];
  /** T-0238: porta HMAC para consultar/sincronizar identidades no Macuxi FDV (injetável em testes). */
  identidadesRemotas?: import('./identidades-remotas').PortaIdentidadesRemotasCore;
}
