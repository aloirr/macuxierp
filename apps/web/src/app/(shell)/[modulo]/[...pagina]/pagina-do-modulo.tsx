import { janelaDoLink } from '@/lib/descritor/janela';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { MANIFESTOS } from '@/lib/manifestos';
import { hrefsDoMenu } from '@/lib/grupos-menu';
import { montarMenu, resolverPagina } from '@/lib/menu';
import { paginasDoMenu } from '@/lib/paginas';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';
import { telaDaRota } from '@/lib/telas';
import { TelaGenerica } from '@/components/descritor/tela-generica';
import { JanelaDoCadastro } from '@/components/descritor/janela-do-cadastro';
import { Selo } from '@/components/descritor/ui-cliente';
import { paginaEditavel } from '@macuxierp/platform-sdk';
import { TelaIntegracaoFdv } from './tela-integracao-fdv';
import { PAGINAS_INTEGRACAO_FDV } from '@macuxierp/integracao-fdv/web';
import { ROTA_BANDEIRA } from '@/lib/telas/bandeira';
import { paraInterna, paraPublica, tituloBko } from '@/lib/rotas-bko';
import { AbasIntegracao } from '../../empresa/integracao/abas-integracao';
import { ROTA_AMBIENTE_FISCAL, ROTA_CERTIFICADO, ROTA_EMPRESA, ROTA_PERFIS, ROTA_USUARIOS } from '@/lib/telas/core';
import { JanelaDoUsuario } from '@/components/usuarios/janela-do-usuario';
import { RodapeUnico } from '@/components/descritor/rodape-da-pagina';
import { TEXTO_FONTE_CODIGOS_FISCAIS } from '@/lib/telas/cadastros-outros';
import { ROTA_ITENS_PRECO, rotaDaTabela } from '@/lib/telas/cadastros-outros/itens-preco';
import { ROTA_TABELA_PRECO, ROTA_TABELAS_PRECO } from '@macuxierp/cadastros/web';
import { TelaItensPreco } from '@/components/cadastros-outros/itens-preco';
import { JanelaDaTabelaPreco } from '@/components/cadastros-outros/janela-da-tabela-preco';
import { TelaAmbienteFiscal, TelaBandeira, TelaCertificados, TelaEmpresa, TelaPerfis } from './telas-quadro';
import { JanelaDaRegraFiscal, QualRegraVale, TelaRegraDetalhe, TelaRegraNova } from './tela-fiscal';
import { ROTA_REGRAS_FISCAIS, ROTA_REGRA, ROTA_REGRA_NOVA } from '@/lib/telas/fiscal';
import { ROTA_PEDIDO_DETALHE, ROTA_PEDIDOS } from '@/lib/telas/pedido';
import { JanelaDoPedido, JanelaEditarPedidoDetalhe } from '@/components/pedido/janela-do-pedido';

/** Páginas que têm componente próprio (não passam pelo renderizador genérico nem mostram "Disponível em breve"). */
const QUADROS: ReadonlySet<string> = new Set([ROTA_PERFIS, ROTA_EMPRESA, ROTA_CERTIFICADO, ROTA_AMBIENTE_FISCAL, ROTA_BANDEIRA, ROTA_ITENS_PRECO, ROTA_REGRA_NOVA, ROTA_REGRA]);

/** Título da aba do navegador: o mesmo da página (e do botão da seção), não o nome do item de menu. `rotaPublica` é a URL que o cliente vê. */
export async function metadataDaPagina(rotaPublica: string): Promise<Metadata> {
  const { eu } = await contexto();
  const interna = paraInterna(rotaPublica);
  const resolvida = resolverPagina(montarMenu(eu.modulos, MANIFESTOS, eu.usuario.perfil), interna, eu.usuario.perfil);
  const titulo = (resolvida?.pagina && tituloBko(resolvida.pagina.rota)) ?? resolvida?.pagina?.titulo ?? resolvida?.rotulo;
  return titulo ? { title: titulo } : {};
}

/**
 * Espaço das telas dos módulos. A rota vem das páginas que o módulo declara (mesma fonte do menu), com `:id` para o detalhe.
 * `rotaPublica` é o caminho pedido: `/pedido/pedidos` ou, nas telas de Empresa e Acesso (T-0152), `/acesso/usuarios` (`lib/rotas-bko`).
 * Módulo não licenciado, sem o perfil ou página desconhecida: 404. Página com descritor de tela (`lib/telas`) usa o renderizador genérico.
 */
export async function PaginaDoModulo({ rotaPublica, searchParams }: { rotaPublica: string; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { eu } = await contexto();
  const perfil = eu.usuario.perfil;
  const menu = montarMenu(eu.modulos, MANIFESTOS, perfil);
  // `rota` é a URL (links, filtros, recarga); `interna` é a rota do módulo (menu, descritor, API).
  const rota = rotaPublica;
  const interna = paraInterna(rota);
  const resolvida = resolverPagina(menu, interna, perfil);
  if (!resolvida) notFound();
  const declarada = resolvida.pagina;
  // A rota antiga dos itens de preço só leva à página da tabela, onde a grade vive (T-0155).
  if (declarada?.rota === ROTA_ITENS_PRECO && resolvida.params?.id) redirect(paraPublica(rotaDaTabela(resolvida.params.id)));
  const tela = declarada ? telaDaRota(declarada.rota) : undefined;
  const busca = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === 'string') busca.set(k, v);
  const destino = declarada && paginaEditavel(declarada, perfil)
    ? janelaDoLink(paraPublica(declarada.rota), resolvida.params?.id, busca)
    : undefined;
  if (destino) redirect(destino);
  // Páginas visíveis do mesmo item de menu (ex.: as telas da Empresa, no core): o menu leva à primeira; as demais abrem por estas seções.
  const secoes = declarada ? paginasDoMenu(declarada.modulo, declarada.menu, perfil) : [];
  const monitor = PAGINAS_INTEGRACAO_FDV.find((p) => p.tipo === 'monitor');
  const titulo = (declarada && tituloBko(declarada.rota)) ?? declarada?.titulo ?? resolvida.rotulo;
  // RD-2389: se a 1ª seção tem o nome do próprio item de menu, a aba só repetiria o menu e o h1; as demais seções viram links no rodapé da página principal.
  const principalRepete = secoes.length > 1 && secoes[0]?.titulo === declarada?.menu;
  // T-0147 / P2: página que já é item próprio do menu lateral ou declara `foraDoRodape` não repete link no rodapé da página principal.
  const itensNoMenu = hrefsDoMenu(menu, perfil);
  const outrasSecoes = principalRepete && declarada?.rota === secoes[0]?.rota
    ? secoes.slice(1).filter((p) => !p.foraDoRodape && !itensNoMenu.has(paraPublica(p.rota))).map((p) => ({ rota: paraPublica(p.rota), titulo: p.titulo }))
    : [];
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value ?? '';
  return (
    <>
      {/* No detalhe, o h1 é o título do registro (ex.: "Nota 12/1"), desenhado pelo DetalheGenerico: um h1 só por página. */}
      {tela?.tipo !== 'detalhe' && <h1>{titulo}{tela?.tipo === 'formulario' && declarada && !paginaEditavel(declarada, perfil) && <> <Selo selo={{ texto: 'Somente leitura', tom: 'neutro' }} /></>}</h1>}
      {declarada?.menu === 'Tabelas oficiais' && declarada.modulo === 'cadastros' && <p className="apoio">{TEXTO_FONTE_CODIGOS_FISCAIS}</p>}
      {secoes.length > 1 && !principalRepete && (
        <nav className="abas-texto" aria-label="Seções">
          {secoes.map((p) => <Link key={p.rota} href={paraPublica(p.rota)} aria-current={p.rota === declarada?.rota || (declarada?.ocultaNoMenu && p.rota === secoes[0]?.rota) ? 'page' : undefined}>{p.titulo}</Link>)}
        </nav>
      )}
      {declarada?.aviso && <p className="faixa-aviso" role="status">{declarada.aviso}</p>}
      {/* Empresa > Integração (T-0152): duas abas, `?aba=api|conector`. O conteúdo vem da T-0145a (API e Conector); até lá o Conector mostra o monitor do FDV e a API, o ponto de encaixe. */}
      {monitor && declarada?.rota === monitor.rota && <AbasIntegracao rota={rota} ativa={busca.get('aba')} conector={<TelaIntegracaoFdv acesso={acesso} fuso={eu.empresa.fuso} perfil={perfil} />} />}
      {/* Tabela de preço (T-0155, TST-0005): a grade dos itens fica na própria página, abaixo do cabeçalho; as duas partes dividem a barra do rodapé. */}
      {tela && declarada && (declarada.rota === ROTA_TABELA_PRECO && resolvida.params?.id ? (
        <RodapeUnico>
          <TelaGenerica somenteLeitura={tela.tipo === 'formulario' && !paginaEditavel(declarada, perfil)} outrasSecoes={outrasSecoes} titulo={titulo} tela={tela} rotaDaPagina={declarada.rota} rota={rota} params={resolvida.params ?? {}} busca={busca} perfil={perfil} acesso={acesso} fuso={eu.empresa.fuso} />
          <TelaItensPreco id={resolvida.params.id} rota={rota} busca={busca} perfil={perfil} acesso={acesso} />
        </RodapeUnico>
      ) : (
        <TelaGenerica somenteLeitura={tela.tipo === 'formulario' && !paginaEditavel(declarada, perfil)} outrasSecoes={outrasSecoes} titulo={titulo} tela={tela} rotaDaPagina={declarada.rota} rota={rota} params={resolvida.params ?? {}} busca={busca} perfil={perfil} acesso={acesso} fuso={eu.empresa.fuso} />
      ))}
      {/* Janela do cadastro (T-0147): `?editar=<id>` e `?novo=1` abrem o formulário sobre a lista (só onde a lista declara `cadastro.janela`). */}
      {tela?.tipo === 'lista' && <JanelaDoCadastro tela={tela} menu={menu} rota={rota} busca={busca} perfil={perfil} acesso={acesso} fuso={eu.empresa.fuso} />}
      {/* Usuários (T-0151): janela em abas (Dados cadastrais e Carteira) por `?editar=`/`?novo=1` e "Transferir carteira" por `?transferir=<id>`. */}
      {tela?.tipo === 'lista' && declarada?.rota === ROTA_USUARIOS && <JanelaDoUsuario tela={tela} rota={rota} busca={busca} perfil={perfil} acesso={acesso} fuso={eu.empresa.fuso} />}
      {/* Tabelas de preço (ERP-UI-01/02): janela em abas ("Dados cadastrais" e "Itens de preço") sobre a lista filtrada. */}
      {tela?.tipo === 'lista' && declarada?.rota === ROTA_TABELAS_PRECO && <JanelaDaTabelaPreco tela={tela} rota={rota} busca={busca} perfil={perfil} acesso={acesso} />}
      {/* Regras fiscais (ERP-UI-03): janela em abas sobre a lista filtrada de regras fiscais. */}
      {tela?.tipo === 'lista' && declarada?.rota === ROTA_REGRAS_FISCAIS && <JanelaDaRegraFiscal tela={tela} rota={rota} busca={busca} perfil={perfil} acesso={acesso} />}
      {/* Pedidos (ERP-UI-04): janela sobre a lista filtrada e janela de edição sobre o detalhe do pedido. */}
      {tela?.tipo === 'lista' && declarada?.rota === ROTA_PEDIDOS && <JanelaDoPedido tela={tela} rota={rota} busca={busca} perfil={perfil} acesso={acesso} />}
      {tela?.tipo === 'detalhe' && declarada?.rota === ROTA_PEDIDO_DETALHE && resolvida.params?.id && <JanelaEditarPedidoDetalhe id={resolvida.params.id} rota={rota} busca={busca} perfil={perfil} acesso={acesso} />}
      {/* Telas com componente próprio (T-0088, T-0125, P2): perfis editáveis, empresa/ambiente fiscal (só leitura) e bandeira da NF-e simulada. */}
      {declarada?.rota === ROTA_PERFIS && <TelaPerfis acesso={acesso} perfil={perfil} abrirNovo={busca.get('novo') === '1'} />}
      {declarada?.rota === ROTA_EMPRESA && <TelaEmpresa acesso={acesso} perfil={perfil} criada={busca.get('criada') === '1'} />}
      {declarada?.rota === ROTA_CERTIFICADO && <TelaCertificados acesso={acesso} perfil={perfil} fuso={eu.empresa.fuso} />}
      {declarada?.rota === ROTA_AMBIENTE_FISCAL && <TelaAmbienteFiscal acesso={acesso} perfil={perfil} />}
      {declarada?.rota === ROTA_BANDEIRA && <TelaBandeira acesso={acesso} perfil={perfil} rota={rota} rotaDaPagina={declarada.rota} />}
      {/* Fiscal (T-0127): "qual regra vale" abaixo da lista; nova regra e regra aberta têm formulário próprio, com a barra única no rodapé. */}
      {declarada?.rota === ROTA_REGRAS_FISCAIS && <QualRegraVale acesso={acesso} rota={rota} busca={busca} />}
      {declarada?.rota === ROTA_REGRA_NOVA && <TelaRegraNova perfil={perfil} acesso={acesso} de={busca.get('de')} />}
      {declarada?.rota === ROTA_REGRA && <TelaRegraDetalhe acesso={acesso} perfil={perfil} id={resolvida.params?.id ?? ''} />}
      {outrasSecoes.length > 0 && tela?.tipo !== 'lista' && <div className="barra-acoes">{outrasSecoes.map((p) => <Link key={p.rota} className="mx-botao-secundario" href={p.rota}>{p.titulo}</Link>)}</div>}
      {!tela && !declarada?.aviso && declarada?.rota !== monitor?.rota && !QUADROS.has(declarada?.rota ?? '') && <p className="apoio">Disponível em breve.</p>}
    </>
  );
}

