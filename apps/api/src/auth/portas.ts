/**
 * Porta de identidade (desenho T-0002, D1 e D2): `plataforma.tenant`, `plataforma.usuario` e `plataforma.sessao`.
 * Adaptador PostgreSQL: `RepositorioAuthPg`; testes de unidade: `RepositorioAuthMemoria`.
 *
 * `contaPorEmail` roda em `banco.semTenant` (o login ainda não conhece o tenant): no banco, a função
 * `plataforma.conta_por_email()` (`SECURITY DEFINER`, 0079, ADR 0021 §2), que devolve no máximo uma linha, sem hash,
 * nome nem e-mail. O resto roda em `banco.comTenant` (RLS).
 * `filiaisPorIds` alimenta o `GET /v1/auth/eu` (nome e CNPJ das filiais do usuário): no banco, a visão
 * `cadastros.filial_resumo` (`security_invoker`, a RLS da filial vale).
 */
import type { Perfil, Transacao } from '@macuxierp/platform-sdk';

export interface TenantAuth {
  id: string;
  slug: string;
  /** `plataforma.tenant.nome` (a plataforma não lê `core.empresa`). */
  razao_social: string;
  fuso: string;
  situacao: 'ativo' | 'suspenso' | 'encerrado';
}

export interface UsuarioAuth {
  id: string;
  tenant_id: string;
  nome: string;
  email: string;
  senha_hash: string;
  perfil: Perfil;
  filial_ids: string[];
  ativo: boolean;
  falhas_login: number;
  bloqueado_ate: Date | null;
  ultimo_acesso_em?: Date | null;
  foto_data_url?: string | null;
  /** Senha provisória (portal `/config` ou operador): troca obrigatória antes de qualquer rota (T-0052, 0036). */
  deve_trocar_senha: boolean;
  /** Hash argon2id da senha temporária do "Esqueci a senha" (T-0076, 0048); `null`/ausente = nenhuma. */
  senha_temporaria_hash?: string | null;
  /** Vencimento da temporária (72 h); consumida = as duas colunas nulas. */
  senha_temporaria_expira_em?: Date | null;
  /** Migração 0158: data de nascimento (YYYY-MM-DD), e-mail pessoal de recuperação e trava brute-force (5 falhas / 15 min). */
  data_nascimento?: string | null;
  email_recuperacao?: string | null;
  recuperacao_falhas?: number;
  recuperacao_bloqueado_ate?: Date | null;
}

/**
 * A conta achada pelo e-mail (ADR 0021 §2 e §7, opção A): o usuário de empresa vem primeiro; só sem usuário vivo com o
 * e-mail vem o superadmin (`tenant_id` nulo). Empresa encerrada ou inexistente = nenhuma conta; empresa suspensa =
 * `suspensa: true` (a API confere a senha antes de dizer, §3).
 */
export type ContaPorEmail = { tipo: 'usuario'; tenant_id: string; suspensa: boolean } | { tipo: 'superadmin'; tenant_id: null; suspensa: false };

export interface FilialAuth {
  id: string;
  tenant_id: string;
  /** Nome fantasia ou, sem ele, a razão social da filial. */
  nome: string;
  cnpj: string;
}

export interface SessaoRefresh {
  id: string;
  tenant_id: string;
  usuario_id: string;
  /** Família de rotação: o refresh reutilizado revoga a família inteira. */
  familia: string;
  /** SHA-256 (hex) do refresh; o valor em claro só existe no cookie. */
  refresh_hash: string;
  expira_em: Date;
  revogada_em: Date | null;
  /** O login que abriu a família (0094, RN-CORE-41): o giro copia. */
  iniciada_em: Date;
  /** O último uso real da família (0094): o giro copia; só a `tocarSessao` com uso renova. */
  ultimo_uso_em: Date;
}

/**
 * Linha da `plataforma.sessao_tocar` (0094, RN-CORE-41): `limite` e `inatividade` já revogaram a família na transação
 * (quem chama faz o commit antes do 401); `revogada` = sem linha viva (datas nulas).
 */
export interface ToqueSessao {
  estado: 'ativa' | 'inatividade' | 'limite' | 'revogada';
  iniciada_em: Date | null;
  ultimo_uso_em: Date | null;
  /** O `now()` do banco: a web corrige o relógio do navegador com ele. */
  agora: Date;
}

export interface RepositorioAuth {
  /** A conta do e-mail (normalizado) no sistema todo; `null` = nenhuma (ou empresa encerrada). Roda em `semTenant`. */
  contaPorEmail(tx: Transacao, email: string): Promise<ContaPorEmail | null>;
  tenantPorId(tx: Transacao, id: string): Promise<TenantAuth | null>;
  usuarioPorEmail(tx: Transacao, email: string): Promise<UsuarioAuth | null>;
  usuarioPorId(tx: Transacao, id: string): Promise<UsuarioAuth | null>;
  /** Filiais do tenant com esses ids (as do usuário), na ordem dos ids; id sem filial fica de fora. */
  filiaisPorIds(tx: Transacao, ids: readonly string[]): Promise<FilialAuth[]>;
  /** Todas as filiais ativas (não excluídas) do tenant atual sob RLS (`cadastros.filial_resumo`), ordenadas por nome e id. */
  filiaisDoTenant(tx: Transacao): Promise<FilialAuth[]>;
  registrarFalha(tx: Transacao, usuarioId: string, falhas: number, bloqueadoAte: Date | null): Promise<void>;
  /** Zera as falhas, solta a trava e grava `ultimo_acesso_em`. */
  registrarAcesso(tx: Transacao, usuarioId: string, agora: Date): Promise<void>;
  criarSessao(tx: Transacao, sessao: SessaoRefresh): Promise<void>;
  sessaoPorHash(tx: Transacao, refreshHash: string): Promise<SessaoRefresh | null>;
  revogarSessao(tx: Transacao, id: string, agora: Date): Promise<void>;
  revogarFamilia(tx: Transacao, familia: string, agora: Date): Promise<void>;
  /**
   * Consome a senha temporária de forma atômica e de uso único (T-0076): zera as duas colunas e liga `deve_trocar_senha`
   * só se ainda há temporária vigente. `false` = perdeu a corrida, venceu ou já foi usada. A senha atual não muda.
   */
  consumirTemporaria(tx: Transacao, usuarioId: string): Promise<boolean>;
  /** Grava o hash novo e zera `deve_trocar_senha` e a senha temporária (troca pelo próprio usuário, T-0052, T-0076). */
  trocarSenha(tx: Transacao, usuarioId: string, senhaHash: string): Promise<void>;
  /**
   * Confere e toca a família da sessão (`plataforma.sessao_tocar`, 0094): sem linha viva = `revogada`; no máximo ou na
   * ociosidade revoga a família; ativa com `contarUso` grava o último uso (no máximo a cada 30 s). `agora` só vale no
   * dublê: no banco, o relógio é o `now()`.
   */
  tocarSessao(tx: Transacao, familia: string, contarUso: boolean, limites: { ociosidadeMs: number; maximoMs: number }, agora: Date): Promise<ToqueSessao>;
  /** Revoga as sessões abertas do usuário, menos as da família `exceto` (`null` = todas); devolve quantas caíram. */
  revogarOutrasSessoes(tx: Transacao, usuarioId: string, exceto: string | null, agora: Date): Promise<number>;
  /**
   * 2A-07 (FIFO): mantém no máximo `manterMaximo` famílias vivas mais recentes (excluindo `excetoFamilia`) e revoga o
   * excesso mais antigo, devolvendo os UUIDs de família revogados para invalidação do cache de 30s.
   */
  revogarExcessoSessoes?(tx: Transacao, usuarioId: string, manterMaximo: number, excetoFamilia: string, agora: Date): Promise<string[]>;
  /** Grava ou remove (null) a foto de perfil do próprio usuário (migração 0127, T-0171). */
  atualizarFotoPerfil?(tx: Transacao, usuarioId: string, fotoDataUrl: string | null): Promise<void>;
  /** Migração 0158: controle de tentativas e e-mail pessoal na recuperação inteligente (3 passos). */
  registrarFalhaRecuperacao?(
    tx: Transacao,
    usuarioId: string,
    agora?: Date,
  ): Promise<{ recuperacao_falhas: number; recuperacao_bloqueado_ate: Date | null }>;
  limparFalhasRecuperacao?(tx: Transacao, usuarioId: string): Promise<void>;
  salvarEmailRecuperacao?(tx: Transacao, usuarioId: string, emailRecuperacao: string): Promise<void>;
}
