/**
 * Busca e rótulo por id dos seletores de entidade grande (T-0150): produto e cliente passam de 200 registros numa base real, então o BKO não
 * carrega a lista inteira. Parte pura (sem React e sem rede): os caminhos da API, o limite de sugestões e o rótulo de quem não existe mais.
 * Nunca mostra UUID: o registro que a API não devolve vira "Produto removido".
 */
import { UUID_COMPLETO } from '../uuid';
import { FONTE_VALIDA, type Opcao, type PartesDoRegistro } from './fontes';

/** Busca com sugestões: a partir de 2 caracteres, no máximo 20 sugestões, 300 ms depois da última tecla; a API aceita até 80 caracteres em `busca`. */
export const BUSCA = { minimo: 2, limite: 20, atrasoMs: 300, maximo: 80 } as const;
/** `ids` da API do cadastros: até 100 por consulta. */
const MAX_IDS_POR_CONSULTA = 100;

/** Recursos do cadastros que o seletor com busca atende (o resto é lista pequena e continua em lista fechada). */
const RECURSOS_GRANDES = ['produtos', 'clientes'] as const;
type RecursoComBusca = (typeof RECURSOS_GRANDES)[number];

/** Recurso da fonte (`/v1/cadastros/produtos` → `produtos`), ou `null` se não for uma fonte do cadastros. */
function recursoDaFonte(fonte: string): string | null {
  return FONTE_VALIDA.exec(fonte)?.[1] ?? null;
}

/** A fonte tem seletor com busca? Produto e cliente sim (milhares por empresa); vendedor, filial e condição são listas curtas e seguem em lista fechada, com o valor gravado completado por id. */
export function fonteComBusca(fonte: string): fonte is `/v1/cadastros/${RecursoComBusca}` {
  const r = recursoDaFonte(fonte);
  return r !== null && (RECURSOS_GRANDES as readonly string[]).includes(r);
}

/** Texto da busca como vai à API: sem espaços nas pontas e até 80 caracteres (por pontos de código). `null` abaixo do mínimo: não consulta. */
export function textoDaBusca(texto: string): string | null {
  const t = Array.from(texto.trim()).slice(0, BUSCA.maximo).join('');
  return Array.from(t).length >= BUSCA.minimo ? t : null;
}

/** `GET <fonte>?busca=<texto>&limite=20`, ou `null` se o texto ainda não pede consulta. */
export function caminhoDaBusca(fonte: string, texto: string): string | null {
  const t = textoDaBusca(texto);
  if (t === null) return null;
  return `${fonte}?${new URLSearchParams({ busca: t, limite: String(BUSCA.limite) }).toString()}`;
}

/** Consultas por id: só UUID, sem repetição, em blocos de até 100 (`ids=a,b,c`); vazio = nenhuma consulta. */
export function caminhosPorIds(fonte: string, ids: Iterable<string>): string[] {
  const unicos = [...new Set([...ids].filter((i) => UUID_COMPLETO.test(i)))];
  const blocos: string[] = [];
  for (let i = 0; i < unicos.length; i += MAX_IDS_POR_CONSULTA) {
    const bloco = unicos.slice(i, i + MAX_IDS_POR_CONSULTA);
    blocos.push(`${fonte}?${new URLSearchParams({ ids: bloco.join(','), limite: String(bloco.length) }).toString()}`);
  }
  return blocos;
}

/** Cadastro por recurso: o nome e o gênero ("Produto removido", "Filial removida"). */
const CADASTRO: Readonly<Record<string, { nome: string; feminino?: true }>> = {
  produtos: { nome: 'Produto' }, clientes: { nome: 'Cliente' }, vendedores: { nome: 'Vendedor' },
  filiais: { nome: 'Filial', feminino: true }, 'condicoes-pagamento': { nome: 'Condição de pagamento', feminino: true }, 'tabelas-preco': { nome: 'Tabela de preço', feminino: true },
};

/** Texto de quem a API não devolveu: "Produto removido", "Filial removida". Nunca o UUID. */
function textoRemovido(fonte: string): string {
  const c = CADASTRO[recursoDaFonte(fonte) ?? ''] ?? { nome: 'Cadastro' };
  return `${c.nome} ${c.feminino ? 'removida' : 'removido'}`;
}

/** Texto da linha cuja consulta por id falhou (rede ou API): não afirma que o registro foi removido. */
const TEXTO_NAO_CARREGADO = 'Não foi possível carregar o nome';

export interface RotulosPorId {
  rotulos: ReadonlyMap<string, string>;
  /** Partes (código, nome, documento) de cada id, para as colunas das listas (T-0157). */
  partes?: ReadonlyMap<string, PartesDoRegistro>;
  /** Alguma consulta falhou: quem não está em `rotulos` pode existir, só não foi carregado. */
  falhou: boolean;
}

/** Rótulo do valor gravado: o da opção; sem ela, "removido" (consulta ok) ou "não foi possível carregar" (consulta falhou). Vazio continua vazio. */
export function rotuloDoValor(fonte: string, valor: string, opcoes: ReadonlyMap<string, string>, falhou = false): string {
  if (valor === '') return '';
  return opcoes.get(valor) ?? (falhou ? TEXTO_NAO_CARREGADO : textoRemovido(fonte));
}

/** Mapa valor → rótulo de uma lista de opções. */
export function mapaDeOpcoes(opcoes: readonly Opcao[]): Map<string, string> {
  return new Map(opcoes.map((o) => [o.valor, o.rotulo] as const));
}

/** Lista de opções de um mapa valor → rótulo (o inverso de `mapaDeOpcoes`). */
export function opcoesDoMapa(mapa: ReadonlyMap<string, string>, partes?: ReadonlyMap<string, PartesDoRegistro>): Opcao[] {
  return [...mapa].map(([valor, rotulo]) => { const p = partes?.get(valor); return p ? { valor, rotulo, partes: p } : { valor, rotulo }; });
}

/** Ids em uso que a lista carregada (limite 200) não traz: só esses precisam de consulta por id. */
export function idsFaltantes(usados: Iterable<string>, opcoes: readonly Opcao[]): string[] {
  const tem = new Set(opcoes.map((o) => o.valor));
  return [...new Set([...usados].filter((i) => i !== '' && !tem.has(i)))];
}
