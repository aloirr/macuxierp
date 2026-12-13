/**
 * Gravação das linhas já mapeadas e validadas (C1 da T-0057; extraída de `executarCarga`, T-0026/T-0058). É o único caminho que
 * grava cadastro por lote: a carga de CSV (`executarCarga`) e o worker do lote da `/entrada/v1` (ADR 0014 §1) chamam esta função,
 * sem regra repetida. Confere as referências (banco e lote), grava na ordem D13 com SAVEPOINT por linha (D7) e só no modo `gravar`
 * do estado. Nunca leva o valor de uma célula para o relatório (D9).
 */
import { ErroApi } from '@macuxierp/platform-sdk';
import { ENTIDADES_CARGA, type EntidadeCarga, type LinhasCarga, type ResultadoEntidade } from '../contracts';
import {
  REFS_CARGA, ordenarNosPaiPrimeiro, acrescentarIdsDoLote, alvoCriado, conferirReferencias, conferirVigenciaDaTabela, erroLinha, type ErroLinha, type FormaDoLote,
} from '../domain';
import { TRATADORES, planejarEstoque, planejarIrmasDaForma, type Estado, type Saida } from './carga-entidades';
import { tratarCartaoSemParcelas } from './formas-recusadas';
import type { Repositorios, TabelaChave } from './portas';
import { violacaoExternalId } from './util';

export type Linha = LinhasCarga[EntidadeCarga];

/** Onde os erros por linha vão: o relatório da carga ou o resultado do lote (quem chama decide). */
export interface DestinoErros {
  erroLinha(arquivo: string, e: ErroLinha): void;
}

/** Uma entidade a gravar: as linhas já mapeadas, no formato de `LinhasCarga`, e o resultado que recebe as contagens. */
export interface ItemGravacao {
  entidade: EntidadeCarga;
  /** Nome que identifica a origem nos erros (o arquivo da carga ou o rótulo do lote). */
  nome: string;
  linhas: Linha[];
  /** Formas de pagamento da condição (T-0058, RN-CAD-09); vazio nas outras entidades. */
  formas: FormaDoLote[];
  resultado: ResultadoEntidade;
}

/** Erro do banco numa linha: o SAVEPOINT já desfez só ela. O tempo esgotado (503) derruba a chamada inteira. */
function erroDeExcecao(linha: number, e: unknown): ErroLinha {
  if (e instanceof ErroApi) {
    if (e.status === 503) throw e;
    if (e.status === 422 && e.codigo === 'RN-CAD-09') return erroLinha(linha, 'parcelas_cartao', 'RN-CAD-09', e.message);
    if (e.status === 409) return erroLinha(linha, null, 'CARGA_CONFLITO', 'Conflito com um cadastro existente (documento, código ou identificador externo)');
  }
  return erroLinha(linha, null, 'CARGA_BANCO', 'Erro do banco ao gravar a linha: nada foi gravado para ela');
}

/**
 * RN-CAD-09: planeja e aplica (com SAVEPOINT, só no modo `gravar`) os dados novos da forma nas condições dela que não estão no lote.
 * Único ponto das duas entradas (carga de CSV e lote da `/entrada/v1`); a exceção vira erro da linha pelo `erroDeExcecao` (503 relançado).
 */
export async function aplicarIrmasDaForma(f: FormaDoLote, st: Estado): Promise<{ erros: ErroLinha[]; avisos: string[]; aplicada: boolean }> {
  const plano = await planejarIrmasDaForma(f, st);
  const erros = [...plano.erros];
  let aplicada = false;
  if (st.gravar && plano.aplicar && plano.erros.length === 0) {
    try {
      const aplicar = plano.aplicar;
      await st.r.carga.comSavepoint(() => aplicar());
      aplicada = true;
    } catch (e) {
      erros.push({ ...erroDeExcecao(f.linha, e), linha: f.linha });
    }
  }
  return { erros, avisos: plano.avisos, aplicada };
}

/** Tamanho do bloco no fast-path com SAVEPOINT de bloco (1D-04): evita milhares de subtransações sequenciais no PostgreSQL. */
const TAMANHO_BLOCO_CARGA = 100;

/** Envolve `nomesMunicipios` num cache por lote para evitar N consultas repetidas ao publicar eventos de clientes/filiais (1D-04). */
function comCacheNomesMunicipios(r: Repositorios): Repositorios {
  const original = r.oficiais;
  if (!original || typeof original.nomesMunicipios !== 'function') return r;
  const cache = new Map<string, string | null>();
  return {
    ...r,
    oficiais: {
      ...original,
      async nomesMunicipios(codigos: readonly string[]) {
        const faltam: string[] = [];
        for (const c of codigos) {
          if (!cache.has(c)) faltam.push(c);
        }
        if (faltam.length > 0) {
          const buscados = await original.nomesMunicipios(faltam);
          for (const c of faltam) cache.set(c, buscados.get(c) ?? null);
        }
        const out = new Map<string, string>();
        for (const c of codigos) {
          const nome = cache.get(c);
          if (typeof nome === 'string') out.set(c, nome);
        }
        return out;
      },
    },
  };
}

/** 1D-04: pré-carrega os clientes existentes do bloco (por `external_id` e `documento`) numa única consulta SQL. */
async function precarregarClientesDoBloco(st: Estado, bloco: readonly Linha[]): Promise<void> {
  const buscar = st.r.clientes.buscarParaCarga;
  if (!buscar) return;
  const exts: string[] = [];
  const docs: string[] = [];
  for (const l of bloco as readonly LinhasCarga['cliente'][]) {
    exts.push(l.external_id);
    if (l.dados.documento) docs.push(l.dados.documento);
  }
  const existentes = await buscar.call(st.r.clientes, exts, docs);
  const porExt = new Map<string, (typeof existentes)[number]>();
  const porDoc = new Map<string, (typeof existentes)[number]>();
  for (const cli of existentes) {
    if (cli.external_id) porExt.set(cli.external_id, cli);
    if (cli.documento && (!porDoc.has(cli.documento) || !cli.inativo)) porDoc.set(cli.documento, cli);
  }
  st.clientesCache = {
    porExt,
    porDoc,
    carregadosExt: new Set(exts),
    carregadosDoc: new Set(docs),
  };
}

/**
 * Grava os itens na ordem D13 e fecha as contagens (`recusadas`). `lidas` já vem preenchida em cada `resultado`.
 * Depois de gravar, normaliza o cartão sem parcelas (RN-CAD-09) e avisa os preços sem desconto máximo (RN-CAD-11).
 */
export async function gravarLinhas(st: Estado, itens: readonly ItemGravacao[], rel: DestinoErros): Promise<void> {
  const rOriginal = st.r;
  const r = comCacheNomesMunicipios(rOriginal);
  st.r = r;
  try {
    const { c } = st;
    // ADR 0025 §1.4: o gatilho da 0098 grava a origem da troca de vendedor do cliente (carga de CSV ou entrada do Hub); só a carga leva o autor.
    if (st.gravar && st.origemCarteira) await r.carteira.posicionar({ origem: st.origemCarteira, autor: st.origemCarteira === 'carga' ? c.sessao.usuario_id : undefined });
    for (const entidade of ENTIDADES_CARGA) {
      const a = itens.find((x) => x.entidade === entidade);
      if (!a) continue;
      if (entidade === 'catalogo_no') a.linhas = ordenarNosPaiPrimeiro(a.linhas as LinhasCarga['catalogo_no'][]);
      await carregarReferencias(st, entidade, a.linhas);
      const baixas = await baixasJaVinculadas(st, entidade, a.linhas);
      const ref = conferirReferencias(entidade, a.linhas as never[], st.conhecidos, baixas) as { validas: Linha[]; erros: ErroLinha[] };
      ref.erros.forEach((e) => rel.erroLinha(a.nome, e));
      let linhas = ref.validas;
      if (entidade === 'preco') {
        const vig = conferirVigenciaDaTabela(linhas as LinhasCarga['preco'][]);
        vig.forEach((e) => rel.erroLinha(a.nome, e));
        const ruins = new Set(vig.map((e) => e.linha));
        linhas = linhas.filter((l) => !ruins.has(l.linha));
      }
      const boas: Linha[] = [];
      const avisos = new Set<string>();
      const contar = (efeito: 'inserida' | 'atualizada' | 'sem_mudanca', n = 1) => {
        if (efeito === 'inserida') a.resultado.inseridas += n;
        else if (efeito === 'atualizada') a.resultado.atualizadas += n;
        else a.resultado.sem_mudanca += n;
      };
      const executar = async (
        saida: Saida,
        numeros: number[],
        externo: string | undefined,
        destino: DestinoErros,
        usarSavepoint: boolean,
      ): Promise<boolean> => {
        // Cliente com várias linhas (T-0058): o erro do cliente sai na 1ª linha dele; as outras linhas contam como recusadas.
        const alvosDoErro = entidade === 'cliente' ? numeros.slice(0, 1) : numeros;
        if ('erros' in saida) {
          for (const e of saida.erros) for (const n of alvosDoErro) destino.erroLinha(a.nome, { ...e, linha: n });
          return false;
        }
        const parciais = saida.errosParciais ?? [];
        parciais.forEach((e) => destino.erroLinha(a.nome, e));
        const recusadasDoGrupo = new Set(parciais.map((e) => e.linha));
        let id = saida.alvo?.id;
        if (st.gravar && saida.aplicar) {
          const aplicar = saida.aplicar;
          if (usarSavepoint) {
            try {
              const novo = await r.carga.comSavepoint(() => aplicar());
              if (typeof novo === 'string') id = novo;
            } catch (e) {
              const erro = erroDeExcecao(numeros[0] as number, e);
              for (const n of alvosDoErro) destino.erroLinha(a.nome, { ...erro, linha: n });
              return false;
            }
          } else {
            const novo = await aplicar();
            if (typeof novo === 'string') id = novo;
          }
        } else if (saida.efeito === 'inserida') id = '';
        const alvo = alvoCriado(entidade);
        if (alvo && id !== undefined && externo !== undefined) st.ids[alvo].set(externo, id);
        contar(saida.efeito, numeros.filter((n) => !recusadasDoGrupo.has(n)).length);
        return true;
      };
      if (entidade === 'estoque') {
        const porLinha = new Map(linhas.map((l) => [l.linha, l]));
        for (const g of await planejarEstoque(linhas as LinhasCarga['estoque'][], st)) {
          if (await executar(g.saida, g.linhas, undefined, rel, true)) for (const n of g.linhas) boas.push(porLinha.get(n) as Linha);
        }
      } else {
        if (entidade === 'condicao_pagamento') {
          for (const f of a.formas) {
            const o = await aplicarIrmasDaForma(f, st);
            o.erros.forEach((e) => rel.erroLinha(a.nome, e));
            o.avisos.forEach((x) => avisos.add(x));
          }
        }
        const tratar = TRATADORES[entidade] as (l: Linha, st: Estado) => Promise<Saida>;
        const processarLinha = async (l: Linha, destino: DestinoErros, usarSavepoint: boolean, boasDestino: Linha[], avisosDestino: string[]) => {
          const colisao = await colisaoComId(r, entidade, l.external_id);
          const ok = await executar(colisao ?? (await tratar(l, st)), (l as { linhas?: number[] }).linhas ?? [l.linha], l.external_id, destino, usarSavepoint);
          for (const x of l.avisos) avisosDestino.push(x);
          if (ok) boasDestino.push(l);
          else if (entidade === 'catalogo_no') st.nosRecusados.add(l.external_id);
        };
        const usarBloco = st.gravar && typeof r.carga.comSavepointBloco === 'function' && linhas.length > 1;
        for (let i = 0; i < linhas.length; i += TAMANHO_BLOCO_CARGA) {
          const bloco = linhas.slice(i, i + TAMANHO_BLOCO_CARGA);
          if (entidade === 'cliente') await precarregarClientesDoBloco(st, bloco);
          if (!usarBloco || bloco.length <= 1) {
            const avisosBloco: string[] = [];
            for (const l of bloco) await processarLinha(l, rel, true, boas, avisosBloco);
            avisosBloco.forEach((x) => avisos.add(x));
            continue;
          }
          // 1D-04: fast-path de bloco sob 1 único SAVEPOINT; se qualquer linha lançar erro de banco, faz rollback do bloco e reexecuta linha a linha.
          const alvoEntidade = alvoCriado(entidade);
          const idsAntes = alvoEntidade ? new Map(st.ids[alvoEntidade]) : null;
          const idsTabelaPrecoAntes = entidade === 'preco' ? new Map(st.ids.tabela_preco) : null;
          const formasAntes = entidade === 'condicao_pagamento' ? new Map(st.formas) : null;
          const filialPadraoAntes = { ...st.filialPadrao };
          const avisosLenAntes = bloco.map((l) => l.avisos.length);
          const nosRecusadosAntes = new Set(st.nosRecusados);
          const descontosAntes = new Map(st.descontos);
          const tabelasAntes = new Map([...st.tabelas.entries()].map(([k, v]) => [k, { ...v }]));
          const unidadeAntes = new Map(st.unidadeDoProduto);
          const precosSemDescontoAntes = st.precosSemDesconto;
          const contagensAntes = { inseridas: a.resultado.inseridas, atualizadas: a.resultado.atualizadas, sem_mudanca: a.resultado.sem_mudanca };
          const errosBloco: { arquivo: string; erro: ErroLinha }[] = [];
          const relBloco: DestinoErros = { erroLinha: (arquivo, erro) => void errosBloco.push({ arquivo, erro }) };
          const boasBloco: Linha[] = [];
          const avisosBloco: string[] = [];
          try {
            await r.carga.comSavepointBloco!(async () => {
              for (const l of bloco) await processarLinha(l, relBloco, false, boasBloco, avisosBloco);
            });
            for (const { arquivo, erro } of errosBloco) rel.erroLinha(arquivo, erro);
            for (const x of avisosBloco) avisos.add(x);
            for (const b of boasBloco) boas.push(b);
          } catch (e) {
            if (e instanceof ErroApi && e.status === 503) throw e;
            // Restaura o estado em memória do bloco após o ROLLBACK TO SAVEPOINT e reprocessa linha a linha com isolamento individual.
            if (alvoEntidade && idsAntes) st.ids[alvoEntidade] = idsAntes;
            if (idsTabelaPrecoAntes) st.ids.tabela_preco = idsTabelaPrecoAntes;
            if (formasAntes) st.formas = formasAntes;
            st.filialPadrao = { ...filialPadraoAntes };
            for (let j = 0; j < bloco.length; j += 1) bloco[j]!.avisos.length = avisosLenAntes[j]!;
            st.nosRecusados = nosRecusadosAntes;
            st.descontos = descontosAntes;
            st.tabelas = tabelasAntes;
            st.unidadeDoProduto = unidadeAntes;
            st.precosSemDesconto = precosSemDescontoAntes;
            a.resultado.inseridas = contagensAntes.inseridas;
            a.resultado.atualizadas = contagensAntes.atualizadas;
            a.resultado.sem_mudanca = contagensAntes.sem_mudanca;
            st.clientesCache = undefined;
            if (entidade === 'cliente') await precarregarClientesDoBloco(st, bloco);
            const avisosFallback: string[] = [];
            for (const l of bloco) await processarLinha(l, rel, true, boas, avisosFallback);
            avisosFallback.forEach((x) => avisos.add(x));
          }
        }
        st.clientesCache = undefined;
      }
      acrescentarIdsDoLote(st.conhecidos, entidade, boas as never[]);
      a.resultado.avisos = [...avisos].map((x) => x.slice(0, 200)).slice(0, 50);
    }
    const arquivoPreco = itens.find((x) => x.entidade === 'preco');
    if (arquivoPreco && st.precosSemDesconto > 0) {
      arquivoPreco.resultado.avisos.push(`${st.precosSemDesconto} item(ns) de preço sem desconto máximo (nem no produto nem no preço)`);
    }
    if (st.gravar) {
      // RN-CAD-09: nada fica "cartão sem parcelas" (preenche quando os prazos são 30×N; senão desativa).
      const limpeza = await tratarCartaoSemParcelas(c, r, await r.carga.condicoesAtivasCartaoSemParcelas());
      const destino = itens.find((x) => x.entidade === 'condicao_pagamento');
      if (destino && limpeza.preenchidas.total + limpeza.desativadas.total > 0) {
        destino.resultado.avisos.push(`Cartão sem parcelas: ${limpeza.preenchidas.total} preenchida(s), ${limpeza.desativadas.total} desativada(s)`);
      }
    }
    for (const a of itens) a.resultado.recusadas = Math.max(0, a.resultado.lidas - a.resultado.inseridas - a.resultado.atualizadas - a.resultado.sem_mudanca);
  } finally {
    st.r = rOriginal;
    st.clientesCache = undefined;
  }
}

/** Tabela de cada entidade da carga que grava `external_id` (o estoque não tem tabela própria). */
const TABELA_DA_ENTIDADE: Partial<Record<EntidadeCarga, TabelaChave>> = {
  catalogo_no: 'catalogo_no', filial: 'filial', vendedor: 'vendedor', condicao_pagamento: 'condicao_pagamento', produto: 'produto', cliente: 'cliente', produto_unidade: 'produto_unidade', preco: 'tabela_preco_item',
};

/** Guarda RD-0317 (ver domain/external-id.ts): vira `CARGA_CONFLITO` da linha. */
async function colisaoComId(r: Repositorios, entidade: EntidadeCarga, externalId: unknown): Promise<Saida | null> {
  const tabela = TABELA_DA_ENTIDADE[entidade];
  const v = tabela ? await violacaoExternalId(r, tabela, externalId) : null;
  return v ? { erros: [erroLinha(0, 'external_id', 'CARGA_CONFLITO', v.mensagem)] } : null;
}

/** Referências que a entidade cita e ainda não são conhecidas (nem do lote, nem do banco): uma consulta por alvo. */
async function carregarReferencias(st: Estado, entidade: EntidadeCarga, linhas: readonly Linha[]): Promise<void> {
  for (const [campo, alvo] of Object.entries(REFS_CARGA[entidade])) {
    const faltam = new Set<string>();
    for (const l of linhas) {
      const v = ((l as { refs?: Record<string, string | undefined> }).refs ?? {})[campo];
      if (v !== undefined && !st.conhecidos[alvo].has(v)) faltam.add(v);
    }
    if (faltam.size === 0) continue;
    for (const [ext, id] of await st.r.chaves.idsPorExternalId(alvo, [...faltam], true)) {
      st.ids[alvo].set(ext, id);
      st.conhecidos[alvo].add(ext);
    }
  }
}


/**
 * RF-CAD-11. O delta pode baixar produto ou vendedor antes dos dependentes.
 * A exceção vale apenas para o vínculo já gravado no tenant, nunca para outra linha do lote.
 * Não incluir os pais inativos em conhecidos: criações e reativações continuam exigindo pai ativo.
 */
async function baixasJaVinculadas(st: Estado, entidade: EntidadeCarga, linhas: readonly Linha[]): Promise<Set<number>> {
  const baixas = new Set<number>();
  if (entidade === 'cliente') {
    const candidatas = (linhas as LinhasCarga['cliente'][]).filter((l) =>
      l.ativo === false && l.refs.vendedor && !st.conhecidos.vendedor.has(l.refs.vendedor));
    if (!candidatas.length) return baixas;
    const vendedores = await st.r.chaves.idsPorExternalId('vendedor', [...new Set(candidatas.map((l) => l.refs.vendedor!))]);
    for (const l of candidatas) {
      const ext = l.refs.vendedor!;
      const id = vendedores.get(ext);
      if (!id) continue;
      const cliente = await st.r.clientes.porExternalId(l.external_id);
      if (cliente?.vendedor_id !== id) continue;
      const { filial, tabela_preco: tabela, condicao_pagamento: condicao } = l.refs;
      if ((filial && st.ids.filial.get(filial) !== cliente.filial_id) ||
          (tabela && st.ids.tabela_preco.get(tabela) !== cliente.tabela_preco_id) ||
          (condicao && st.ids.condicao_pagamento.get(condicao) !== cliente.condicao_pagamento_id)) continue;
      st.ids.vendedor.set(ext, id);
      baixas.add(l.linha);
    }
  }
  if (entidade !== 'preco' && entidade !== 'estoque') return baixas;
  const candidatas = (linhas as (LinhasCarga['preco'] | LinhasCarga['estoque'])[]).filter((l) =>
    ('saldo' in l ? l.saldo === 0 : l.ativo === false) && l.refs.produto && !st.conhecidos.produto.has(l.refs.produto));
  if (!candidatas.length) return baixas;
  const produtos = await st.r.chaves.idsPorExternalId('produto', [...new Set(candidatas.map((l) => l.refs.produto!))]);
  for (const l of candidatas) {
    const ext = l.refs.produto!;
    const id = produtos.get(ext);
    if (!id) continue;
    const filial = l.refs.filial ? st.ids.filial.get(l.refs.filial) : (await st.r.filiais.padrao())?.id;
    if (!filial) continue;
    if ('saldo' in l) {
      if (!(await st.r.estoque.saldos({ filial_id: filial, produto_id: id })).length) continue;
    } else {
      const tabela = await st.r.tabelasPreco.porExternalId(l.tabela.external_id);
      if (!tabela) continue;
      const item = await st.r.carga.itemPrecoPorChave(tabela.id, filial, id, l.unidade);
      if (item?.external_id !== l.external_id) continue;
    }
    st.ids.produto.set(ext, id);
    baixas.add(l.linha);
  }
  return baixas;
}
