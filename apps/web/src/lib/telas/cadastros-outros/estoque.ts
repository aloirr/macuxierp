/**
 * Estoque no BKO (T-0123, v0.3.32): saldo por filial e produto, só leitura (RN-CAD-07; o movimento entra pelo POST /estoque/movimentos,
 * que não tem tela nesta versão). Filial e produto saem como nome nas colunas pelo mesmo seletor dos filtros; a busca e a paginação por
 * cursor são do servidor. Nenhuma regra de negócio aqui. Sem dado pessoal.
 */
import { API_ESTOQUE, ROTA_ESTOQUE, paginaEstoque as paginaDoModulo } from '@macuxierp/cadastros/web';
import { formatarQuantidade } from '@macuxierp/platform-sdk/formatar';
import type { TelaLista } from '../../descritor/tipos';

export { API_ESTOQUE, ROTA_ESTOQUE };

/** A página é a do módulo (API, filtros, colunas); no BKO o saldo não tem CSV nesta versão. */
export const paginaEstoque = { ...paginaDoModulo, csv: false as const };

export const LISTA_ESTOQUE: TelaLista = {
  tipo: 'lista',
  pagina: paginaEstoque as unknown as TelaLista['pagina'],
  // Um filtro só de texto: a API busca em código e descrição do produto e em razão social e nome fantasia da filial (sql.ts, estoque.listar).
  rotuloBusca: 'Buscar produto ou filial',
  colunasBusca: 6,
  filtrosTela: [
    { chave: 'filial_id', rotulo: 'Filial', tipo: 'cadastro', fonte: '/v1/cadastros/filiais', colunas: 6 },
    // Sem campo na tela: a busca cobre o produto. O filtro fica só para a coluna Produto mostrar o nome (nunca o UUID) e para o link por `produto_id`.
    { chave: 'produto_id', rotulo: 'Produto', tipo: 'cadastro', fonte: '/v1/cadastros/produtos', oculto: true },
  ],
  colunas: () => paginaEstoque.colunas.map((c) => ({ id: c.id, rotulo: c.titulo, ...(c.id === 'quantidade' ? { tipo: 'numero' as const } : {}) })),
  linha: (item) => ({
    filial_id: String(item.filial_id ?? ''), produto_id: String(item.produto_id ?? ''),
    quantidade: typeof item.quantidade === 'number' ? formatarQuantidade(item.quantidade) : '',
  }),
};
