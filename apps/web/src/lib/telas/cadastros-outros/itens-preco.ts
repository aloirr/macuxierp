/**
 * Itens da tabela de preço no BKO (T-0123, v0.3.32, lote C): grade editável com o `PUT /v1/cadastros/tabelas-preco/:id/itens` em lote.
 * Parte pura (sem React): a tela declarada, as linhas em texto, a validação por linha (RN-CAD-06, do módulo) e o corpo do lote.
 * Preço em centavos inteiros (o texto em reais vira inteiro pelo módulo, nunca ponto flutuante) e desconto em pontos-base. A API revalida;
 * o PUT só grava o que difere (idempotente), então reenviar o mesmo lote não muda nada. Não remove item: só cria e altera.
 */
import {
  ROTA_TABELA_PRECO, ROTA_TABELAS_PRECO, apiItensPreco, corpoLotePreco, validarItemPreco, type Erros, type Valores,
} from '@macuxierp/cadastros/web';
import { calcularPrecoCaixaMasterCentavos, normalizarUnidade } from '@macuxierp/cadastros/contracts';
import { formatarPontosBase, formatarValorCentavos } from '@macuxierp/platform-sdk/formatar';
import type { Perfil } from '@macuxierp/platform-sdk';
import type { TelaQuadro } from '../../descritor/tipos';
import { novaChave } from '../comum';

export const ROTA_ITENS_PRECO = `${ROTA_TABELA_PRECO}/itens`;
/** Rota da tabela (edição do cabeçalho) e a da grade, com o `id` da tabela já preenchido. */
export const rotaDaTabela = (id: string): string => ROTA_TABELA_PRECO.replace(':id', id);
export const rotaDosItens = (id: string): string => ROTA_ITENS_PRECO.replace(':id', id);
export { ROTA_TABELAS_PRECO };

/** Quadro da grade: declara a escrita (PUT em lote) que o shell aceita; o corpo vem de `lotePorLinha`. */
export const TELA_ITENS_PRECO: TelaQuadro = {
  tipo: 'quadro',
  escritas: [{ metodo: 'PUT', caminho: apiItensPreco(':id') }],
  novaChave,
  validarAcao: () => ({ ok: false, erro: 'A grade de preços envia pelo próprio botão Salvar.' }),
};

export interface MetadadoProdutoPreco {
  readonly id: string;
  readonly codigo: string;
  readonly descricao: string;
  readonly unidade_comercial: string;
  readonly caixa_master_unidade: string | null;
  readonly caixa_master_quantidade: number | null;
}

/** Linha da grade em texto digitado: `chave` é local (a linha nova ainda não tem `id`). */
export interface LinhaPreco {
  chave: string;
  filial_id: string;
  produto_id: string;
  unidade: string;
  quantidade_embalagem: number;
  preco_centavos: string;
  desconto_maximo_bp: string;
  /** Linha sintetizada da Caixa Master (RN-CAD-24) quando não há preço próprio salvo; só vai no PUT após "Definir preço próprio". */
  calculadaCaixaMaster?: boolean;
}
export type ErrosPorLinha = Readonly<Record<string, Erros>>;

const CAMPOS = ['filial_id', 'produto_id', 'unidade', 'preco_centavos', 'desconto_maximo_bp'] as const;
const valoresDe = (l: LinhaPreco): Valores => ({
  filial_id: l.filial_id,
  produto_id: l.produto_id,
  ...(l.unidade.trim() !== '' ? { unidade: l.unidade.trim().toUpperCase() } : {}),
  preco_centavos: l.preco_centavos,
  desconto_maximo_bp: l.desconto_maximo_bp,
});

function textoParaCentavosSimples(t: string): number | null {
  const limpo = t.trim().replace(/\./g, '').replace(',', '.');
  if (!limpo) return null;
  const n = Number(limpo);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

/** Item da lista (centavos e pontos-base inteiros) na linha em texto: "12,50" e "5,5" (sem o %). */
export function linhaDoItem(
  i: { id: string; filial_id: string; produto_id: string; unidade?: string; preco_centavos: number; desconto_maximo_bp: number },
  meta?: MetadadoProdutoPreco,
): LinhaPreco {
  const unidadeBase = normalizarUnidade(meta?.unidade_comercial) || 'UN';
  const unidade = normalizarUnidade(i.unidade) || unidadeBase;
  const ehCm =
    Boolean(meta?.caixa_master_unidade)
    && normalizarUnidade(meta?.caixa_master_unidade) === unidade
    && typeof meta?.caixa_master_quantidade === 'number'
    && meta.caixa_master_quantidade > 0;
  return {
    chave: i.id,
    filial_id: i.filial_id,
    produto_id: i.produto_id,
    unidade,
    quantidade_embalagem: ehCm ? (meta!.caixa_master_quantidade as number) : 1,
    preco_centavos: formatarValorCentavos(i.preco_centavos),
    desconto_maximo_bp: i.desconto_maximo_bp === 0 ? '' : formatarPontosBase(i.desconto_maximo_bp).replace('%', ''),
  };
}

export const linhaVazia = (chave: string, filial_id = ''): LinhaPreco => ({
  chave,
  filial_id,
  produto_id: '',
  unidade: '',
  quantidade_embalagem: 1,
  preco_centavos: '',
  desconto_maximo_bp: '',
});

/**
 * RN-CAD-24: para cada produto com Caixa Master que tem preço na unidade base mas não tem preço próprio salvo na Caixa Master,
 * insere logo abaixo a linha da Caixa Master com o preço calculado automaticamente (`round(base * qtd)` em centavos).
 */
export function expandirLinhasComCaixaMaster(
  linhas: readonly LinhaPreco[],
  metadadosPorId: ReadonlyMap<string, MetadadoProdutoPreco>,
): LinhaPreco[] {
  const chavesSalvas = new Set(
    linhas
      .filter((l) => !l.calculadaCaixaMaster)
      .map((l) => `${l.filial_id}|${l.produto_id}|${normalizarUnidade(l.unidade)}`),
  );
  const saida: LinhaPreco[] = [];
  for (const l of linhas) {
    saida.push(l);
    if (l.calculadaCaixaMaster) continue;
    const meta = metadadosPorId.get(l.produto_id);
    if (!meta?.caixa_master_unidade || !meta.caixa_master_quantidade || meta.caixa_master_quantidade <= 0) continue;
    const unidadeBase = normalizarUnidade(meta.unidade_comercial) || 'UN';
    const unidadeCm = normalizarUnidade(meta.caixa_master_unidade);
    if (normalizarUnidade(l.unidade) !== unidadeBase || unidadeCm === '' || unidadeCm === unidadeBase) continue;
    if (chavesSalvas.has(`${l.filial_id}|${l.produto_id}|${unidadeCm}`)) continue;
    const centavosBase = textoParaCentavosSimples(l.preco_centavos);
    if (centavosBase === null) continue;
    const centavosCm = calcularPrecoCaixaMasterCentavos(centavosBase, meta.caixa_master_quantidade);
    saida.push({
      chave: `calc-cm:${l.filial_id}:${l.produto_id}:${unidadeCm}`,
      filial_id: l.filial_id,
      produto_id: l.produto_id,
      unidade: unidadeCm,
      quantidade_embalagem: meta.caixa_master_quantidade,
      preco_centavos: formatarValorCentavos(centavosCm),
      desconto_maximo_bp: l.desconto_maximo_bp,
      calculadaCaixaMaster: true,
    });
  }
  return saida;
}

const mudou = (a: LinhaPreco, o: LinhaPreco | undefined): boolean =>
  o === undefined || Boolean(o.calculadaCaixaMaster) !== Boolean(a.calculadaCaixaMaster) || CAMPOS.some((c) => a[c].trim() !== o[c].trim());
/** Linha totalmente em branco (a linha nova que ninguém preencheu não entra no lote nem vira erro). */
const vazia = (l: LinhaPreco): boolean =>
  l.produto_id.trim() === '' && l.preco_centavos.trim() === '' && l.desconto_maximo_bp.trim() === '';

export interface LoteDeTela {
  /** Corpo do PUT (só linhas novas ou alteradas); `null` se há erro ou nada a enviar. */
  corpo: { itens: unknown[] } | null;
  /** Erros por `chave` da linha (campo → mensagem); a linha com erro de lote usa o campo `linha`. */
  erros: ErrosPorLinha;
  /** Chave de cada item do corpo, na ordem (para devolver o erro da API à linha certa). */
  chaves: readonly string[];
  /** Nenhuma linha nova ou alterada. */
  nada: boolean;
}

/** Valida linha a linha (regras do módulo) e monta o lote com o que mudou. RN-CAD-06 / RN-CAD-24: sem produto+unidade repetido na mesma filial. */
export function lotePorLinha(linhas: readonly LinhaPreco[], originais: readonly LinhaPreco[], perfil: Perfil): LoteDeTela {
  const porChave = new Map(originais.map((o) => [o.chave, o]));
  const editaveis = linhas.filter((l) => !l.calculadaCaixaMaster);
  const candidatas = editaveis.filter((l) => !vazia(l) && mudou(l, porChave.get(l.chave)));
  const erros: Record<string, Erros> = {};
  for (const l of candidatas) {
    const e = validarItemPreco(valoresDe(l), perfil);
    if (Object.keys(e).length > 0) erros[l.chave] = e;
  }
  if (candidatas.length === 0) return { corpo: null, erros, chaves: [], nada: true };
  if (Object.keys(erros).length > 0) return { corpo: null, erros, chaves: [], nada: false };
  // Repetição conta com TODAS as linhas salvas/editáveis preenchidas (exclui linhas calculadas não salvas).
  const preenchidas = editaveis.filter((l) => !vazia(l));
  const todas = corpoLotePreco(preenchidas.map(valoresDe));
  if (!todas.corpo) {
    for (const [campo, mensagem] of Object.entries(todas.erros)) {
      const n = /^itens\.(\d+)$/.exec(campo)?.[1];
      const l = n === undefined ? undefined : preenchidas[Number(n)];
      if (l) erros[l.chave] = { ...erros[l.chave], linha: mensagem };
    }
    if (Object.keys(erros).length > 0) return { corpo: null, erros, chaves: [], nada: false };
  }
  const lote = corpoLotePreco(candidatas.map(valoresDe));
  return lote.corpo
    ? { corpo: lote.corpo, erros, chaves: candidatas.map((l) => l.chave), nada: false }
    : { corpo: null, erros: { ...erros, [candidatas[0]?.chave ?? '']: { linha: 'Há item com dado inválido' } }, chaves: [], nada: false };
}

/** Erros da API (`itens.N` ou `itens.N.campo`, N = posição no lote enviado) devolvidos à linha da grade. O erro sem posição vai em `geral`. */
export function errosDaApiPorLinha(campos: Readonly<Record<string, string>> | undefined, chaves: readonly string[]): { porLinha: ErrosPorLinha; geral: string | null } {
  const porLinha: Record<string, Erros> = {};
  const gerais: string[] = [];
  for (const [campo, mensagem] of Object.entries(campos ?? {})) {
    const m = /^itens\.(\d+)(?:\.(\w+))?$/.exec(campo);
    const chave = m ? chaves[Number(m[1])] : undefined;
    if (chave === undefined) { gerais.push(mensagem); continue; }
    const alvo = m?.[2] && (CAMPOS as readonly string[]).includes(m[2]) ? m[2] : 'linha';
    porLinha[chave] = { ...porLinha[chave], [alvo]: mensagem };
  }
  return { porLinha, geral: gerais.length > 0 ? gerais.join('; ') : null };
}
