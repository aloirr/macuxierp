/**
 * Cadastros fora do núcleo (T-0123): Estoque e Tabelas oficiais (lote A). Condições e itens de preço entram no lote B. A Equipe e carteira saiu na T-0151 (a rota `/cadastros/equipe` redireciona (308) para `/parametros/carteira`, em `rotas-bko.ts`).
 * Daqui saem as telas (por rota) e as páginas do menu; `lib/telas.ts` e `lib/paginas.ts` só somam estes mapas.
 */
import type { PaginaBase } from '@macuxierp/platform-sdk';
import type { TelaDescrita } from '../../descritor/tipos';
import { LISTA_ESTOQUE, ROTA_ESTOQUE } from './estoque';
import { TABELAS_OFICIAIS_TELA } from './oficiais';
import { ROTA_ITENS_PRECO, TELA_ITENS_PRECO } from './itens-preco';
import { EDITAR_CONDICAO, LISTA_CONDICOES, NOVA_CONDICAO, ROTA_CONDICAO, ROTA_CONDICAO_NOVA, ROTA_CONDICOES } from './condicoes';

export { ROTA_ITENS_PRECO, rotaDosItens } from './itens-preco';
export { LISTA_ESTOQUE, ROTA_ESTOQUE, paginaEstoque } from './estoque';
export { ROTA_CONDICAO, ROTA_CONDICAO_NOVA, ROTA_CONDICOES } from './condicoes';
export { ROTA_OFICIAIS, ROTA_OFICIAIS_CEST, ROTA_OFICIAIS_CFOP, ROTA_OFICIAIS_IBGE, ROTA_OFICIAIS_NCM, TABELAS_OFICIAIS_TELA, TEXTO_FONTE_CODIGOS_FISCAIS } from './oficiais';

export const TELAS_CADASTROS_OUTROS: Readonly<Record<string, TelaDescrita>> = {
  [ROTA_ESTOQUE]: LISTA_ESTOQUE,
  [ROTA_ITENS_PRECO]: TELA_ITENS_PRECO,
  [ROTA_CONDICOES]: LISTA_CONDICOES,
  [ROTA_CONDICAO_NOVA]: NOVA_CONDICAO,
  [ROTA_CONDICAO]: EDITAR_CONDICAO,
  ...Object.fromEntries(TABELAS_OFICIAIS_TELA.map((t) => [t.rota, t.lista])),
};

/** Páginas do menu do cadastros que o shell registra a partir deste adaptador. Só leitura: `cadastros.ver`. */
export const PAGINAS_CADASTROS_OUTROS: readonly (PaginaBase & { foraDoRodape?: boolean })[] = [
  { menu: 'Estoque', titulo: 'Estoque', rota: ROTA_ESTOQUE, ver: 'cadastros.ver' },
  { menu: 'Tabelas de preço', titulo: 'Itens de preço', rota: ROTA_ITENS_PRECO, ver: 'cadastros.ver', ocultaNoMenu: true },
  { menu: 'Condições de pagamento', titulo: 'Condições de pagamento', rota: ROTA_CONDICOES, ver: 'cadastros.ver' },
  { menu: 'Condições de pagamento', titulo: 'Nova condição', rota: ROTA_CONDICAO_NOVA, ver: 'cadastros.condicao_pagamento.editar', ocultaNoMenu: true },
  { menu: 'Condições de pagamento', titulo: 'Condição de pagamento', rota: ROTA_CONDICAO, ver: 'cadastros.ver', ocultaNoMenu: true },
  ...TABELAS_OFICIAIS_TELA.map((t) => ({ menu: t.menu, titulo: t.titulo, rota: t.rota, ver: 'cadastros.ver' as const })),
];

/** Rotas que este adaptador assume; o shell tira do `PAGINAS` do módulo as repetidas. */
export const ROTAS_DO_ADAPTADOR: ReadonlySet<string> = new Set(PAGINAS_CADASTROS_OUTROS.map((p) => p.rota));
