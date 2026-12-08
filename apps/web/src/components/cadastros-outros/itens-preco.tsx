import { notFound } from 'next/navigation';
import { z } from 'zod';
import { apiItensPreco } from '@macuxierp/cadastros/web';
import { PrecoItemLista } from '@macuxierp/cadastros/contracts';
import type { Perfil } from '@macuxierp/platform-sdk';
import { ApiIndisponivel, buscarRegistro, getValidado } from '@/lib/api';
import { falhaDaTela } from '@/lib/falha-tela';
import { buscarPagina } from '@/lib/listas';
import { opcoesComUsados } from '@/lib/descritor/opcoes-servidor';
import type { Opcao } from '@/lib/descritor/fontes';
import { urlProxima } from '@/lib/listas-url';
import { UUID_COMPLETO } from '@/lib/uuid';
import {
  expandirLinhasComCaixaMaster,
  linhaDoItem,
  type MetadadoProdutoPreco,
} from '@/lib/telas/cadastros-outros/itens-preco';
import { GradeItensPreco } from './grade-itens-preco';

const Tabela = z.object({ nome: z.string() }).passthrough();
const ProdutoMetaLista = z.object({
  itens: z.array(
    z.object({
      id: z.string(),
      codigo: z.string().optional(),
      descricao: z.string().optional(),
      unidade_comercial: z.string().optional(),
      caixa_master_unidade: z.string().nullable().optional(),
      caixa_master_quantidade: z.number().nullable().optional(),
    }).passthrough(),
  ),
});
const LIMITE = '100';

const MAX_PAGINAS_JANELA = 5;
const FATIA_PRODUTOS = 100;

export interface DadosItensPreco {
  readonly iniciais: readonly ReturnType<typeof linhaDoItem>[];
  readonly filiais: readonly Opcao[];
  readonly produtos: readonly Opcao[];
  readonly metadadosProdutos: readonly MetadadoProdutoPreco[];
  readonly falhou: { filiais: boolean; produtos: boolean };
  readonly proximoCursor: string | null;
}

/**
 * Carrega itens, filiais e metadados de produtos de uma tabela de preço.
 * Com `todasPaginas: true` (janela de edição, ERP-UI-02), agrega até 500 itens para busca/paginação instantânea em memória.
 */
export async function carregarDadosItensPreco(
  id: string,
  acesso: string,
  perfil: Perfil,
  opcoes?: { cursor?: string | null; todasPaginas?: boolean },
): Promise<DadosItensPreco> {
  const itensAcumulados: z.infer<typeof PrecoItemLista>[] = [];
  let cursorAtual: string | null = opcoes?.cursor ?? null;
  const maxPaginas = opcoes?.todasPaginas ? MAX_PAGINAS_JANELA : 1;
  let proximoCursor: string | null = null;

  for (let p = 0; p < maxPaginas; p++) {
    const pagina = await buscarPagina(apiItensPreco(id), { limite: LIMITE, ...(cursorAtual ? { cursor: cursorAtual } : {}) }, PrecoItemLista, acesso);
    itensAcumulados.push(...pagina.itens);
    proximoCursor = pagina.proximo_cursor;
    if (!proximoCursor) break;
    cursorAtual = proximoCursor;
  }

  const produtoIds = [...new Set(itensAcumulados.map((l) => l.produto_id))];
  const filialIds = [...new Set(itensAcumulados.map((l) => l.filial_id))];

  let produtosFalhou = false;
  const metadados: MetadadoProdutoPreco[] = [];
  const produtosOpcoes: Opcao[] = [];

  const fatias: string[][] = [];
  for (let i = 0; i < produtoIds.length; i += FATIA_PRODUTOS) {
    fatias.push(produtoIds.slice(i, i + FATIA_PRODUTOS));
  }

  const [filiais] = await Promise.all([
    opcoesComUsados('/v1/cadastros/filiais', filialIds, acesso, perfil),
    ...fatias.map((ids) =>
      getValidado(`/v1/cadastros/produtos?ids=${encodeURIComponent(ids.join(','))}`, ProdutoMetaLista, acesso, 'produtos')
        .then((res) => {
          for (const p of res.itens) {
            const codigo = p.codigo ?? '';
            const descricao = p.descricao ?? '';
            metadados.push({
              id: p.id,
              codigo,
              descricao,
              unidade_comercial: (p.unidade_comercial ?? 'UN').toUpperCase(),
              caixa_master_unidade: p.caixa_master_unidade ? p.caixa_master_unidade.toUpperCase() : null,
              caixa_master_quantidade: typeof p.caixa_master_quantidade === 'number' ? p.caixa_master_quantidade : null,
            });
            produtosOpcoes.push({
              valor: p.id,
              rotulo: codigo && descricao ? `${codigo} · ${descricao}` : (descricao || codigo),
              partes: { codigo, nome: descricao, documento: '' },
            });
          }
        })
        .catch((e: unknown) => {
          if (e instanceof ApiIndisponivel) { produtosFalhou = true; return; }
          throw e;
        }),
    ),
  ]);

  const metaPorId = new Map(metadados.map((m) => [m.id, m]));
  const salvas = itensAcumulados.map((i) => linhaDoItem(i, metaPorId.get(i.produto_id)));
  const iniciais = expandirLinhasComCaixaMaster(salvas, metaPorId);

  return {
    iniciais,
    filiais: filiais.opcoes,
    produtos: produtosOpcoes,
    metadadosProdutos: metadados,
    falhou: { filiais: filiais.falhou, produtos: produtosFalhou },
    proximoCursor,
  };
}

/** Itens da tabela de preço: lê a página de itens (cursor no servidor), filiais e metadados de unidade/Caixa Master dos produtos. */
export async function TelaItensPreco({ id, rota, busca, perfil, acesso }: { id: string; rota: string; busca: URLSearchParams; perfil: Perfil; acesso: string }) {
  if (!UUID_COMPLETO.test(id)) notFound();
  try {
    const cursor = busca.get('cursor');
    // A tabela vem primeiro: tabela que não existe é 404 (página não encontrada), e a API também responde 404 nos itens dela.
    const tabela = await buscarRegistro(`/v1/cadastros/tabelas-preco/${id}`, Tabela, acesso, 'tabela de preço');
    if (tabela === null) notFound();
    const dados = await carregarDadosItensPreco(id, acesso, perfil, { cursor });

    return (
      <>
        <h2>Itens de preço</h2>
        <GradeItensPreco
          key={dados.iniciais.map((l) => `${l.chave}:${l.unidade}:${l.preco_centavos}:${l.desconto_maximo_bp}`).join('|')}
          tabelaId={id}
          iniciais={dados.iniciais}
          filiais={dados.filiais}
          produtos={dados.produtos}
          metadadosProdutos={dados.metadadosProdutos}
          falhou={dados.falhou}
          perfil={perfil}
          rota={rota}
          proxima={urlProxima(rota, {}, dados.proximoCursor)}
        />
      </>
    );
  } catch (e) {
    return falhaDaTela(e);
  }
}
