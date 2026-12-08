import { redirect } from 'next/navigation';
import { filtrosDaUrl } from '@macuxierp/platform-sdk/listas';
import type { Perfil } from '@macuxierp/platform-sdk';
import { API_TABELAS_PRECO, paginaTabelasPreco, valoresDaTabelaPreco } from '@macuxierp/cadastros/web';
import { NaoAutenticado, buscarRegistro, ehFalhaDeSessao } from '@/lib/api';
import { liberada, valoresDaCopia } from '@/lib/descritor/cadastro';
import { alvoDaUrl, urlDaJanela } from '@/lib/descritor/janela';
import { opcoesComUsados } from '@/lib/descritor/opcoes-servidor';
import { lerOrigem } from '@/lib/descritor/origem';
import type { TelaListaBase } from '@/lib/descritor/tipos';
import { urlProxima } from '@/lib/listas-url';
import { ROTA_SENHA } from '@/lib/troca-pendente';
import { JanelaCadastro, RegistroNaoEncontrado } from '@/components/descritor/janela-cadastro';
import { carregarDadosItensPreco } from './itens-preco';
import { JanelaTabelaPreco } from './janela-tabela-preco';

const PERMISSAO = 'cadastros.preco.editar' as const;

/**
 * Janela da lista de Tabelas de preço (ERP-UI-01 e ERP-UI-02):
 * - `?novo=1` e `?novo=1&de=<id>`: abre criação em popup grande com aba "Itens de preço" sinalizada como "Disponível depois de salvar".
 * - `?editar=<id>`: abre edição em popup grande com as abas "Dados cadastrais" e "Itens de preço" sobre a lista filtrada.
 */
export async function JanelaDaTabelaPreco({
  tela,
  rota,
  busca,
  perfil,
  acesso,
}: {
  tela: TelaListaBase;
  rota: string;
  busca: URLSearchParams;
  perfil: Perfil;
  acesso: string;
}) {
  if (!liberada(perfil, PERMISSAO)) return null;
  const alvo = alvoDaUrl(busca);
  if (!alvo) return null;

  const filtros = filtrosDaUrl(tela.pagina, busca);
  const urlDaLista = urlDaJanela(rota, filtros);

  try {
    if ('novo' in alvo) {
      const [filiais, origem] = await Promise.all([
        opcoesComUsados('/v1/cadastros/filiais', [], acesso, perfil),
        alvo.de
          ? lerOrigem(alvo.de, (id) => `${API_TABELAS_PRECO}/${encodeURIComponent(id)}`, paginaTabelasPreco.item, acesso)
          : Promise.resolve(null),
      ]);
      const copia = origem ? valoresDaCopia(valoresDaTabelaPreco(origem), []) : undefined;
      return (
        <JanelaTabelaPreco
          key={alvo.de ? `de-${alvo.de}` : 'nova'}
          {...(copia ? { copia } : {})}
          itensIniciais={[]}
          filiais={filiais.opcoes}
          produtos={[]}
          metadadosProdutos={[]}
          falhou={{ filiais: filiais.falhou, produtos: false }}
          perfil={perfil}
          rotaLista={rota}
          urlDaLista={urlDaLista}
          filtrosAtivos={filtros}
        />
      );
    }

    const tabela = await buscarRegistro(
      `/v1/cadastros/tabelas-preco/${encodeURIComponent(alvo.editar)}`,
      paginaTabelasPreco.item,
      acesso,
      'tabela de preço',
    );
    if (tabela === null) {
      return (
        <JanelaCadastro titulo="Editar tabela de preço" tamanho="grande" urlDaLista={urlDaLista} salvo="Tabela de preço salva.">
          <RegistroNaoEncontrado />
        </JanelaCadastro>
      );
    }

    const dadosItens = await carregarDadosItensPreco(tabela.id, acesso, perfil, { todasPaginas: true });
    return (
      <JanelaTabelaPreco
        key={tabela.id}
        tabela={{ id: tabela.id, valores: valoresDaTabelaPreco(tabela), original: tabela }}
        itensIniciais={dadosItens.iniciais}
        filiais={dadosItens.filiais}
        produtos={dadosItens.produtos}
        metadadosProdutos={dadosItens.metadadosProdutos}
        falhou={dadosItens.falhou}
        proximaPaginaItens={urlProxima(`${rota}/${tabela.id}`, {}, dadosItens.proximoCursor)}
        perfil={perfil}
        rotaLista={rota}
        urlDaLista={urlDaLista}
        filtrosAtivos={filtros}
      />
    );
  } catch (e) {
    if (ehFalhaDeSessao(e)) redirect(e instanceof NaoAutenticado ? '/sessao/renovar' : ROTA_SENHA);
    return null;
  }
}
