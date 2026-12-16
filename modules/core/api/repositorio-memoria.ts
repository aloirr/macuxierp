/** Repositório em memória para os testes de rota (o `BancoMemoria` do SDK não executa SQL). Não entra em produção. */
import { erros, type Transacao } from '@macuxierp/platform-sdk';
import { MENSAGEM_FUSO_INVALIDO } from '../domain/parametros-geral';
import { MENSAGEM_EXTERNAL_ID_EM_USO } from './repositorio-sql';
import { ORIGEM_CERTIFICADO_PADRAO } from '@macuxierp/platform-sdk/certificado-origem';
import { gerenteHerdado, supervisorDoMomento } from '../domain';
import {
  BASES_PERFIL_ACESSO,
  ROTULO_BASE_PERFIL,
  type HierarquiaDoUsuario,
  type ResumoUsuario,
} from '../contracts';
import { ESCOPO_PADRAO_POR_BASE, MATRIZ_PADRAO_POR_BASE } from '../domain/perfis-acesso';
import type {
  CandidatoSuperiorLinha,
  EditarPerfilAcessoBanco,
  FiltroUsuarios,
  LinhaHistoricoSuperior,
  LinhaAmbiente,
  LinhaAuditoria,
  LinhaCertificado,
  LinhaEmpresa,
  LinhaExportacao,
  LinhaLicenca,
  LinhaPerfilAcesso,
  LinhaUsuario,
  NovoPerfilAcesso,
  PatchUsuario,
  NovoCertificado,
  NovoUsuario,
  LinhaNotificacao,
  RepositorioCore,
} from './portas';
import { decodificarCursorNotificacao, paginarNotificacoes } from '../domain/notificacoes';

export class RepositorioCoreMemoria implements RepositorioCore {
  empresaLinha: LinhaEmpresa | null = null;
  usuarios: (LinhaUsuario & { senha_hash: string; senha_temporaria_hash?: string | null; senha_temporaria_expira_em?: Date | null; perfil_acesso_id?: string | null; deleted_at?: Date | null })[] = [];
  /** 2A-02: sessões em memória para conferir a revogação em testes de rota sem banco. */
  sessoes: { id: string; usuario_id: string; revogada_em: Date | null }[] = [];
  sessoesRevogadas: string[] = [];
  licencasLinhas: LinhaLicenca[] = [];
  certificadosLinhas: (LinhaCertificado & Partial<NovoCertificado>)[] = [];
  ambientesLinhas: (LinhaAmbiente & { alterado_por?: string })[] = [];
  auditoriaLinhas: LinhaAuditoria[] = [];
  exportacoes: LinhaExportacao[] = [];
  /** RN-CORE-18: e-mails vivos de usuários de outras empresas (simula a visão global do banco). */
  emailsEmOutrasContas = new Set<string>();
  arquivos = new Map<string, string>();
  /** T-0153: `leituras` = `${usuario_id}:${notificacao_id}`. */
  notificacoesLinhas: (Omit<LinhaNotificacao, 'lida' | 'cursor'> & { micros?: bigint })[] = [];
  notificacoesRetiradas = new Set<string>();
  leituras = new Set<string>();
  /** `plataforma.tenant.fuso` do tenant do teste (RN-CORE-52). */
  fusoTenant = 'America/Manaus';
  /** Quantas vezes a `plataforma.gravar_fuso` gravou (o PUT idêntico não chega aqui). */
  gravacoesDeFuso = 0;
  /** Simula o banco recusando o fuso (22023, fora do catálogo do servidor). */
  fusoRecusadoPeloBanco = false;

  async empresa(): Promise<LinhaEmpresa | null> {
    return this.empresaLinha;
  }
  async atualizarEmpresa(_tx: Transacao, dados: Pick<LinhaEmpresa, 'razao_social' | 'nome_fantasia' | 'ie'>, agora: Date, token?: Date): Promise<LinhaEmpresa | null> {
    if (!this.empresaLinha) throw new Error('sem empresa');
    if (token && token.getTime() !== this.empresaLinha.updated_at.getTime()) return null;
    this.empresaLinha = { ...this.empresaLinha, ...dados, updated_at: agora };
    return this.empresaLinha;
  }

  async listarUsuarios(_tx: Transacao, f: FiltroUsuarios): Promise<LinhaUsuario[]> {
    const busca = f.busca?.toLowerCase();
    return this.vivos()
      .filter((u) => (f.inativos ? true : u.ativo))
      .filter((u) => !busca || u.nome.toLowerCase().includes(busca) || (u.email ?? '').includes(busca))
      .filter((u) => !f.perfil || u.perfil === f.perfil)
      .filter((u) => !f.superior_id || u.superior_id === f.superior_id)
      .filter((u) => f.acessa_sistema === undefined || (u.acessa_sistema ?? true) === f.acessa_sistema)
      .filter((u) => !f.restrito_a || f.restrito_a.includes(u.id))
      .filter((u) => !f.cursor || u.id > f.cursor)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .slice(0, f.limite);
  }

  /** Histórico de superior (o gatilho do banco, simulado em `registrarSuperior`). */
  historico: (LinhaHistoricoSuperior & { usuario_id: string })[] = [];
  autorAtual: string | null = null;
  /** Ordem das chamadas de `definirAutor` (o teste confere que veio antes da gravação). */
  autores: string[] = [];
  private registrarSuperior(u: LinhaUsuario, de: string | null, agora: Date): void {
    const resumo = (id: string | null | undefined): ResumoUsuario | null => {
      const x = id ? this.usuarios.find((y) => y.id === id) : undefined;
      return x ? { id: x.id, nome: x.nome, external_id: x.external_id } : null;
    };
    const autor = this.autorAtual ? this.usuarios.find((y) => y.id === this.autorAtual) : undefined;
    this.historico.push({ id: `00000000-0000-4000-8000-${String(this.historico.length + 1).padStart(12, '0')}`, usuario_id: u.id, superior_de: resumo(de), superior_para: resumo(u.superior_id), perfil: u.perfil as LinhaHistoricoSuperior['perfil'], alterado_em: agora, alterado_por_nome: autor?.nome ?? null });
  }
  async definirAutor(_tx: Transacao, usuarioId: string): Promise<void> {
    this.autorAtual = usuarioId;
    this.autores.push(usuarioId);
  }
  async hierarquias(_tx: Transacao, ids: readonly string[]): Promise<HierarquiaDoUsuario[]> {
    return ids.flatMap((id) => {
      const u = this.vivos().find((x) => x.id === id);
      if (!u) return [];
      const s = this.vivos().find((x) => x.id === u.superior_id);
      const ss = s ? this.vivos().find((x) => x.id === s.superior_id) : undefined;
      const cadeia = [s, ss].filter((x): x is NonNullable<typeof x> => !!x).map((x) => ({ id: x.id, perfil: x.perfil as never }));
      return [{ usuario_id: u.id, perfil: u.perfil as never, superior_id: u.superior_id ?? null, supervisor_id: supervisorDoMomento(cadeia), gerente_id: gerenteHerdado(cadeia) }];
    });
  }
  async subordinados(_tx: Transacao, usuarioId: string, perfil?: string): Promise<string[]> {
    const achados = new Set<string>();
    let nivel = [usuarioId];
    for (let i = 0; i < 10 && nivel.length > 0; i++) {
      nivel = this.vivos().filter((u) => u.superior_id && nivel.includes(u.superior_id) && !achados.has(u.id)).map((u) => u.id);
      nivel.forEach((id) => achados.add(id));
    }
    achados.delete(usuarioId);
    return [...achados].filter((id) => !perfil || this.vivos().find((u) => u.id === id)?.perfil === perfil);
  }
  async contarSubordinadosDiretos(_tx: Transacao, usuarioId: string): Promise<number> {
    return this.vivos().filter((u) => u.superior_id === usuarioId).length;
  }
  async resumos(_tx: Transacao, ids: readonly string[]): Promise<ResumoUsuario[]> {
    return this.usuarios.filter((u) => ids.includes(u.id)).map((u) => ({ id: u.id, nome: u.nome, external_id: u.external_id }));
  }
  async candidatosSuperior(_tx: Transacao, perfis: readonly string[]): Promise<CandidatoSuperiorLinha[]> {
    return this.vivos()
      .filter((u) => u.ativo && perfis.includes(u.perfil))
      .sort((a, b) => a.nome.localeCompare(b.nome))
      .map((u) => ({ id: u.id, nome: u.nome, external_id: u.external_id, perfil: u.perfil as never }));
  }
  async historicoSuperior(_tx: Transacao, usuarioId: string, f: { limite: number; cursor?: string }): Promise<LinhaHistoricoSuperior[]> {
    const todos = this.historico.filter((h) => h.usuario_id === usuarioId).reverse();
    const inicio = f.cursor ? todos.findIndex((h) => h.id === f.cursor) + 1 : 0;
    return todos.slice(inicio, inicio + f.limite).map(({ usuario_id: _u, ...h }) => h);
  }
  async garantirVendedorSemAcesso(_tx: Transacao, d: { id: string; nome: string; filial_id: string; external_id: string | null; ativo?: boolean }): Promise<void> {
    if (this.usuarios.some((u) => u.id === d.id)) return;
    this.usuarios.push({ id: d.id, nome: d.nome, email: null, perfil: 'vendedor', filial_ids: [d.filial_id], ativo: d.ativo ?? true, external_id: d.external_id, acessa_sistema: false, telefone: null, superior_id: null, ultimo_acesso_em: null, updated_at: new Date(0), senha_hash: '' });
  }
  async usuarioPorId(_tx: Transacao, id: string): Promise<LinhaUsuario | null> {
    return this.vivos().find((u) => u.id === id) ?? null;
  }
  async usuarioPorEmail(_tx: Transacao, email: string): Promise<LinhaUsuario | null> {
    return this.vivos().find((u) => u.email !== null && u.email === email) ?? null;
  }
  async usuarioPorExternalId(_tx: Transacao, externalId: string): Promise<LinhaUsuario | null> {
    return this.vivos().find((u) => u.external_id === externalId) ?? null;
  }
  /** Filiais vivas do tenant (0090); `null` = qualquer id conta como filial do tenant. */
  filiaisVivas: Set<string> | null = null;
  async filiaisDoTenant(_tx: Transacao, ids: readonly string[]): Promise<string[]> {
    return ids.filter((id) => this.filiaisVivas === null || this.filiaisVivas.has(id));
  }
  async criarUsuario(_tx: Transacao, u: NovoUsuario, agora: Date): Promise<LinhaUsuario> {
    // Simula o índice global da 0079: o e-mail vivo de outra empresa recusa o INSERT.
    if (u.email && this.emailsEmOutrasContas.has(u.email)) throw erros.emailEmUso();
    // Simula o índice do external_id (0001), que vale também para o usuário excluído.
    if (u.external_id && this.usuarios.some((x) => x.external_id === u.external_id)) throw erros.conflito(MENSAGEM_EXTERNAL_ID_EM_USO);
    const linha = {
      ...u,
      senha_hash: u.senha_hash ?? '',
      acessa_sistema: u.acessa_sistema ?? true,
      telefone: u.telefone ?? null,
      data_nascimento: u.data_nascimento ?? null,
      email_recuperacao: u.email_recuperacao ?? null,
      superior_id: u.superior_id ?? null,
      ultimo_acesso_em: null,
      updated_at: agora,
      deve_trocar_senha: true,
    };
    this.usuarios.push(linha);
    this.registrarSuperior(linha, null, agora);
    return linha;
  }
  async revogarSessoesUsuario(_tx: Transacao, usuarioId: string, agora = new Date()): Promise<number> {
    this.sessoesRevogadas.push(usuarioId);
    let revogadas = 0;
    for (const s of this.sessoes) {
      if (s.usuario_id === usuarioId && s.revogada_em === null) {
        s.revogada_em = agora;
        revogadas++;
      }
    }
    return revogadas;
  }
  async atualizarUsuario(tx: Transacao, id: string, patch: PatchUsuario, agora: Date, token?: Date): Promise<LinhaUsuario | null> {
    const u = this.usuarios.find((x) => x.id === id);
    if (!u) throw new Error('sem usuário');
    if (token && token.getTime() !== u.updated_at.getTime()) return null;
    const antes = u.superior_id ?? null;
    const { senha_hash, ...resto } = patch;
    Object.assign(u, resto, { updated_at: agora });
    if (senha_hash) Object.assign(u, { senha_hash, deve_trocar_senha: true });
    if (patch.acessa_sistema === false) Object.assign(u, { senha_hash: '' });
    if ((u.superior_id ?? null) !== antes) this.registrarSuperior(u, antes, agora);
    if (patch.ativo === false || patch.acessa_sistema === false || patch.senha_hash !== undefined) {
      await this.revogarSessoesUsuario(tx, id, agora);
    }
    return u;
  }
  async excluirUsuario(tx: Transacao, id: string, agora: Date): Promise<LinhaUsuario | null> {
    const u = this.vivos().find((x) => x.id === id);
    if (!u) return null;
    Object.assign(u, { ativo: false, deleted_at: agora, updated_at: agora });
    await this.revogarSessoesUsuario(tx, id, agora);
    return u;
  }
  /** Os não excluídos (RN-CORE-17), como o `deleted_at IS NULL` do adaptador SQL. */
  private vivos() {
    return this.usuarios.filter((u) => !u.deleted_at);
  }
  async definirSenha(tx: Transacao, id: string, senhaHash: string, agora: Date): Promise<void> {
    const u = this.vivos().find((x) => x.id === id);
    if (u) {
      Object.assign(u, { senha_hash: senhaHash, deve_trocar_senha: true, senha_temporaria_hash: null, senha_temporaria_expira_em: null, updated_at: agora });
      await this.revogarSessoesUsuario(tx, id, agora);
    }
  }
  async hashDaSenha(_tx: Transacao, usuarioId: string): Promise<string | null> {
    return (this.usuarios.find((x) => x.id === usuarioId) as { senha_hash?: string | null } | undefined)?.senha_hash ?? null;
  }
  async emitirSenhaTemporaria(_tx: Transacao, usuarioId: string, hash: string, expiraEm: Date): Promise<void> {
    const u = this.usuarios.find((x) => x.id === usuarioId);
    if (!u) throw new Error('sem usuário');
    Object.assign(u, { senha_temporaria_hash: hash, senha_temporaria_expira_em: expiraEm });
  }
  async cancelarSenhaTemporaria(_tx: Transacao, usuarioId: string): Promise<boolean> {
    const u = this.usuarios.find((x) => x.id === usuarioId);
    if (!u || u.senha_temporaria_hash == null) return false;
    Object.assign(u, { senha_temporaria_hash: null, senha_temporaria_expira_em: null });
    return true;
  }
  /** Registra a ordem das chamadas para o teste de RN-CORE-01 (trava antes da contagem). */
  chamadasAdministradores: string[] = [];
  async travarAdministradoresAtivos(): Promise<void> {
    this.chamadasAdministradores.push('travar');
  }
  async contarAdministradoresAtivos(_tx: Transacao, exceto: string): Promise<number> {
    this.chamadasAdministradores.push('contar');
    return this.vivos().filter((u) => u.id !== exceto && u.perfil === 'administrador' && u.ativo).length;
  }

  async licencas(): Promise<LinhaLicenca[]> {
    return this.licencasLinhas;
  }

  async certificados(_tx: Transacao, filialId?: string): Promise<LinhaCertificado[]> {
    return this.certificadosLinhas.filter((c) => !filialId || c.filial_id === filialId);
  }
  async substituirCertificado(_tx: Transacao, novo: NovoCertificado): Promise<void> {
    for (const c of this.certificadosLinhas) if (c.filial_id === novo.filial_id) c.ativo = false;
    this.certificadosLinhas.push({ ...novo, ativo: true, origem: novo.origem ?? ORIGEM_CERTIFICADO_PADRAO });
  }

  async ambientes(_tx: Transacao, filialId?: string): Promise<LinhaAmbiente[]> {
    return this.ambientesLinhas.filter((a) => !filialId || a.filial_id === filialId);
  }
  async gravarAmbiente(_tx: Transacao, a: LinhaAmbiente & { ambiente: 'homologacao'; alterado_por: string }): Promise<void> {
    // Imita a RLS do banco (0008): o app só grava homologação (RN-CORE-08, ADR 0006).
    if ((a.ambiente as string) !== 'homologacao') throw new Error('RLS: o app só grava ambiente fiscal em homologação');
    this.ambientesLinhas = this.ambientesLinhas.filter((x) => x.filial_id !== a.filial_id);
    this.ambientesLinhas.push(a);
  }

  async auditoria(_tx: Transacao, f: { entidade?: string; usuario_id?: string; usuario?: string; de?: Date; ate?: Date; limite: number; cursor?: string }): Promise<LinhaAuditoria[]> {
    return this.auditoriaLinhas
      .filter((a) => !f.entidade || a.entidade === f.entidade)
      .filter((a) => !f.usuario_id || a.usuario_id === f.usuario_id)
      .filter((a) => !f.usuario || (a.usuario_nome ?? '').toLowerCase().includes(f.usuario.toLowerCase()))
      .filter((a) => !f.de || a.ocorrido_em >= f.de)
      .filter((a) => !f.ate || a.ocorrido_em <= f.ate)
      .filter((a) => !f.cursor || a.id > f.cursor)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .slice(0, f.limite);
  }

  async criarExportacao(_tx: Transacao, id: string): Promise<LinhaExportacao> {
    const e: LinhaExportacao = { id, estado: 'pendente', arquivo_id: null, concluida_em: null, expira_em: null };
    this.exportacoes.push(e);
    return e;
  }
  async exportacao(_tx: Transacao, id: string): Promise<LinhaExportacao | null> {
    return this.exportacoes.find((e) => e.id === id) ?? null;
  }
  async chaveDoArquivo(_tx: Transacao, arquivoId: string): Promise<string | null> {
    return this.arquivos.get(arquivoId) ?? null;
  }

  async fusoDoTenant(): Promise<string> {
    return this.fusoTenant;
  }
  async gravarFusoDoTenant(_tx: Transacao, fuso: string): Promise<string> {
    // Imita a `plataforma.gravar_fuso` (0100): fora do catálogo = 22023, que o adaptador SQL traduz para 400.
    if (this.fusoRecusadoPeloBanco) throw erros.validacao({ fuso: MENSAGEM_FUSO_INVALIDO });
    this.gravacoesDeFuso += 1;
    const antes = this.fusoTenant;
    this.fusoTenant = fuso;
    return antes;
  }

  private notificacoesVivas() {
    return this.notificacoesLinhas.filter((n) => !this.notificacoesRetiradas.has(n.id));
  }
  async notificacoes(_tx: Transacao, f: { usuario_id: string; cursor: string | null; limite: number }): Promise<LinhaNotificacao[]> {
    const linhas = this.notificacoesVivas().map((n) => ({ ...n, lida: this.leituras.has(`${f.usuario_id}:${n.id}`) }));
    return paginarNotificacoes(linhas, f.cursor ? decodificarCursorNotificacao(f.cursor) : null, f.limite).itens;
  }
  async contarNotificacoesNaoLidas(_tx: Transacao, usuarioId: string): Promise<number> {
    return this.notificacoesVivas().filter((n) => !this.leituras.has(`${usuarioId}:${n.id}`)).length;
  }
  async marcarNotificacaoLida(_tx: Transacao, p: { id: string; usuario_id: string }): Promise<boolean> {
    if (!this.notificacoesVivas().some((n) => n.id === p.id)) return false;
    this.leituras.add(`${p.usuario_id}:${p.id}`);
    return true;
  }
  async marcarNotificacoesLidas(_tx: Transacao, p: { usuario_id: string }): Promise<number> {
    const novas = this.notificacoesVivas().filter((n) => !this.leituras.has(`${p.usuario_id}:${n.id}`));
    for (const n of novas) this.leituras.add(`${p.usuario_id}:${n.id}`);
    return novas.length;
  }

  perfisAcessoLinhas: (Omit<LinhaPerfilAcesso, 'usuarios'> & { deleted_at?: Date | null })[] =
    BASES_PERFIL_ACESSO.map((codigo, i) => ({
      id: `00000000-0000-4000-8000-00000000010${i}`,
      codigo,
      nome: ROTULO_BASE_PERFIL[codigo],
      origem: 'padrao' as const,
      base_perfil: codigo,
      escopo: ESCOPO_PADRAO_POR_BASE[codigo],
      permissoes: structuredClone(MATRIZ_PADRAO_POR_BASE[codigo]),
      ativo: true,
      updated_at: new Date('2026-12-01T00:00:00.000Z'),
      deleted_at: null,
    }));

  private contarUsuariosPerfil(p: { id: string; codigo: string }): number {
    return this.usuarios.filter(
      (u) => !u.deleted_at && (u.perfil_acesso_id === p.id || (!u.perfil_acesso_id && u.perfil === p.codigo)),
    ).length;
  }

  async listarPerfisAcesso(
    _tx: Transacao,
    f: { busca?: string; situacao: 'ativos' | 'inativos' | 'todos' },
  ): Promise<LinhaPerfilAcesso[]> {
    const termo = f.busca?.trim().toLowerCase() ?? '';
    return this.perfisAcessoLinhas
      .filter((p) => !p.deleted_at)
      .filter((p) => (f.situacao === 'ativos' ? p.ativo : f.situacao === 'inativos' ? !p.ativo : true))
      .filter((p) => !termo || p.nome.toLowerCase().includes(termo) || p.escopo.toLowerCase().includes(termo))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      .map((p) => ({
        id: p.id,
        codigo: p.codigo,
        nome: p.nome,
        origem: p.origem,
        base_perfil: p.base_perfil,
        escopo: p.escopo,
        permissoes: structuredClone(p.permissoes),
        ativo: p.ativo,
        usuarios: this.contarUsuariosPerfil(p),
        updated_at: p.updated_at,
      }));
  }

  async perfilAcessoPorId(_tx: Transacao, id: string): Promise<LinhaPerfilAcesso | null> {
    const p = this.perfisAcessoLinhas.find((x) => x.id === id && !x.deleted_at);
    if (!p) return null;
    return {
      id: p.id,
      codigo: p.codigo,
      nome: p.nome,
      origem: p.origem,
      base_perfil: p.base_perfil,
      escopo: p.escopo,
      permissoes: structuredClone(p.permissoes),
      ativo: p.ativo,
      usuarios: this.contarUsuariosPerfil(p),
      updated_at: p.updated_at,
    };
  }

  async criarPerfilAcesso(_tx: Transacao, novo: NovoPerfilAcesso, agora: Date): Promise<LinhaPerfilAcesso> {
    const nomeNorm = novo.nome.trim().toLowerCase();
    if (this.perfisAcessoLinhas.some((p) => !p.deleted_at && p.nome.trim().toLowerCase() === nomeNorm)) {
      throw erros.conflito('Já existe um perfil com este nome.');
    }
    const linha = {
      id: novo.id,
      codigo: novo.codigo,
      nome: novo.nome,
      origem: 'personalizado' as const,
      base_perfil: novo.base_perfil,
      escopo: novo.escopo,
      permissoes: structuredClone(novo.permissoes),
      ativo: true,
      updated_at: agora,
      deleted_at: null,
    };
    this.perfisAcessoLinhas.push(linha);
    return { ...linha, usuarios: 0 };
  }

  async editarPerfilAcesso(
    _tx: Transacao,
    id: string,
    dados: EditarPerfilAcessoBanco,
    agora: Date,
  ): Promise<LinhaPerfilAcesso | null> {
    const p = this.perfisAcessoLinhas.find((x) => x.id === id && !x.deleted_at);
    if (!p) return null;
    const nomeNorm = dados.nome.trim().toLowerCase();
    if (this.perfisAcessoLinhas.some((x) => x.id !== id && !x.deleted_at && x.nome.trim().toLowerCase() === nomeNorm)) {
      throw erros.conflito('Já existe um perfil com este nome.');
    }
    p.nome = dados.nome;
    p.origem = dados.origem;
    p.base_perfil = dados.base_perfil;
    p.escopo = dados.escopo;
    p.permissoes = structuredClone(dados.permissoes);
    p.updated_at = agora;
    return this.perfilAcessoPorId(_tx, id);
  }

  async definirSituacaoPerfilAcesso(_tx: Transacao, id: string, ativo: boolean, agora: Date): Promise<LinhaPerfilAcesso | null> {
    const p = this.perfisAcessoLinhas.find((x) => x.id === id && !x.deleted_at);
    if (!p) return null;
    p.ativo = ativo;
    p.updated_at = agora;
    return this.perfilAcessoPorId(_tx, id);
  }

  async excluirPerfilAcesso(_tx: Transacao, id: string, agora: Date): Promise<boolean> {
    const p = this.perfisAcessoLinhas.find((x) => x.id === id && !x.deleted_at);
    if (!p || this.contarUsuariosPerfil(p) > 0) return false;
    p.ativo = false;
    p.deleted_at = agora;
    p.updated_at = agora;
    return true;
  }

  /** T-0238: subdomínio único do tenant em memória para testes de identidade única. */
  slugSubdominioTenant: string | null = null;

  async subdominioDoTenant(): Promise<string | null> {
    return this.slugSubdominioTenant;
  }

  async liberarAcessoIdentidade(
    _tx: Transacao,
    entrada: {
      tenantId: string;
      email: string;
      nome: string;
      perfil: import('../contracts').Perfil;
      senhaHash: string;
      filialIds: string[];
      requestId: string;
    },
    agora: Date,
  ): Promise<LinhaUsuario> {
    const emailNorm = entrada.email.trim().toLowerCase();
    if (this.emailsEmOutrasContas.has(emailNorm)) {
      throw erros.conflito('Este e-mail já está em uso em outra empresa.');
    }
    const existente = this.vivos().find((u) => (u.email ?? '').toLowerCase() === emailNorm);
    if (existente) {
      existente.nome = entrada.nome;
      existente.perfil = entrada.perfil;
      existente.senha_hash = entrada.senhaHash;
      existente.filial_ids = [...entrada.filialIds];
      existente.acessa_sistema = true;
      existente.ativo = true;
      existente.updated_at = agora;
      return { ...existente };
    }
    const novoId = `11111111-1111-4111-8111-${String(this.usuarios.length + 1).padStart(12, '0')}`;
    const criado = {
      id: novoId,
      nome: entrada.nome,
      email: emailNorm,
      perfil: entrada.perfil,
      filial_ids: [...entrada.filialIds],
      ativo: true,
      external_id: null,
      acessa_sistema: true,
      telefone: null,
      superior_id: null,
      ultimo_acesso_em: null,
      updated_at: agora,
      senha_hash: entrada.senhaHash,
    };
    this.usuarios.push(criado);
    return { ...criado };
  }
}
