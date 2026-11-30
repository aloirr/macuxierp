import { notFound } from 'next/navigation';
import { z } from 'zod';
import { apiItensPreco } from '@macuxierp/cadastros/web';
import { PrecoItemLista } from '@macuxierp/cadastros/contracts';
import type { Perfil } from '@macuxierp/platform-sdk';
import { buscarRegistro } from '@/lib/api';
import { falhaDaTela } from '@/lib/falha-tela';
import { buscarPagina } from '@/lib/listas';
import { opcoesDoMapa } from '@/lib/descritor/busca';
import { opcoesComUsados, rotulosPorIds } from '@/lib/descritor/opcoes-servidor';
import { urlProxima } from '@/lib/listas-url';
import { UUID_COMPLETO } from '@/lib/uuid';
import { linhaDoItem, rotaDaTabela } from '@/lib/telas/cadastros-outros/itens-preco';
import { GradeItensPreco } from './grade-itens-preco';

const Tabela = z.object({ nome: z.string() }).passthrough();
const LIMITE = '100';

/** Itens da tabela de preço: lê a página de itens (cursor no servidor), os nomes de filial e produto e entrega a grade editável. */
export async function TelaItensPreco({ id, rota, busca, perfil, acesso }: { id: string; rota: string; busca: URLSearchParams; perfil: Perfil; acesso: string }) {
  if (!UUID_COMPLETO.test(id)) notFound();
  try {
    const cursor = busca.get('cursor');
    // A tabela vem primeiro: tabela que não existe é 404 (página não encontrada), e a API também responde 404 nos itens dela.
    const tabela = await buscarRegistro(`/v1/cadastros/tabelas-preco/${id}`, Tabela, acesso, 'tabela de preço');
    if (tabela === null) notFound();
    const pagina = await buscarPagina(apiItensPreco(id), { limite: LIMITE, ...(cursor ? { cursor } : {}) }, PrecoItemLista, acesso);
    const iniciais = pagina.itens.map(linhaDoItem);
    // Cada linha mostra o nome do próprio produto (T-0150): só os produtos da página, por id; a base tem milhares e a escolha é por busca.
    // Filial é lista curta (até 200) e só completa o que a página usa.
    const [filiais, produtos] = await Promise.all([
      opcoesComUsados('/v1/cadastros/filiais', iniciais.map((l) => l.filial_id), acesso, perfil),
      rotulosPorIds('/v1/cadastros/produtos', iniciais.map((l) => l.produto_id), acesso, perfil),
    ]);
    return (
      <>
        <p className="apoio">{tabela.nome}: preço por filial e produto. Salvar envia só o que foi alterado ou incluído.</p>
        <GradeItensPreco
          key={iniciais.map((l) => `${l.chave}:${l.preco_centavos}:${l.desconto_maximo_bp}`).join('|')}
          tabelaId={id} iniciais={iniciais} filiais={filiais.opcoes} produtos={opcoesDoMapa(produtos.rotulos)} falhou={{ filiais: filiais.falhou, produtos: produtos.falhou }} perfil={perfil} rota={rota}
          voltar={rotaDaTabela(id)} proxima={urlProxima(rota, {}, pagina.proximo_cursor)}
        />
      </>
    );
  } catch (e) {
    return falhaDaTela(e);
  }
}
