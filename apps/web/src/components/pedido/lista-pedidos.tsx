import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Perfil } from '@macuxierp/platform-sdk';
import { filtrosDaUrl } from '@macuxierp/platform-sdk/listas';
import { FILTROS_LISTA, acoesDoPedido, linhaDaLista, ordenarPorRotulo, type ItemListaPedido } from '@macuxierp/pedido/web';
import { buscarPagina } from '@/lib/listas';
import { z } from 'zod';
import { NaoAutenticado, SemPermissao, buscarRegistro, ehFalhaDeSessao, textoSemPermissao } from '@/lib/api';
import { temAcessoAoModulo } from '@/lib/acesso-modulo';
import { acoesDoMenuDaLinha } from '@/lib/telas/pedido';
import { ROTA_SENHA } from '@/lib/troca-pendente';
import { opcoesDaFonte } from '@/lib/descritor/opcoes-servidor';
import { filtrosParaApi, textoTodos } from '@/lib/descritor/lista';
import { liberada } from '@/lib/descritor/cadastro';
import { urlDaJanela } from '@/lib/descritor/janela';
import { urlDaLista, urlProxima } from '@/lib/listas-url';
import type { TelaListaPropria } from '@/lib/descritor/tipos';
import { codigoDe, mapaDe, nomeDaCondicao, nomeDaFilial, nomeDoVendedor, registrosPorIds, type RegistroDoCadastro } from '@/lib/pedido-refs';
import { TEXTO_SEM_PERMISSAO, TEXTO_VAZIO, TEXTO_VAZIO_COM_FILTRO } from '@/lib/telas/comum';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { FiltrosLista } from '@/components/descritor/filtros-lista';
import { AvisoCadastroSalvo } from '@/components/descritor/janela-cadastro';
import { TabelaPedidos, type LinhaDaTabela } from './tabela-pedidos';
import './pedido.css';

const CADASTROS = '/v1/cadastros';

const texto = (r: RegistroDoCadastro | undefined, k: string): string => (r && typeof r[k] === 'string' ? (r[k] as string) : '');

/**
 * Lista de pedidos do BKO (T-0158 / ERP-UI-04): filtros De, Até, Filial, Situação e Vendedor numa linha de 12 colunas, a `TabelaFixa` de 18 colunas
 * e "+ Novo pedido" na barra do rodapé abrindo a janela sobre a lista filtrada. Filial, vendedor, cliente e condição vêm por id das listas do cadastros.
 */
export async function ListaPedidos({ tela, rota, rotaDaPagina, busca, perfil, acesso, fuso }: { tela: TelaListaPropria; rota: string; rotaDaPagina: string; busca: URLSearchParams; perfil: Perfil; acesso: string; fuso: string }) {
  const filtros = filtrosDaUrl(tela.pagina, busca);
  let dados;
  try {
    const pagina = await buscarPagina(tela.pagina.api, filtrosParaApi(tela.filtrosTela, filtros, fuso), tela.pagina.item, acesso);
    const itens = pagina.itens as unknown as ItemListaPedido[];
    const [filiais, vendedores, clientes, condicoes, opcFilial, opcVendedor] = await Promise.all([
      registrosPorIds(`${CADASTROS}/filiais`, itens.map((p) => p.filial_id), acesso),
      registrosPorIds(`${CADASTROS}/vendedores`, itens.flatMap((p) => (p.vendedor_id ? [p.vendedor_id] : [])), acesso),
      registrosPorIds(`${CADASTROS}/clientes`, itens.map((p) => p.cliente_id), acesso),
      registrosPorIds(`${CADASTROS}/condicoes-pagamento`, itens.flatMap((p) => (p.condicao_pagamento_id ? [p.condicao_pagamento_id] : [])), acesso),
      opcoesDaFonte(`${CADASTROS}/filiais`, acesso, perfil),
      opcoesDaFonte(`${CADASTROS}/vendedores`, acesso, perfil),
    ]);
    dados = { pagina, itens, filiais, vendedores, clientes, condicoes, opcFilial, opcVendedor };
  } catch (e) {
    if (ehFalhaDeSessao(e)) redirect(e instanceof NaoAutenticado ? '/sessao/renovar' : ROTA_SENHA);
    if (e instanceof SemPermissao) return <p className="erro" role="alert">{textoSemPermissao(e, TEXTO_SEM_PERMISSAO)}</p>;
    throw e;
  }
  const { pagina, itens } = dados;
  const ref = {
    filiais: mapaDe(dados.filiais, nomeDaFilial),
    vendedores: Object.fromEntries([...dados.vendedores].map(([id, r]) => [id, { codigo: codigoDe(r), nome: nomeDoVendedor(r) }])),
    // O cliente não tem campo de código no cadastro: vale o código externo (external_id), o mesmo do FDV.
    clientes: Object.fromEntries([...dados.clientes].map(([id, r]) => [id, { codigo: texto(r, 'external_id') }])),
    condicoes: mapaDe(dados.condicoes, nomeDaCondicao),
  };
  const novo = tela.novo && liberada(perfil, tela.novo.criar) ? tela.novo : null;
  // Faturar só com o faturamento licenciado e permitido; o catálogo de motivos só é lido quando alguma linha pode ser cancelada (a mesma regra do detalhe).
  const podeVerFaturamento = await temAcessoAoModulo('faturamento', 'faturamento.ver');
  const algumaCancela = itens.some((p) => acoesDoPedido(perfil, { status: p.status, origem: p.origem, pendencias: [] }).cancelar);
  let catalogoDeMotivos: unknown;
  if (algumaCancela) {
    try {
      catalogoDeMotivos = await buscarRegistro('/v1/pedido/motivos', z.unknown(), acesso, 'motivos');
    } catch (e) {
      if (ehFalhaDeSessao(e)) redirect(e instanceof NaoAutenticado ? '/sessao/renovar' : ROTA_SENHA);
      catalogoDeMotivos = undefined; // sem catálogo, "Cancelar pedido" aparece desabilitado (como no detalhe)
    }
  }
  const linhas: LinhaDaTabela[] = itens.map((p) => {
    const l = linhaDaLista(p, ref, fuso);
    const editarBase = tela.acaoDaLinha?.acao(p as unknown as Record<string, unknown>, perfil) ?? null;
    const editar = editarBase ? { ...editarBase, rota: urlDaJanela(rota, filtros, { editar: p.id }) } : null;
    return {
      id: l.id,
      celulas: l.celulas,
      selos: l.selos,
      acoes: [
        ...(editar ? [editar] : []),
        ...acoesDoMenuDaLinha(
          { id: p.id, status: p.status, origem: p.origem },
          perfil,
          { duplicar: Boolean(novo), faturar: podeVerFaturamento, catalogo: catalogoDeMotivos, rotaDuplicar: urlDaJanela(rota, filtros, { novo: true, de: p.id }) },
        ),
      ],
      destino: `/pedido/pedidos/${p.id}`,
      rotulo: `Abrir pedido ${l.celulas.numero ?? ''}`.trim(),
    };
  });
  const opcoes = (chave: string): readonly { valor: string; rotulo: string }[] =>
    ordenarPorRotulo(chave === 'filial_id' ? dados.opcFilial : chave === 'vendedor_id' ? dados.opcVendedor : (FILTROS_LISTA.find((f) => f.chave === chave)?.opcoes ?? []));
  const filtrada = Object.keys(filtros).some((k) => k !== 'cursor' && k !== 'limite');
  const proxima = urlProxima(rota, filtros, pagina.proximo_cursor);
  const rotaDoNovo = novo ? urlDaJanela(rota, filtros, { novo: true }) : '';
  return (
    <section>
      <FiltrosLista rota={rota}>
        {FILTROS_LISTA.map((f) => (
          <label key={f.chave} className={`campo filtro-col-${f.colunas * 2}${f.chave === 'vendedor_id' ? ' filtro-cheia' : ' filtro-meia'}`}>
            <span>{f.rotulo}</span>
            {f.tipo === 'data' ? <input type="date" lang="pt-BR" name={f.chave} defaultValue={filtros[f.chave] ?? ''} /> : (
              <select name={f.chave} defaultValue={filtros[f.chave] ?? ''}>
                <option value="">{textoTodos(f.rotulo)}</option>
                {opcoes(f.chave).map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
              </select>
            )}
          </label>
        ))}
        <button className="mx-botao filtros-enviar" type="submit">Filtrar</button>
        {filtrada && <Link className="filtros-limpar" href={urlDaLista(rota, filtros.limite ? { limite: filtros.limite } : {})}>Limpar filtros</Link>}
      </FiltrosLista>
      <div className="cartao-tabela">
        <TabelaPedidos linhas={linhas} rota={rota} rotaDaPagina={rotaDaPagina} textoVazio={filtrada ? TEXTO_VAZIO_COM_FILTRO : TEXTO_VAZIO} />
      </div>
      <AvisoCadastroSalvo />
      <div className="barra-acoes barra-rodape-lista">
        {novo && <Link className="mx-botao botao-novo-pedido" href={rotaDoNovo}>+ {novo.rotulo}</Link>}
        <BotaoAtualizar />
        {proxima && <nav className="paginacao" aria-label="Paginação"><Link className="mx-botao-secundario" href={proxima}>Próxima página</Link></nav>}
      </div>
    </section>
  );
}
