/**
 * Descritor dos painéis de Parâmetros (ADR 0026; desenho T-0152, seções 3.1 e 3.2). Sem dependência de Node: o shell
 * (`apps/web`) importa por `@macuxierp/platform-sdk/parametros-tela`.
 *
 * Cada módulo dono declara os painéis da sua parte em `modules/<m>/web/parametros.ts` (`DescritorPainel[]`), e a página
 * `/parametros/[secao]` do shell junta as listas, confere com `validarDescritores` e monta com `painelsDaSecao`.
 * É só o que o inventário 3.2 precisa, não um motor genérico de formulário: a validação dos valores continua no
 * contrato Zod do módulo e a API revalida (RN-CORE-02).
 */
import type { ModuloId } from './modulo';
import { PERMISSOES, moduloDaAcao, type Acao } from './permissoes';

/** Slugs canônicos das seções (`/parametros/<slug>`), os mesmos de `SECOES_PARAMETROS`. */
export type SecaoParametros =
  'geral' | 'vendas-e-pedido' | 'faturamento-e-nfe' | 'fiscal' | 'integracao' | 'cadastros' | 'carteira';

export interface DefinicaoSecaoParametros {
  readonly slug: SecaoParametros;
  readonly titulo: string;
  /** Módulos donos de alguma parte da seção (cada um grava só a sua, ADR 0026). */
  readonly donos: readonly ModuloId[];
  /** Página própria, sem painel de parâmetro (Carteira, desenho T-0152, seção 4). */
  readonly paginaPropria?: true;
}

/** As seções do menu Parâmetros, na ordem do menu, com os módulos donos de cada parte (inventário 3.2). */
export const SECOES_PARAMETROS: readonly DefinicaoSecaoParametros[] = Object.freeze([
  { slug: 'geral', titulo: 'Geral', donos: ['core'] },
  { slug: 'vendas-e-pedido', titulo: 'Vendas e pedido', donos: ['cadastros', 'pedido'] },
  { slug: 'faturamento-e-nfe', titulo: 'Faturamento e NF-e', donos: ['cadastros', 'core', 'faturamento'] },
  { slug: 'fiscal', titulo: 'Fiscal', donos: ['integracao-fdv', 'faturamento'] },
  { slug: 'integracao', titulo: 'Integração', donos: ['integracao-fdv'] },
  { slug: 'cadastros', titulo: 'Cadastros', donos: ['cadastros'] },
  { slug: 'carteira', titulo: 'Carteira', donos: ['cadastros'], paginaPropria: true },
]);

/** Tipos de campo que o inventário 3.2 usa. */
export type TipoCampoParametro =
  'numero' | 'texto' | 'booleano' | 'hora' | 'selecao' | 'multiselecao-caixas' | 'fuso' | 'tabela-por-filial';

export interface OpcaoCampo {
  readonly valor: string;
  readonly rotulo: string;
}

export interface DescritorCampo {
  /** O `<campo>` do contrato `Parametros<Secao>` do módulo (minúsculas com `_`). */
  readonly chave: string;
  readonly tipo: TipoCampoParametro;
  readonly rotulo: string;
  /** Ajuda curta, abaixo do campo. */
  readonly ajuda?: string;
  /** Largura na grade de 12 colunas (campo curto em 1 a 2, regra 11 do CLAUDE.md). */
  readonly colunas: number;
  readonly min?: number;
  readonly max?: number;
  readonly passo?: number;
  /** Opções fixas (`selecao`, `multiselecao-caixas`). */
  readonly opcoes?: readonly OpcaoCampo[];
  /** Rota GET das opções vindas do cadastro (ex.: tabelas de preço), quando não são fixas. */
  readonly opcoesDe?: string;
  /** Padrão legível para pessoas ("60 segundos", "VENDA DE MERCADORIA"); o valor real é o `.default()` do contrato. */
  readonly valorPadrao?: string;
  /** Colunas de cada linha da `tabela-por-filial` (uma linha por filial). */
  readonly colunasFilial?: readonly DescritorCampo[];
}

export interface DescritorPainel {
  /** Identificador único entre todos os painéis (`<seção>-<assunto>`). */
  readonly id: string;
  readonly secao: SecaoParametros;
  /** Módulo dono desta parte da seção (um dos `donos` da seção). */
  readonly modulo: ModuloId;
  readonly titulo: string;
  /** Selo "a confirmar" no título: painel com parâmetro proposto (desenho T-0152, P5). */
  readonly aConfirmar?: boolean;
  /** Largura do cartão na grade de 12 colunas. */
  readonly colunas: number;
  /** Posição do painel na seção (menor primeiro). */
  readonly ordem: number;
  /** Ação de permissão que libera o painel (em geral `<módulo>.parametro.gerir`), do próprio módulo. */
  readonly acao: Acao;
  /** Rota GET e PUT do painel, em `/v1/<módulo>/...` (em geral `/v1/<módulo>/parametros/<seção>`). */
  readonly rota: string;
  readonly campos: readonly DescritorCampo[];
}

const CHAVE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const SECOES = new Map<string, DefinicaoSecaoParametros>(SECOES_PARAMETROS.map((s) => [s.slug, s]));

const colunasValidas = (n: number) => Number.isInteger(n) && n >= 1 && n <= 12;

function errosDosCampos(onde: string, campos: readonly DescritorCampo[], erros: string[]): void {
  const vistas = new Set<string>();
  for (const c of campos) {
    if (vistas.has(c.chave)) erros.push(`${onde}: chave "${c.chave}" repetida`);
    vistas.add(c.chave);
    if (!CHAVE.test(c.chave))
      erros.push(`${onde}: chave "${c.chave}" fora do padrão do contrato (minúsculas com _)`);
    if (!colunasValidas(c.colunas))
      erros.push(`${onde}, campo "${c.chave}": colunas ${c.colunas} fora de 1..12`);
    if (c.min !== undefined && c.max !== undefined && c.min > c.max) {
      erros.push(`${onde}, campo "${c.chave}": min ${c.min} acima do max ${c.max}`);
    }
    if (c.tipo === 'tabela-por-filial') {
      if (!c.colunasFilial?.length)
        erros.push(`${onde}, campo "${c.chave}": tabela-por-filial sem colunasFilial`);
      else errosDosCampos(`${onde}, tabela "${c.chave}"`, c.colunasFilial, erros);
    }
  }
}

/**
 * Problemas da lista de painéis (vazia = válida): seção fora de `SECOES_PARAMETROS`, painel na Carteira, módulo que
 * não é dono da seção, ação ausente ou de outro módulo, rota fora de `/v1/<módulo>/`, id repetido, painel sem campo,
 * chave repetida no painel, colunas fora de 1..12.
 */
export function validarDescritores(lista: readonly DescritorPainel[]): string[] {
  const erros: string[] = [];
  const ids = new Set<string>();
  for (const p of lista) {
    const onde = `painel "${p.id}"`;
    if (ids.has(p.id)) erros.push(`${onde}: id "${p.id}" repetido`);
    ids.add(p.id);
    const secao = SECOES.get(p.secao);
    if (!secao) erros.push(`${onde}: seção "${p.secao}" fora de SECOES_PARAMETROS`);
    else if (secao.paginaPropria)
      erros.push(`${onde}: a seção "${p.secao}" é página própria, sem painel de parâmetro`);
    else if (!secao.donos.includes(p.modulo)) {
      erros.push(`${onde}: o módulo "${p.modulo}" não é dono da seção "${p.secao}"`);
    }
    if (!p.acao) erros.push(`${onde}: sem ação de permissão`);
    else if (!Object.hasOwn(PERMISSOES, p.acao) || moduloDaAcao(p.acao) !== p.modulo) {
      erros.push(`${onde}: ação "${p.acao}" não é uma ação do módulo "${p.modulo}"`);
    }
    if (!p.rota?.startsWith(`/v1/${p.modulo}/`))
      erros.push(`${onde}: rota "${p.rota}" fora de /v1/${p.modulo}/`);
    if (!colunasValidas(p.colunas)) erros.push(`${onde}: colunas ${p.colunas} fora de 1..12`);
    if (p.campos.length === 0) erros.push(`${onde}: sem campo`);
    errosDosCampos(onde, p.campos, erros);
  }
  return erros;
}

export interface PaineisDaSecao {
  /** Painéis dos módulos licenciados, por `ordem` (empate pelo `id`). */
  paineis: DescritorPainel[];
  /** Módulos com painel na seção e sem licença, na ordem dos painéis: faixa "Módulo <nome> não licenciado · Fale com a Macuxi". */
  modulosSemLicenca: ModuloId[];
}

/** Os painéis da seção para o tenant. Esconde, não protege: a rota do módulo devolve 403 `MODULO_INATIVO`. */
export function painelsDaSecao(
  secao: SecaoParametros,
  descritores: readonly DescritorPainel[],
  licenciados: readonly ModuloId[],
): PaineisDaSecao {
  const daSecao = descritores
    .filter((p) => p.secao === secao)
    .sort((a, b) => a.ordem - b.ordem || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const paineis = daSecao.filter((p) => licenciados.includes(p.modulo));
  const modulosSemLicenca = [
    ...new Set(daSecao.filter((p) => !licenciados.includes(p.modulo)).map((p) => p.modulo)),
  ];
  return { paineis, modulosSemLicenca };
}
