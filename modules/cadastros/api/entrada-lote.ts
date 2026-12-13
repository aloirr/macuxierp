/**
 * T-0057 C3 + T-0168 Fase 2B (ADR 0014 §1/§3 e ADR 0027 §5.1, RN-INF-22): worker que processa os lotes recebidos em
 * `POST /v1/entrada/lotes` (delta) e `POST /v1/<recurso>/lotes` (delta e completo com trava de segurança de 30%).
 * Um trabalho `cadastros.entrada_lote` por lote; trava a fila da entidade do conector, processa na ordem de chegada
 * (FIFO) e, em cada lote: valida pelo Zod do SDK e adapta (`adaptarLote`), confere referências e grava por `gravarLinhas`
 * (com SAVEPOINT por linha), guarda resultado por linha SEM o dado (LGPD, RN-INT-01), zera o corpo e avança o cursor.
 * Em `modo: 'completo'` (`sessao.ultimo = true`), avalia `avaliarTravaInativacao(candidatos, totalAtivos)`: acima de 30%
 * trava em `aguardando_confirmacao` com token SHA-256 de uso único (7 dias) até confirmação via API ou portal `/config`.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  avaliarTravaInativacao, JANELA_CONFIRMACAO_INATIVACAO_DIAS, TRABALHO_ENTRADA_LOTE, auditar, criarEvento,
  type ContextoRota, type DestinoAuditoria, type ExecutorTrabalho, type FilaDeTrabalhos, type Outbox, type Trabalho, type Transacao,
} from '@macuxierp/platform-sdk';
import { CursorHub, LIMITE_ERROS_RESPOSTA_MAX, type CorpoLote as CorpoLoteTipo } from '@macuxierp/platform-sdk/hub-v1';
import { z } from 'zod';
import type { PortaHierarquia } from '@macuxierp/core/contracts';
import type { LinhasCarga, ResultadoEntidade } from '../contracts';
import {
  CorpoLoteEntrada, LIMITE_AVISOS_GUARDADOS, avisoDaLinha, adaptarLote, agruparClientes, conferirFormasDoLote, cursorDoLote, cursorDepoisDoLote, erroLinha, errosDoLote, obsoletosDoLote, estadoFinalDoLote, idsVazios, repetidosNoLote,
  type AvisoGuardado, type ErroGuardado, type ErroLinha, type FormaDoLote, type MunicipioOficial,
} from '../domain';
import { estadoVazio } from './carga-entidades';
import { gravarLinhas, type Linha } from './carga-gravar';
import {
  carregarFormasParaPrazo,
  mensagemConflitoCodigoForma,
  propagarIrmasDaForma,
  publicarEventosInativacaoEntidade,
  ufsDosRegistros,
  type SnapshotInativacao,
} from './entrada-apoio';
import type { RepositorioEntrada, LotePendente } from './entrada-sql';
import type { Repositorios } from './portas';
import { dataIso } from './util';

const PayloadEntradaLote = z.object({ lote_id: z.string().uuid() });

interface DependenciasEntradaLote {
  repositorios(tx: Transacao): Repositorios;
  entrada(tx: Transacao): RepositorioEntrada;
  outbox: Outbox;
  auditoria: DestinoAuditoria;
  /** Para pedir novo trabalho quando o lote que travou a fila é outro (ver `aoDesistir`). */
  fila: FilaDeTrabalhos;
  agora?: () => Date;
  /** Gerador de token de confirmação da trava de 30% (injetável em testes; padrão 32 bytes base64url). */
  gerarTokenConfirmacao?: () => string;
  /** Porta da hierarquia do core: o vendedor novo vira usuário sem acesso antes de gravar (ADR 0025 §5.3, RN-CORE-46). Ausente = como antes. */
  hierarquia?: PortaHierarquia;
}

const ARQUIVO = 'lote';

/** Autor da auditoria: sistema (sem usuário), no trabalho do worker. */
const atorDoWorker = (trabalho: Trabalho) => ({ tenant_id: trabalho.tenant_id, usuario_id: null, request_id: trabalho.id });

/** Contexto de rota sem sessão de usuário: os eventos e a auditoria da gravação saem com autor "sistema". */
function contextoDoWorker(d: DependenciasEntradaLote, tx: Transacao, trabalho: Trabalho, agora: Date): ContextoRota {
  return {
    sessao: { usuario_id: '', tenant_id: trabalho.tenant_id, perfil: 'administrador', filial_ids: [] },
    tx, request_id: trabalho.id, agora,
    async publicar(e) {
      const evento = criarEvento({ nome: e.nome, tenant_id: trabalho.tenant_id, agregado_id: e.agregado_id, ator: 'sistema', request_id: trabalho.id, payload: e.payload }, agora);
      return { ...evento, versao: await d.outbox.gravar(tx, evento) };
    },
    async auditar(dados) {
      await auditar(d.auditoria, tx, atorDoWorker(trabalho), dados, agora);
    },
    async enfileirar() {
      throw new Error('a gravação do lote da entrada não enfileira trabalho');
    },
  };
}

/** Inativa candidatos da carga completa e publica os eventos correspondentes na outbox (`RN-INF-22` / `RN-INF-23`). */
async function aplicarInativacaoCandidatos(
  d: DependenciasEntradaLote,
  tx: Transacao,
  trabalho: Trabalho,
  entidade: string,
  candidatosIds: readonly string[],
  agora: Date,
): Promise<string[]> {
  const entrada = d.entrada(tx);
  if (candidatosIds.length === 0 || !entrada.inativarCandidatosEntidade) return [];
  const r = d.repositorios(tx);
  const snapshots = new Map<string, SnapshotInativacao>();
  if (entidade === 'catalogo_no') {
    for (const id of candidatosIds) {
      const no = await r.catalogo.obter(id);
      if (no) snapshots.set(id, no);
    }
  }
  const inativados = await entrada.inativarCandidatosEntidade(entidade, candidatosIds);
  if (inativados.length > 0) {
    await publicarEventosInativacaoEntidade(contextoDoWorker(d, tx, trabalho, agora), r, entidade, inativados, {
      tx,
      hierarquia: d.hierarquia,
      ...(snapshots.size > 0 ? { snapshots } : {}),
    });
  }
  return inativados;
}

async function concluirInativacaoConfirmada(
  d: DependenciasEntradaLote,
  tx: Transacao,
  trabalho: Trabalho,
  lote: LotePendente,
  agora: Date,
): Promise<void> {
  const entrada = d.entrada(tx);
  const ator = atorDoWorker(trabalho);
  const resumoAnterior = lote.inativacao_resumo ?? {};
  const candidatosIds = Array.isArray(resumoAnterior.candidatos_ids)
    ? resumoAnterior.candidatos_ids.filter((x): x is string => typeof x === 'string')
    : [];
  const inativados = await aplicarInativacaoCandidatos(d, tx, trabalho, lote.entidade, candidatosIds, agora);
  const cursorParsed = CursorHub.safeParse(resumoAnterior.cursor_pendente);
  const cursorFinal = cursorParsed.success ? cursorParsed.data : null;
  const { candidatos_ids: _ids, cursor_pendente: _cp, ...limpo } = resumoAnterior as Record<string, unknown>;
  const resumoFinal: Record<string, unknown> = {
    ...limpo,
    situacao: 'aplicada',
    confirmacao_requerida: false,
    aplicada_em: agora.toISOString(),
  };
  const estado = estadoFinalDoLote(lote.com_erro ?? 0);
  await entrada.concluirConfirmacao?.(lote.id, {
    estado,
    cursor: cursorFinal,
    inativacao_resumo: resumoFinal,
    inativadas: inativados.length,
  }, agora);
  if (cursorFinal) await entrada.avancarCursor(lote.conector_id, lote.entidade, cursorFinal, lote.id, agora);
  await auditar(d.auditoria, tx, ator, {
    acao: 'cadastros.entrada_lote.inativacao_aplicada',
    entidade: 'entrada_lote',
    entidade_id: lote.id,
    depois: { entidade: lote.entidade, estado, inativadas: inativados.length },
  }, agora);
}

async function processarUm(d: DependenciasEntradaLote, tx: Transacao, trabalho: Trabalho, lote: LotePendente, obterAgora: () => Date): Promise<void> {
  const agora = obterAgora();
  if (lote.estado === 'aguardando_confirmacao' && lote.confirmado_em) {
    await concluirInativacaoConfirmada(d, tx, trabalho, lote, obterAgora());
    return;
  }
  const entrada = d.entrada(tx);
  const ator = atorDoWorker(trabalho);
  const lido = CorpoLoteEntrada.safeParse(lote.corpo);
  if (!lido.success) {
    await entrada.falhar(lote.id, 'corpo_invalido', obterAgora());
    return;
  }
  const corpo: CorpoLoteTipo = lido.data;
  const r = d.repositorios(tx);
  const registros = corpo.registros as Record<string, unknown>[];
  const municipios = new Map<string, MunicipioOficial[]>();
  for (const uf of ufsDosRegistros(registros)) municipios.set(uf, await r.oficiais.municipiosDaUf(uf, dataIso(agora)));
  // Forma de pagamento conhecida do banco (RN-CAD-09): a da condição (tPag da condição) ou a do lote de formas sem condição (entrada_forma, 0074).
  const { formas, formaCanonica } = corpo.entidade === 'prazo_pagamento'
    ? await carregarFormasParaPrazo(r, entrada, registros.map((x) => x.forma_external_id))
    : { formas: new Map(), formaCanonica: new Map() };
  const ehCompleto = corpo.modo === 'completo' && Boolean(lote.sessao_id) && corpo.sessao !== undefined;
  const adaptado = adaptarLote(
    { entidade: corpo.entidade, modo: corpo.modo, registros },
    { municipiosDaUf: (uf) => municipios.get(uf) ?? [], formas, formaCanonica },
    { aceitarCompleto: ehCompleto },
  );
  if (!adaptado.ok) {
    await entrada.falhar(lote.id, adaptado.codigo.toLowerCase(), agora);
    return;
  }
  await entrada.marcarProcessando(lote.id, agora);

  const externos: (string | null)[] = corpo.registros.map((x) => x.external_id);
  const errosCarga: ErroLinha[] = [];
  const rel = { erroLinha: (_arquivo: string, e: ErroLinha) => void errosCarga.push(e) };
  // Obsoleto (ADR 0014 §3): em delta, versão anterior ao cursor da entidade não grava; em completo, reenvio total não é obsoleto.
  const cursorGuardado = (await entrada.lerCursor(lote.conector_id, lote.entidade))?.cursor ?? null;
  const pares = corpo.registros.map((x, indice) => ({ indice, alterado_em: x.alterado_em, external_id: x.external_id }));
  const obsoletos = ehCompleto ? new Set<number>() : obsoletosDoLote(pares, cursorGuardado);
  const boas: { indice: number; linha: Linha }[] = [];
  adaptado.resultados.forEach((x, indice) => (x.ok ? boas.push({ indice, linha: x.linha as Linha }) : void errosCarga.push(...x.erros)));
  const aplicaveis = boas.filter((b) => !obsoletos.has(b.indice));
  const repetidos = repetidosNoLote(aplicaveis.map((b) => ({ indice: b.indice, external_id: externos[b.indice] as string })));
  let linhas: Linha[] = aplicaveis.filter((b) => !repetidos.has(b.indice)).map((b) => b.linha);
  const lidas = linhas.length;
  let formasDoLote: FormaDoLote[] = [];
  let resultado: ResultadoEntidade | null = null;
  if (adaptado.entidade !== null) {
    if (adaptado.entidade === 'cliente') {
      const g = agruparClientes(linhas as never[]);
      errosCarga.push(...g.erros);
      linhas = g.clientes as Linha[];
    } else if (adaptado.entidade === 'condicao_pagamento') {
      const f = conferirFormasDoLote(linhas as never[]);
      errosCarga.push(...f.erros);
      linhas = f.linhas as Linha[];
      formasDoLote = f.formas;
    }
    resultado = { entidade: adaptado.entidade, arquivo: ARQUIVO, situacao: 'processado', lidas, inseridas: 0, atualizadas: 0, sem_mudanca: 0, recusadas: 0, colunas_ignoradas: [], avisos: [] };
    const st = estadoVazio({
      c: contextoDoWorker(d, tx, trabalho, agora), r, gravar: true, hoje: dataIso(agora), loteId: lote.id, conhecidos: idsVazios(),
      podeCredito: true, podeNegativo: false, hierarquia: d.hierarquia, origemCarteira: 'integracao',
    });
    await gravarLinhas(st, [{ entidade: adaptado.entidade, nome: ARQUIVO, linhas, formas: formasDoLote, resultado }], rel);
  }

  // Lote de formas (RN-CAD-09, 0074, 1D-03)
  let formasNovas = 0;
  let formasAtualizadas = 0;
  let formasObsoletas = 0;
  let formasRecusadas = 0;
  if (corpo.entidade === 'forma_pagamento') {
    const st = estadoVazio({
      c: contextoDoWorker(d, tx, trabalho, agora), r, gravar: true, hoje: dataIso(agora), loteId: lote.id, conhecidos: idsVazios(), podeCredito: true, podeNegativo: false,
    });
    for (const f of adaptado.formas) {
      if (obsoletos.has(f.indice)) {
        formasObsoletas += 1;
        continue;
      }
      // 1D-03: bloqueia segunda forma ativa com mesmo código enum para o mesmo tenant antes de gravar (sem afetar reenvio do mesmo external_id).
      if (f.ativo) {
        const conflitoForma = await entrada.formaAtivaPorCodigoOutroExternalId(f.codigo, f.external_id);
        if (conflitoForma) {
          const msg = mensagemConflitoCodigoForma(f.external_id, f.codigo, conflitoForma.external_id);
          errosCarga.push({ ...erroLinha(f.linha, 'codigo', 'CARGA_CONFLITO', msg), mensagem_hub: msg });
          formasRecusadas += 1;
          continue;
        }
      }
      const { tpag, erros: errosIrmas, aplicada } = await propagarIrmasDaForma(entrada, st, f);
      errosCarga.push(...errosIrmas);
      const g = await entrada.gravarForma({ conector_id: lote.conector_id, external_id: f.external_id, codigo: f.codigo, nome: f.nome, tpag, ativo: f.ativo });
      if (g === 'nova') formasNovas += 1;
      else if (g === 'alterada' || aplicada) formasAtualizadas += 1;
    }
  }

  const doLote = errosDoLote(errosCarga, externos);
  const avisos: AvisoGuardado[] = [];
  const doProduto = adaptado.entidade === 'produto' ? (linhas as LinhasCarga['produto'][]) : [];
  const itensOferecidos = [...new Set(doProduto.flatMap((l) => l.dados.oferece_junto ?? []))];
  const existentes = itensOferecidos.length > 0 ? await r.chaves.idsPorExternalId('produto', itensOferecidos, true) : new Map<string, string>();
  for (const l of linhas as { linha: number; external_id: string; avisos: string[]; dados?: { oferece_junto?: string[] } }[]) {
    const indice = l.linha - 2;
    if (doLote.indicesComErro.has(indice)) continue;
    for (const t of l.avisos) {
      const a = avisoDaLinha(t, indice, l.external_id);
      if (a) avisos.push(a);
    }
    if ((l.dados?.oferece_junto ?? []).some((x) => !existentes.has(x))) {
      avisos.push({ indice, external_id: l.external_id, codigo: 'referencia_fraca_ausente', mensagem: 'Produto de "oferece junto" ainda ausente: fica pendente e liga quando ele chegar.' });
    }
  }
  const doConector: ErroGuardado[] = corpo.linhas_invalidas.map((x, i) => ({
    indice: corpo.registros.length + i, external_id: x.external_id, campo: x.campo ?? null, codigo: x.codigo, origem: 'conector' as const,
  }));
  const erros = [...doLote.erros, ...doConector].slice(0, LIMITE_ERROS_RESPOSTA_MAX);
  const comErro = doLote.indicesComErro.size + doConector.length;
  const total = doLote.total + doConector.length;
  const contagens = {
    recebidas: lote.recebidos, duplicadas_no_lote: repetidos.size, com_erro: comErro,
    novas: (resultado?.inseridas ?? 0) + formasNovas, atualizadas: (resultado?.atualizadas ?? 0) + formasAtualizadas,
    inalteradas: (resultado?.sem_mudanca ?? 0) + Math.max(0, adaptado.formas.length - formasNovas - formasAtualizadas - formasObsoletas - formasRecusadas),
    obsoletas: obsoletos.size, erros_total: total, invalidas_omitidas: corpo.linhas_invalidas_omitidas,
  };
  const cursor = cursorDepoisDoLote(
    cursorDoLote(pares, new Set([...doLote.indicesComErro, ...obsoletos])),
    cursorGuardado,
  );
  const estado = estadoFinalDoLote(comErro);
  const avisosCortados = avisos.slice(0, LIMITE_AVISOS_GUARDADOS);

  // Carga completa + trava de segurança de 30% (ADR 0027 §5.1, RN-INF-22, 0123)
  let inativacaoResumo: Record<string, unknown> | undefined;
  let inativadas = 0;
  if (ehCompleto && corpo.sessao) {
    const vistosParte = [
      ...new Set([
        ...corpo.registros.map((x) => x.external_id),
        ...corpo.linhas_invalidas.map((x) => x.external_id),
      ]),
    ];
    if (!corpo.sessao.ultimo) {
      inativacaoResumo = { vistos_external_ids: vistosParte };
    } else {
      const vistosAnteriores = (await entrada.vistosDaSessao?.(lote.conector_id, lote.entidade, corpo.sessao.id)) ?? new Set<string>();
      const vistos = new Set<string>([...vistosAnteriores, ...vistosParte]);
      const ativos = (await entrada.ativosDaEntidade?.(lote.entidade)) ?? [];
      // RN-INF-22: cadastros manuais criados no BKO (`external_id IS NULL`) são preservados na carga completa.
      const ativosIntegrados = ativos.filter((a): a is { id: string; external_id: string } => a.external_id !== null);
      const candidatos = ativosIntegrados.filter((a) => !vistos.has(a.external_id));
      const trava = avaliarTravaInativacao(candidatos.length, ativosIntegrados.length);
      const percentual = Math.round(trava.percentual * 10_000) / 10_000;
      if (trava.excede && entrada.aguardarConfirmacao) {
        const token = (d.gerarTokenConfirmacao ?? (() => randomBytes(32).toString('base64url')))();
        const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
        const expiraEm = new Date(agora.getTime() + JANELA_CONFIRMACAO_INATIVACAO_DIAS * 86_400_000);
        const resumoTrava: Record<string, unknown> = {
          situacao: 'aguardando_confirmacao',
          motivo: 'acima_do_limite_30pct',
          candidatos: candidatos.length,
          total_ativos: ativosIntegrados.length,
          percentual,
          expira_em: expiraEm.toISOString(),
          confirmacao_requerida: true,
          candidatos_ids: candidatos.map((c) => c.id),
          ...(cursor ? { cursor_pendente: cursor } : {}),
        };
        await entrada.aguardarConfirmacao(lote.id, {
          com_erro: comErro,
          contagens,
          erros,
          avisos: avisosCortados,
          confirmacao_token_hash: tokenHash,
          confirmacao_expira_em: expiraEm,
          inativacao_resumo: resumoTrava,
        }, agora);
        await auditar(d.auditoria, tx, ator, {
          acao: 'cadastros.entrada_lote.aguardando_confirmacao',
          entidade: 'entrada_lote',
          entidade_id: lote.id,
          depois: { entidade: lote.entidade, candidatos: candidatos.length, total_ativos: ativosIntegrados.length, percentual },
        }, agora);
        return;
      }
      const inativados = await aplicarInativacaoCandidatos(
        d,
        tx,
        trabalho,
        lote.entidade,
        candidatos.map((c) => c.id),
        agora,
      );
      inativadas = inativados.length;
      inativacaoResumo = {
        situacao: inativadas > 0 ? 'aplicada' : 'nao_aplicavel',
        candidatos: candidatos.length,
        total_ativos: ativosIntegrados.length,
        percentual,
        confirmacao_requerida: false,
      };
    }
  }

  // 1D-04: captura o instante real de conclusão (não o timestamp congelado da abertura do processamento).
  const fim = obterAgora();
  await entrada.concluir(lote.id, {
    estado, com_erro: comErro, contagens, erros, avisos: avisosCortados, cursor,
    ...(inativacaoResumo !== undefined ? { inativacao_resumo: inativacaoResumo } : {}),
    ...(ehCompleto ? { inativadas } : {}),
  }, fim);
  if (cursor) await entrada.avancarCursor(lote.conector_id, lote.entidade, cursor, lote.id, fim);
  await auditar(d.auditoria, tx, ator, {
    acao: 'cadastros.entrada_lote.processar', entidade: 'entrada_lote', entidade_id: lote.id,
    depois: { entidade: lote.entidade, estado, novas: contagens.novas, atualizadas: contagens.atualizadas, inalteradas: contagens.inalteradas, com_erro: comErro, ...(ehCompleto ? { inativadas } : {}) },
  }, fim);
}

export function criarExecutorEntradaLote(d: DependenciasEntradaLote): ExecutorTrabalho {
  const agora = d.agora ?? (() => new Date());
  return {
    tipo: TRABALHO_ENTRADA_LOTE,
    maxTentativas: 3,
    async executar(trabalho, tx) {
      const { lote_id } = PayloadEntradaLote.parse(trabalho.payload);
      const entrada = d.entrada(tx);
      let processados = 0;
      for (;;) {
        const lote = await entrada.proximoDaFila(lote_id);
        if (!lote) break;
        await processarUm(d, tx, trabalho, lote, agora);
        processados += 1;
        if (lote.id === lote_id) break;
      }
      return { processados };
    },
    async aoDesistir(trabalho, tx) {
      const { lote_id } = PayloadEntradaLote.parse(trabalho.payload);
      const lote = await d.entrada(tx).proximoDaFila(lote_id);
      if (!lote) return;
      await d.entrada(tx).falhar(lote.id, 'falha_processamento', agora());
      if (lote.id !== lote_id) {
        await d.fila.enfileirar(tx, { tipo: TRABALHO_ENTRADA_LOTE, tenant_id: trabalho.tenant_id, payload: { lote_id }, external_id: `${lote_id}:retomar:${lote.id}` });
      }
    },
  };
}
