/** Dublê em memória do `RepositorioEntrada` para os testes (sem PostgreSQL). Não entra em produção. */
import { randomUUID } from 'node:crypto';
import { erros } from '@macuxierp/platform-sdk';
import type { CorpoLote, CursorHub, ModoLote } from '@macuxierp/platform-sdk/hub-v1';
import { maisNovoQue, type ErroGuardado, type LoteGuardado } from '../domain';
import { hashesIguais } from './entrada-apoio';
import type {
  AguardandoConfirmacaoGravado, EstatisticasCursorEntidade, FormaParaGravar, LoteCriado, LotePendente, RepositorioEntrada,
  ResultadoConfirmacaoApi, SinalGravado,
} from './entrada-sql';

export interface LoteMemoria {
  id: string;
  credencial_id: string;
  conector_id: string;
  entidade: string;
  modo: ModoLote;
  idempotency_key: string;
  hash_corpo: string;
  corpo: CorpoLote | null;
  recebidos: number;
  estado: LoteGuardado['estado'];
  com_erro: number;
  contagens: Record<string, number>;
  erros: ErroGuardado[];
  erro_codigo: string | null;
  cursor: CursorHub | null;
  criado_em: Date;
  concluido_em: Date | null;
  sessao_id: string | null;
  sessao_parte: number | null;
  sessao_ultimo: boolean | null;
  confirmacao_token_hash: string | null;
  confirmacao_expira_em: Date | null;
  confirmado_em: Date | null;
  inativacao_resumo: Record<string, unknown> | null;
  inativadas: number;
}

export class EntradaMemoria implements RepositorioEntrada {
  readonly lotes: LoteMemoria[] = [];
  readonly cursores = new Map<string, { cursor: CursorHub; atualizado_em: Date; ultimo_lote_id: string }>();
  readonly sinais = new Map<string, SinalGravado & { em: Date }>();
  readonly formas = new Map<string, FormaParaGravar>();
  /** Ativos simulados por entidade (para testar trava 30% em memória). */
  readonly ativos = new Map<string, { id: string; external_id: string | null }[]>();
  readonly inativados: { entidade: string; ids: string[] }[] = [];
  /** Ordem em que o worker processou (ids dos lotes), para o teste da fila. */
  readonly processados: string[] = [];
  private relogio = 0;

  constructor(private readonly agora: () => Date = () => new Date()) {}

  async criarLote(p: Parameters<RepositorioEntrada['criarLote']>[0]): Promise<{ lote: LoteCriado; criado: boolean }> {
    const antigo = this.lotes.find((l) => l.conector_id === p.conector_id && l.idempotency_key === p.idempotency_key);
    if (antigo) return { lote: this.resumo(antigo), criado: false };
    if (p.sessao) {
      const mesmaParte = this.lotes.find(
        (l) => l.conector_id === p.conector_id && l.entidade === p.entidade && l.sessao_id === p.sessao!.id && l.sessao_parte === p.sessao!.parte,
      );
      if (mesmaParte) throw erros.conflito('Sessão e parte do lote já foram enviadas com outra Idempotency-Key');
    }
    this.relogio += 1;
    const l: LoteMemoria = {
      id: randomUUID(), credencial_id: p.credencial_id, conector_id: p.conector_id, entidade: p.entidade, modo: p.modo, idempotency_key: p.idempotency_key,
      hash_corpo: p.hash_corpo, corpo: p.corpo, recebidos: p.recebidos, estado: 'recebido', com_erro: 0, contagens: {}, erros: [], erro_codigo: null, cursor: null,
      criado_em: new Date(Date.UTC(2026, 10, 26, 12, 0, this.relogio)), concluido_em: null,
      sessao_id: p.sessao?.id ?? null, sessao_parte: p.sessao?.parte ?? null, sessao_ultimo: p.sessao?.ultimo ?? null,
      confirmacao_token_hash: null, confirmacao_expira_em: null, confirmado_em: null, inativacao_resumo: null, inativadas: 0,
    };
    this.lotes.push(l);
    return { lote: this.resumo(l), criado: true };
  }

  private resumo(l: LoteMemoria): LoteCriado {
    return { id: l.id, entidade: l.entidade, modo: l.modo, recebidos: l.recebidos, hash_corpo: l.hash_corpo };
  }

  private paraGuardado(l: LoteMemoria): LoteGuardado {
    return {
      id: l.id, entidade: l.entidade, modo: l.modo, estado: l.estado, contagens: l.contagens, erros: l.erros,
      cursor_alterado_em: l.cursor?.alterado_em ?? null, cursor_external_id: l.cursor?.external_id ?? null,
      recebido_em: l.criado_em.toISOString(), concluido_em: l.concluido_em?.toISOString() ?? null, erro_codigo: l.erro_codigo,
      sessao_id: l.sessao_id, sessao_parte: l.sessao_parte, sessao_ultimo: l.sessao_ultimo,
      confirmacao_token_hash: l.confirmacao_token_hash, confirmacao_expira_em: l.confirmacao_expira_em?.toISOString() ?? null,
      confirmado_em: l.confirmado_em?.toISOString() ?? null, inativacao_resumo: l.inativacao_resumo, inativadas: l.inativadas,
    };
  }

  async lerLote(conectorId: string, id: string): Promise<LoteGuardado | null> {
    const l = this.lotes.find((x) => x.id === id && x.conector_id === conectorId);
    return l ? this.paraGuardado(l) : null;
  }

  async lerForma(externalId: string) {
    const f = this.formas.get(externalId);
    return f ? { codigo: f.codigo, nome: f.nome, tpag: f.tpag } : null;
  }

  async formaPorCodigo(codigo: string) {
    const f = [...this.formas.values()].find((x) => x.ativo && x.codigo.toUpperCase() === codigo.toUpperCase());
    return f ? { external_id: f.external_id } : null;
  }

  async formaAtivaPorCodigoOutroExternalId(codigo: string, externalId: string) {
    const cod = codigo.toUpperCase();
    const f = [...this.formas.values()].find((x) => x.ativo && x.codigo.toUpperCase() === cod && x.external_id !== externalId);
    return f ? { id: f.external_id, external_id: f.external_id, codigo: f.codigo } : null;
  }

  async gravarForma(f: FormaParaGravar) {
    const antes = this.formas.get(f.external_id);
    this.formas.set(f.external_id, { ...f });
    if (!antes) return 'nova' as const;
    return antes.codigo === f.codigo && antes.nome === f.nome && antes.tpag === f.tpag && antes.ativo === f.ativo ? ('igual' as const) : ('alterada' as const);
  }

  async lerCursor(conectorId: string, entidade: string) {
    const c = this.cursores.get(`${conectorId}|${entidade}`);
    return c ? { cursor: c.cursor, atualizado_em: c.atualizado_em.toISOString() } : null;
  }

  async estatisticasCursor(conectorId: string, entidade: string): Promise<EstatisticasCursorEntidade> {
    const lista = this.lotes
      .filter((x) => x.conector_id === conectorId && x.entidade === entidade)
      .sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime());
    const concluidos = lista.filter((x) => x.estado === 'concluido' || x.estado === 'concluido_com_erros');
    const ultConcluido = concluidos.map((x) => x.concluido_em).filter((d): d is Date => d !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    return {
      total_lotes: lista.length,
      concluidos: concluidos.length,
      aguardando_confirmacao: lista.filter((x) => x.estado === 'aguardando_confirmacao').length,
      ultimo_lote_id: lista[0]?.id ?? null,
      ultimo_status: lista[0]?.estado ?? null,
      ultima_sincronizacao_em: ultConcluido?.toISOString() ?? null,
    };
  }

  async gravarSinal(conectorId: string, s: SinalGravado, agora: Date): Promise<void> {
    this.sinais.set(conectorId, { ...s, em: agora });
  }

  async confirmarInativacaoApi(conectorId: string, id: string, tokenHashHex: string, agora: Date): Promise<ResultadoConfirmacaoApi> {
    const l = this.lotes.find((x) => x.id === id && x.conector_id === conectorId);
    if (!l) return { status: 'nao_encontrado' };
    if (l.estado !== 'aguardando_confirmacao' || l.confirmado_em !== null) return { status: 'estado_invalido', lote: this.paraGuardado(l) };
    if (!l.confirmacao_expira_em || l.confirmacao_expira_em.getTime() <= agora.getTime()) return { status: 'expirado', lote: this.paraGuardado(l) };
    if (!l.confirmacao_token_hash || !hashesIguais(l.confirmacao_token_hash, tokenHashHex)) {
      return { status: 'token_invalido', lote: this.paraGuardado(l) };
    }
    l.confirmado_em = agora;
    l.confirmacao_token_hash = null;
    l.confirmacao_expira_em = null;
    l.inativacao_resumo = {
      ...(l.inativacao_resumo ?? {}),
      situacao: 'confirmada',
      confirmada_em: agora.toISOString(),
      confirmada_via: 'api',
      confirmacao_requerida: false,
    };
    return { status: 'confirmado', lote: this.paraGuardado(l) };
  }

  async proximoDaFila(loteId: string): Promise<LotePendente | null> {
    const base = this.lotes.find((x) => x.id === loteId);
    if (!base) return null;
    const l = this.lotes
      .filter((x) => x.conector_id === base.conector_id && x.entidade === base.entidade
        && (x.estado === 'recebido' || (x.estado === 'aguardando_confirmacao' && x.confirmado_em !== null)))
      .sort((a, b) => a.criado_em.getTime() - b.criado_em.getTime())[0];
    return l ? {
      id: l.id, conector_id: l.conector_id, entidade: l.entidade, modo: l.modo, estado: l.estado, corpo: l.corpo, recebidos: l.recebidos, com_erro: l.com_erro,
      sessao_id: l.sessao_id, sessao_parte: l.sessao_parte, sessao_ultimo: l.sessao_ultimo, confirmado_em: l.confirmado_em?.toISOString() ?? null, inativacao_resumo: l.inativacao_resumo,
    } : null;
  }

  async marcarProcessando(id: string): Promise<void> {
    this.processados.push(id);
    const l = this.lotes.find((x) => x.id === id) as LoteMemoria;
    l.estado = 'processando';
  }

  async concluir(id: string, r: Parameters<RepositorioEntrada['concluir']>[1], agora: Date): Promise<void> {
    const l = this.lotes.find((x) => x.id === id) as LoteMemoria;
    Object.assign(l, {
      estado: r.estado, com_erro: r.com_erro, contagens: { ...r.contagens, ...(r.avisos && r.avisos.length > 0 ? { avisos: r.avisos } : {}) },
      erros: [...r.erros], cursor: r.cursor, corpo: null, concluido_em: agora,
      ...(r.inativacao_resumo !== undefined ? { inativacao_resumo: r.inativacao_resumo ? { ...r.inativacao_resumo } : null } : {}),
      ...(r.inativadas !== undefined ? { inativadas: r.inativadas } : {}),
    });
  }

  async aguardarConfirmacao(id: string, r: AguardandoConfirmacaoGravado): Promise<void> {
    const l = this.lotes.find((x) => x.id === id) as LoteMemoria;
    Object.assign(l, {
      estado: 'aguardando_confirmacao' as const,
      com_erro: r.com_erro,
      contagens: { ...r.contagens, ...(r.avisos && r.avisos.length > 0 ? { avisos: r.avisos } : {}) },
      erros: [...r.erros],
      corpo: null,
      concluido_em: null,
      cursor: null,
      confirmacao_token_hash: r.confirmacao_token_hash,
      confirmacao_expira_em: r.confirmacao_expira_em,
      inativacao_resumo: { ...r.inativacao_resumo },
    });
  }

  async concluirConfirmacao(
    id: string,
    r: { estado: LoteGuardado['estado']; cursor: CursorHub | null; inativacao_resumo: Readonly<Record<string, unknown>>; inativadas: number },
    agora: Date,
  ): Promise<void> {
    const l = this.lotes.find((x) => x.id === id) as LoteMemoria;
    Object.assign(l, {
      estado: r.estado,
      concluido_em: agora,
      cursor: r.cursor,
      inativacao_resumo: { ...r.inativacao_resumo },
      inativadas: r.inativadas,
    });
  }

  async falhar(id: string, codigo: string, agora: Date): Promise<void> {
    const l = this.lotes.find((x) => x.id === id) as LoteMemoria;
    if (l.estado !== 'recebido' && l.estado !== 'processando') return;
    this.paraFalhou(l, codigo, agora);
  }

  private paraFalhou(l: LoteMemoria, codigo: string, agora: Date): void {
    Object.assign(l, { estado: 'falhou', erro_codigo: codigo, corpo: null, concluido_em: agora, cursor: null });
  }

  async expurgarCorpos(corte: Date, codigo: string, agora: Date): Promise<number> {
    const velhos = this.lotes.filter((l) => (l.estado === 'recebido' || l.estado === 'processando') && l.criado_em < corte);
    for (const l of velhos) this.paraFalhou(l, codigo, agora);
    return velhos.length;
  }

  async avancarCursor(conectorId: string, entidade: string, cursor: CursorHub, loteId: string, agora?: Date): Promise<void> {
    const k = `${conectorId}|${entidade}`;
    const atual = this.cursores.get(k);
    if (atual && !maisNovoQue(cursor, atual.cursor)) return;
    this.cursores.set(k, { cursor, atualizado_em: agora ?? this.agora(), ultimo_lote_id: loteId });
  }

  async vistosDaSessao(conectorId: string, entidade: string, sessaoId: string): Promise<Set<string>> {
    const vistos = new Set<string>();
    for (const l of this.lotes) {
      if (l.conector_id === conectorId && l.entidade === entidade && l.sessao_id === sessaoId) {
        const lista = l.inativacao_resumo?.vistos_external_ids;
        if (Array.isArray(lista)) {
          for (const x of lista) if (typeof x === 'string') vistos.add(x);
        }
      }
    }
    return vistos;
  }

  async ativosDaEntidade(entidade: string): Promise<{ id: string; external_id: string | null }[]> {
    return [...(this.ativos.get(entidade) ?? [])];
  }

  async inativarCandidatosEntidade(entidade: string, ids: readonly string[]): Promise<string[]> {
    const lista = this.ativos.get(entidade) ?? [];
    const conjunto = new Set(ids);
    const removidos = lista.filter((x) => conjunto.has(x.id)).map((x) => x.id);
    this.ativos.set(entidade, lista.filter((x) => !conjunto.has(x.id)));
    this.inativados.push({ entidade, ids: removidos });
    return removidos;
  }
}
