/** `RepositorioAuth` em memória, para os testes de unidade (no banco: `RepositorioAuthPg`). */
import { tenantDaTx } from '@macuxierp/platform-sdk/testes';
import type { Transacao } from '@macuxierp/platform-sdk';
import { SESSAO_TOQUE_MS } from '@macuxierp/platform-sdk';
import type { ContaPorEmail, FilialAuth, RepositorioAuth, SessaoRefresh, TenantAuth, ToqueSessao, UsuarioAuth } from './portas';

export class RepositorioAuthMemoria implements RepositorioAuth {
  readonly tenants: TenantAuth[] = [];
  readonly usuarios: UsuarioAuth[] = [];
  readonly filiais: FilialAuth[] = [];
  readonly sessoes: SessaoRefresh[] = [];
  /** E-mails dos superadmins (a `conta_por_email` só os devolve sem usuário de empresa com o mesmo e-mail, ADR 0021 §7). */
  readonly superadmins: string[] = [];

  /** O `now()` do banco no consumo da temporária; os testes ligam ao `RelogioFixo`. */
  constructor(readonly agora: () => Date = () => new Date()) {}

  /** Simula a RLS: com tenant na transação, só enxerga as linhas dele. */
  private visivel<T extends { tenant_id: string }>(tx: Transacao, linhas: T[]): T[] {
    const t = tenantDaTx(tx);
    if (t === null) throw new Error('consulta de tabela com RLS fora de comTenant');
    return linhas.filter((l) => l.tenant_id === t);
  }

  private usuario(tx: Transacao, id: string): UsuarioAuth {
    const u = this.visivel(tx, this.usuarios).find((x) => x.id === id);
    if (!u) throw new Error('usuário fora do tenant');
    return u;
  }

  /** Como a `conta_por_email` da 0079: usuário primeiro (empresa encerrada = nada), senão o superadmin. */
  async contaPorEmail(tx: Transacao, email: string): Promise<ContaPorEmail | null> {
    if (tenantDaTx(tx) !== null) throw new Error('conta_por_email fora de semTenant');
    const u = this.usuarios.find((x) => x.email.trim().toLowerCase() === email);
    if (u) {
      const t = this.tenants.find((x) => x.id === u.tenant_id);
      if (!t || t.situacao === 'encerrado') return null;
      return { tipo: 'usuario', tenant_id: u.tenant_id, suspensa: t.situacao === 'suspenso' };
    }
    return this.superadmins.some((e) => e.trim().toLowerCase() === email) ? { tipo: 'superadmin', tenant_id: null, suspensa: false } : null;
  }
  async tenantPorId(tx: Transacao, id: string) {
    return tenantDaTx(tx) === id ? (this.tenants.find((t) => t.id === id) ?? null) : null;
  }
  async usuarioPorEmail(tx: Transacao, email: string) {
    return this.visivel(tx, this.usuarios).find((u) => u.email.toLowerCase() === email) ?? null;
  }
  async usuarioPorId(tx: Transacao, id: string) {
    return this.visivel(tx, this.usuarios).find((u) => u.id === id) ?? null;
  }
  async filiaisPorIds(tx: Transacao, ids: readonly string[]) {
    const visiveis = this.visivel(tx, this.filiais);
    return ids.flatMap((id) => visiveis.filter((f) => f.id === id));
  }
  async filiaisDoTenant(tx: Transacao) {
    return [...this.visivel(tx, this.filiais)].sort((a, b) => a.nome.localeCompare(b.nome) || a.id.localeCompare(b.id));
  }
  async registrarFalha(tx: Transacao, usuarioId: string, falhas: number, bloqueadoAte: Date | null) {
    Object.assign(this.usuario(tx, usuarioId), { falhas_login: falhas, bloqueado_ate: bloqueadoAte });
  }
  async registrarAcesso(tx: Transacao, usuarioId: string) {
    Object.assign(this.usuario(tx, usuarioId), { falhas_login: 0, bloqueado_ate: null });
  }
  async criarSessao(tx: Transacao, sessao: SessaoRefresh) {
    if (tenantDaTx(tx) !== sessao.tenant_id) throw new Error('sessão fora do tenant');
    this.sessoes.push({ ...sessao });
  }
  async sessaoPorHash(tx: Transacao, refreshHash: string) {
    return this.visivel(tx, this.sessoes).find((s) => s.refresh_hash === refreshHash) ?? null;
  }
  async revogarSessao(tx: Transacao, id: string, agora: Date) {
    for (const s of this.visivel(tx, this.sessoes)) if (s.id === id && !s.revogada_em) s.revogada_em = agora;
  }
  async revogarFamilia(tx: Transacao, familia: string, agora: Date) {
    for (const s of this.visivel(tx, this.sessoes)) if (s.familia === familia && !s.revogada_em) s.revogada_em = agora;
  }
  /** Como o UPDATE do Pg (T-0076 e hotfix): zera as duas colunas e a trava e liga a troca obrigatória, só com a temporária vigente. */
  async consumirTemporaria(tx: Transacao, usuarioId: string) {
    const u = this.usuario(tx, usuarioId);
    if (!u.senha_temporaria_hash || !u.senha_temporaria_expira_em || u.senha_temporaria_expira_em.getTime() <= this.agora().getTime()) return false;
    Object.assign(u, { senha_temporaria_hash: null, senha_temporaria_expira_em: null, deve_trocar_senha: true, falhas_login: 0, bloqueado_ate: null });
    return true;
  }
  async trocarSenha(tx: Transacao, usuarioId: string, senhaHash: string) {
    Object.assign(this.usuario(tx, usuarioId), { senha_hash: senhaHash, deve_trocar_senha: false, senha_temporaria_hash: null, senha_temporaria_expira_em: null });
  }
  /** Como a `sessao_tocar` da 0094, com o `agora` da API no lugar do `now()` do banco. */
  async tocarSessao(tx: Transacao, familia: string, contarUso: boolean, limites: { ociosidadeMs: number; maximoMs: number }, agora: Date): Promise<ToqueSessao> {
    const t = agora.getTime();
    const familiaToda = this.visivel(tx, this.sessoes).filter((s) => s.familia === familia);
    const vivas = familiaToda.filter((s) => !s.revogada_em && s.expira_em.getTime() > t);
    if (vivas.length === 0) return { estado: 'revogada', iniciada_em: null, ultimo_uso_em: null, agora };
    const inicio = new Date(Math.min(...familiaToda.map((s) => s.iniciada_em.getTime())));
    let uso = new Date(Math.max(...familiaToda.map((s) => s.ultimo_uso_em.getTime())));
    const estado = inicio.getTime() <= t - limites.maximoMs ? 'limite' : uso.getTime() <= t - limites.ociosidadeMs ? 'inatividade' : 'ativa';
    if (estado !== 'ativa') {
      for (const s of vivas) s.revogada_em = agora;
      return { estado, iniciada_em: inicio, ultimo_uso_em: uso, agora };
    }
    if (contarUso && uso.getTime() < t - SESSAO_TOQUE_MS) {
      for (const s of vivas) s.ultimo_uso_em = agora;
      uso = agora;
    }
    return { estado, iniciada_em: inicio, ultimo_uso_em: uso, agora };
  }

  async revogarOutrasSessoes(tx: Transacao, usuarioId: string, exceto: string | null, agora: Date) {
    let n = 0;
    for (const s of this.visivel(tx, this.sessoes)) {
      if (s.usuario_id !== usuarioId || s.revogada_em || s.familia === exceto) continue;
      s.revogada_em = agora;
      n++;
    }
    return n;
  }

  async revogarExcessoSessoes(tx: Transacao, usuarioId: string, manterMaximo: number, excetoFamilia: string, agora: Date) {
    const porFamilia = new Map<string, number>();
    const linhas = this.visivel(tx, this.sessoes);
    for (const s of linhas) {
      if (s.usuario_id !== usuarioId || s.revogada_em || s.expira_em <= agora || s.familia === excetoFamilia) continue;
      const t = s.iniciada_em.getTime();
      const atual = porFamilia.get(s.familia);
      if (atual === undefined || t > atual) porFamilia.set(s.familia, t);
    }
    const ordenadas = [...porFamilia.entries()].sort((a, b) => b[1] - a[1] || (b[0] < a[0] ? -1 : b[0] > a[0] ? 1 : 0));
    const revogar = new Set(ordenadas.slice(Math.max(0, manterMaximo)).map(([f]) => f));
    if (revogar.size === 0) return [];
    for (const s of linhas) {
      if (s.usuario_id === usuarioId && !s.revogada_em && revogar.has(s.familia)) {
        s.revogada_em = agora;
      }
    }
    return [...revogar];
  }

  async atualizarFotoPerfil(tx: Transacao, usuarioId: string, fotoDataUrl: string | null) {
    Object.assign(this.usuario(tx, usuarioId), { foto_data_url: fotoDataUrl });
  }

  async registrarFalhaRecuperacao(tx: Transacao, usuarioId: string, agora?: Date) {
    const u = this.usuario(tx, usuarioId);
    const ref = agora ?? this.agora();
    const expirou = Boolean(u.recuperacao_bloqueado_ate && u.recuperacao_bloqueado_ate.getTime() <= ref.getTime());
    const falhas = expirou ? 1 : (u.recuperacao_falhas ?? 0) + 1;
    const bloqueadoAte = falhas >= 5 ? new Date(ref.getTime() + 15 * 60_000) : expirou ? null : (u.recuperacao_bloqueado_ate ?? null);
    Object.assign(u, { recuperacao_falhas: falhas, recuperacao_bloqueado_ate: bloqueadoAte });
    return { recuperacao_falhas: falhas, recuperacao_bloqueado_ate: bloqueadoAte };
  }

  async limparFalhasRecuperacao(tx: Transacao, usuarioId: string) {
    Object.assign(this.usuario(tx, usuarioId), { recuperacao_falhas: 0, recuperacao_bloqueado_ate: null });
  }

  async salvarEmailRecuperacao(tx: Transacao, usuarioId: string, emailRecuperacao: string) {
    Object.assign(this.usuario(tx, usuarioId), {
      email_recuperacao: emailRecuperacao,
      recuperacao_falhas: 0,
      recuperacao_bloqueado_ate: null,
    });
  }
}
