import { redirect } from 'next/navigation';
import { filtrosDaUrl } from '@macuxierp/platform-sdk/listas';
import type { Perfil } from '@macuxierp/platform-sdk';
import { Pedido } from '@macuxierp/pedido/contracts';
import { acoesDoPedido } from '@macuxierp/pedido/web';
import { NaoAutenticado, buscarRegistro, ehFalhaDeSessao } from '@/lib/api';
import { liberada } from '@/lib/descritor/cadastro';
import { alvoDaUrl, urlDaJanela } from '@/lib/descritor/janela';
import type { TelaListaBase } from '@/lib/descritor/tipos';
import { ROTA_SENHA } from '@/lib/troca-pendente';
import { JanelaCadastro, RegistroNaoEncontrado } from '@/components/descritor/janela-cadastro';
import { FormularioPedido } from './formulario-pedido';
import { carregarOpcoesPedido, inicialDaCopia, inicialDoPedido } from './novo-pedido';

const PERMISSAO_LANCAR = 'pedido.pedido.lancar' as const;
const ROTA_NOVO = '/pedido/pedidos/novo';
const ROTA_EDITAR = '/pedido/pedidos/:id/editar';

/**
 * Janela de pedido sobre a lista `/pedido/pedidos` (ERP-UI-04):
 * - `?novo=1` e `?novo=1&de=<id>`: abre criação/duplicação em `Dialogo tamanho="grande"` preservando os filtros ativos da lista.
 * - `?editar=<id>`: abre edição (`PUT /v1/pedido/pedidos/:id` com `If-Match`) somente quando o perfil pode editar e o pedido
 *   é `origem === 'bko' && status === 'em_analise'` (`acoesDoPedido().editar`).
 */
export async function JanelaDoPedido({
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
  if (!liberada(perfil, PERMISSAO_LANCAR)) return null;
  const alvo = alvoDaUrl(busca);
  if (!alvo) return null;

  const filtros = filtrosDaUrl(tela.pagina, busca);
  const urlDaLista = urlDaJanela(rota, filtros);

  try {
    if ('novo' in alvo) {
      const [opcoes, inicial] = await Promise.all([
        carregarOpcoesPedido(acesso, perfil),
        inicialDaCopia(alvo.de, acesso),
      ]);
      return (
        <JanelaCadastro titulo="Novo pedido" tamanho="grande" urlDaLista={urlDaLista} salvo="Pedido lançado.">
          <FormularioPedido
            key={alvo.de ? `de-${alvo.de}` : 'novo'}
            {...(inicial ? { inicial } : {})}
            rota={ROTA_NOVO}
            filiais={opcoes.filiais}
            vendedores={opcoes.vendedores}
            condicoes={opcoes.condicoes}
            tabelas={opcoes.tabelas}
            fretePadrao={opcoes.frete}
            filtrosAtivos={filtros}
          />
        </JanelaCadastro>
      );
    }

    const [pedido, opcoes] = await Promise.all([
      buscarRegistro(`/v1/pedido/pedidos/${encodeURIComponent(alvo.editar)}`, Pedido, acesso, 'pedido'),
      carregarOpcoesPedido(acesso, perfil),
    ]);
    if (pedido === null) {
      return (
        <JanelaCadastro titulo="Editar pedido" tamanho="grande" urlDaLista={urlDaLista} salvo="Pedido salvo.">
          <RegistroNaoEncontrado />
        </JanelaCadastro>
      );
    }
    if (!acoesDoPedido(perfil, { status: pedido.status, origem: pedido.origem, pendencias: pedido.pendencias }).editar) {
      return null;
    }
    const numero = pedido.numero_exibicao ?? String(pedido.numero);
    return (
      <JanelaCadastro titulo={`Editar pedido · ${numero}`} tamanho="grande" urlDaLista={urlDaLista} salvo="Pedido salvo.">
        <FormularioPedido
          key={`${pedido.id}-${pedido.updated_at}`}
          inicial={inicialDoPedido(pedido)}
          edicao={{ id: pedido.id, versao: pedido.updated_at }}
          rota={ROTA_EDITAR}
          filiais={opcoes.filiais}
          vendedores={opcoes.vendedores}
          condicoes={opcoes.condicoes}
          tabelas={opcoes.tabelas}
          fretePadrao={opcoes.frete}
          filtrosAtivos={filtros}
        />
      </JanelaCadastro>
    );
  } catch (e) {
    if (ehFalhaDeSessao(e)) redirect(e instanceof NaoAutenticado ? '/sessao/renovar' : ROTA_SENHA);
    return null;
  }
}

/**
 * Janela de edição de pedido sobre a tela de detalhe `/pedido/pedidos/:id` (ERP-UI-04):
 * acionada por `?editar=<id>` ou `?editar=1` mantendo o detalhe montado ao fundo.
 */
export async function JanelaEditarPedidoDetalhe({
  id,
  rota,
  busca,
  perfil,
  acesso,
}: {
  id: string;
  rota: string;
  busca: URLSearchParams;
  perfil: Perfil;
  acesso: string;
}) {
  if (!liberada(perfil, PERMISSAO_LANCAR)) return null;
  const param = busca.get('editar');
  if (param !== id && param !== '1') return null;

  try {
    const [pedido, opcoes] = await Promise.all([
      buscarRegistro(`/v1/pedido/pedidos/${encodeURIComponent(id)}`, Pedido, acesso, 'pedido'),
      carregarOpcoesPedido(acesso, perfil),
    ]);
    if (pedido === null) {
      return (
        <JanelaCadastro titulo="Editar pedido" tamanho="grande" urlDaLista={rota} salvo="Pedido salvo.">
          <RegistroNaoEncontrado />
        </JanelaCadastro>
      );
    }
    if (!acoesDoPedido(perfil, { status: pedido.status, origem: pedido.origem, pendencias: pedido.pendencias }).editar) {
      return null;
    }
    const numero = pedido.numero_exibicao ?? String(pedido.numero);
    return (
      <JanelaCadastro titulo={`Editar pedido · ${numero}`} tamanho="grande" urlDaLista={rota} salvo="Pedido salvo.">
        <FormularioPedido
          key={`${pedido.id}-${pedido.updated_at}`}
          inicial={inicialDoPedido(pedido)}
          edicao={{ id: pedido.id, versao: pedido.updated_at }}
          rota={ROTA_EDITAR}
          filiais={opcoes.filiais}
          vendedores={opcoes.vendedores}
          condicoes={opcoes.condicoes}
          tabelas={opcoes.tabelas}
          fretePadrao={opcoes.frete}
        />
      </JanelaCadastro>
    );
  } catch (e) {
    if (ehFalhaDeSessao(e)) redirect(e instanceof NaoAutenticado ? '/sessao/renovar' : ROTA_SENHA);
    return null;
  }
}
