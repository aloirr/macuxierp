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

/** Itens da tabela de preço: lê a página de itens (cursor no servidor), filiais e metadados de unidade/Caixa Master dos produtos. */
export async function TelaItensPreco({ id, rota, busca, perfil, acesso }: { id: string; rota: string; busca: URLSearchParams; perfil: Perfil; acesso: string }) {
  if (!UUID_COMPLETO.test(id)) notFound();
  try {
    const cursor = busca.get('cursor');
    // A tabela vem primeiro: tabela que não existe é 404 (página não encontrada), e a API também responde 404 nos itens dela.
    const tabela = await buscarRegistro(`/v1/cadastros/tabelas-preco/${id}`, Tabela, acesso, 'tabela de preço');
    if (tabela === null) notFound();
    const pagina = await buscarPagina(apiItensPreco(id), { limite: LIMITE, ...(cursor ? { cursor } : {}) }, PrecoItemLista, acesso);
    const produtoIds = [...new Set(pagina.itens.map((l) => l.produto_id))];
    const filialIds = [...new Set(pagina.itens.map((l) => l.filial_id))];

    let produtosFalhou = false;
    const metadados: MetadadoProdutoPreco[] = [];
    const produtosOpcoes: Opcao[] = [];

    const [filiais] = await Promise.all([
      opcoesComUsados('/v1/cadastros/filiais', filialIds, acesso, perfil),
      produtoIds.length > 0
        ? getValidado(`/v1/cadastros/produtos?ids=${encodeURIComponent(produtoIds.join(','))}`, ProdutoMetaLista, acesso, 'produtos')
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
            })
        : Promise.resolve(),
    ]);

    const metaPorId = new Map(metadados.map((m) => [m.id, m]));
    const salvas = pagina.itens.map((i) => linhaDoItem(i, metaPorId.get(i.produto_id)));
    const iniciais = expandirLinhasComCaixaMaster(salvas, metaPorId);

    return (
      <>
        <h2>Itens de preço</h2>
        <GradeItensPreco
          key={iniciais.map((l) => `${l.chave}:${l.unidade}:${l.preco_centavos}:${l.desconto_maximo_bp}`).join('|')}
          tabelaId={id}
          iniciais={iniciais}
          filiais={filiais.opcoes}
          produtos={produtosOpcoes}
          metadadosProdutos={metadados}
          falhou={{ filiais: filiais.falhou, produtos: produtosFalhou }}
          perfil={perfil}
          rota={rota}
          proxima={urlProxima(rota, {}, pagina.proximo_cursor)}
        />
      </>
    );
  } catch (e) {
    return falhaDaTela(e);
  }
}
