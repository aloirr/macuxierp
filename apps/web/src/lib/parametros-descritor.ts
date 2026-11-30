import type { ModuloId } from '@macuxierp/platform-sdk';

/**
 * Descritor de painel de Parâmetros (T-0152, ADR 0026): cada módulo dono declara, em `modules/<m>/web/parametros.ts`, os painéis que ele grava em uma
 * seção (`GET/PUT /v1/<módulo>/parametros/<seção>`). O shell só desenha: cartões lado a lado na grade de 12 colunas, campos curtos em 1 a 2
 * colunas, selo "a confirmar" no título do painel e Descartar · Salvar no rodapé da página. Tipo mínimo do shell: o dono só descreve campos,
 * nunca CSS. O registro abaixo entra vazio e cada PR de módulo acrescenta o seu (parâmetro sem consumidor não ganha painel: sem botão morto).
 */
export type TipoCampoParametro = 'texto' | 'numero' | 'selecao' | 'booleano';

export interface CampoParametro {
  /** Chave do campo no objeto `valores` do GET e no corpo do PUT (o contrato Zod do módulo, `Parametros<Secao>`). */
  chave: string;
  rotulo: string;
  tipo: TipoCampoParametro;
  /** Largura na grade de 12 colunas do painel (1 a 12). Padrão: número 3, seleção e texto 6, booleano 12. Campo curto (prefixo, número, dias) usa 1 a 3. */
  colunas?: number;
  /** `selecao`: valores fixos. */
  opcoes?: readonly { valor: string; rotulo: string }[];
  /** `numero`: limites e passo (inteiros). */
  min?: number;
  max?: number;
  /** Texto de apoio curto sob o campo (a unidade, o teto). */
  ajuda?: string;
}

export interface PainelParametros {
  /** Identificador estável do painel (`id` dos elementos e dos testes). */
  id: string;
  titulo: string;
  /** Selo "a confirmar" no título: o painel tem parâmetro novo, ainda sem aprovação do PO (N7 a / N8 a: entra com o valor padrão). */
  aConfirmar?: boolean;
  /** Largura do cartão na grade de 12 colunas (4, 6 ou 12). Padrão: a linha dividida igualmente entre os painéis da seção, no máximo 3 por linha. */
  colunas?: 4 | 6 | 12;
  campos: readonly CampoParametro[];
}

export interface DescritorParametros {
  /** Módulo dono: a rota é `/v1/<modulo>/parametros/<secao>` e a licença dele vale para o painel (RN-CORE-02). */
  modulo: ModuloId;
  /** `slug` da seção (`lib/parametros.ts`). */
  secao: string;
  paineis: readonly PainelParametros[];
}

/** O que a página (servidor) entrega por módulo dono: o estado da leitura e, se deu certo, os valores já em texto. */
export interface BlocoParametros {
  modulo: ModuloId;
  /** Nome do módulo para o aviso de bloqueio. */
  nome: string;
  secao: string;
  /** `ok`: leu e edita · `bloqueado`: sem licença · `sem-rota`: a API do módulo ainda não tem a rota (só o título) · `erro`: não foi possível ler. */
  situacao: 'ok' | 'bloqueado' | 'sem-rota' | 'erro';
  paineis: readonly PainelParametros[];
  valores?: ValoresTela;
  mensagem?: string;
}

/** Registro dos descritores. Vazio até cada módulo dono entregar o seu (`modules/<m>/web/parametros.ts`) no PR dele. */
export const DESCRITORES_PARAMETROS: readonly DescritorParametros[] = [];

export const caminhoDosParametros = (modulo: ModuloId, secao: string): string => `/v1/${modulo}/parametros/${secao}`;

/** Descritores da seção, na ordem do registro. */
export const descritoresDaSecao = (secao: string, registro: readonly DescritorParametros[] = DESCRITORES_PARAMETROS): DescritorParametros[] => registro.filter((d) => d.secao === secao);

/** Valor do campo na tela (texto sempre; o booleano é 'true' ou 'false'), a partir do `valores` da API. */
export type ValoresTela = Readonly<Record<string, string>>;

export function valorParaTela(campo: CampoParametro, bruto: unknown): string {
  if (campo.tipo === 'booleano') return bruto === true ? 'true' : 'false';
  if (bruto === null || bruto === undefined) return '';
  return typeof bruto === 'string' || typeof bruto === 'number' ? String(bruto) : '';
}

export function valoresParaTela(campos: readonly CampoParametro[], valores: unknown): ValoresTela {
  const origem = (valores && typeof valores === 'object' ? valores : {}) as Record<string, unknown>;
  return Object.fromEntries(campos.map((c) => [c.chave, valorParaTela(c, origem[c.chave])]));
}

/** Erro de preenchimento do campo (texto para pessoas) ou `undefined`. Só o formato: a regra de negócio é do módulo, a API revalida. */
export function erroDoCampo(campo: CampoParametro, texto: string): string | undefined {
  if (campo.tipo !== 'numero') return undefined;
  const t = texto.trim();
  if (t === '') return 'Informe um número.';
  if (!/^-?\d+$/.test(t)) return 'Use só números inteiros.';
  const n = Number(t);
  if (!Number.isSafeInteger(n)) return 'Número grande demais.';
  if (campo.min !== undefined && n < campo.min) return `O mínimo é ${campo.min}.`;
  if (campo.max !== undefined && n > campo.max) return `O máximo é ${campo.max}.`;
  return undefined;
}

/** Valor do PUT a partir do texto da tela. */
export function valorParaApi(campo: CampoParametro, texto: string): string | number | boolean {
  if (campo.tipo === 'booleano') return texto === 'true';
  if (campo.tipo === 'numero') return Number(texto.trim());
  return texto;
}

/** Só os campos alterados (PUT parcial, `strict` na API): chave -> valor da API. Campo de outro painel ou sem descritor nunca entra. */
export function camposAlterados(campos: readonly CampoParametro[], inicial: ValoresTela, atual: ValoresTela): Record<string, string | number | boolean> {
  const corpo: Record<string, string | number | boolean> = {};
  for (const c of campos) if ((atual[c.chave] ?? '') !== (inicial[c.chave] ?? '')) corpo[c.chave] = valorParaApi(c, atual[c.chave] ?? '');
  return corpo;
}

export const larguraDoPainel = (painel: PainelParametros, totalPaineis: number): 4 | 6 | 12 => painel.colunas ?? (totalPaineis <= 1 ? 12 : totalPaineis === 2 ? 6 : 4);

/** Larguras que a grade do formulário do shell conhece (`campo-col-N`, `globals.css`): a pedida sobe para a próxima. */
const LARGURAS = [1, 2, 3, 4, 5, 6, 8, 12] as const;
export const larguraDoCampoParametro = (c: CampoParametro): number => {
  const pedida = Math.min(12, Math.max(1, c.colunas ?? (c.tipo === 'booleano' ? 12 : c.tipo === 'numero' ? 3 : 6)));
  return LARGURAS.find((l) => l >= pedida) ?? 12;
};

/**
 * Barreira do servidor para o PUT: o corpo só pode ter chaves declaradas no descritor, com valor do tipo do campo (texto, inteiro seguro,
 * booleano, valor de uma das opções). O resto o cliente não alcança (a API ainda valida com `strict`). Devolve o motivo ou `undefined` se serve.
 */
export function motivoCorpoInvalido(descritor: DescritorParametros, corpo: unknown): string | undefined {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return 'Corpo inválido.';
  const entradas = Object.entries(corpo as Record<string, unknown>);
  if (entradas.length === 0) return 'Nada foi alterado.';
  const campos = new Map(descritor.paineis.flatMap((p) => p.campos).map((c) => [c.chave, c] as const));
  for (const [chave, valor] of entradas) {
    const c = campos.get(chave);
    if (!c) return 'Campo desconhecido.';
    if (c.tipo === 'booleano' && typeof valor !== 'boolean') return 'Valor inválido.';
    if (c.tipo === 'numero' && !(typeof valor === 'number' && Number.isSafeInteger(valor) && erroDoCampo(c, String(valor)) === undefined)) return 'Valor inválido.';
    if (c.tipo === 'texto' && (typeof valor !== 'string' || valor.length > 500)) return 'Valor inválido.';
    if (c.tipo === 'selecao' && !(typeof valor === 'string' && (c.opcoes ?? []).some((o) => o.valor === valor))) return 'Valor inválido.';
  }
  return undefined;
}
