import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Perfil } from '@macuxierp/platform-sdk';
import { buscarPagina } from '@/lib/listas';
import type { Opcao } from '@/lib/descritor/fontes';
import { NaoAutenticado, SemPermissao, ehFalhaDeSessao, textoSemPermissao } from '@/lib/api';
import { fonteComBusca, mapaDeOpcoes, rotuloDoValor } from '@/lib/descritor/busca';
import { completarComIds, opcoesDaFonte } from '@/lib/descritor/opcoes-servidor';
import { ROTA_SENHA } from '@/lib/troca-pendente';
import { filtrosDaUrl } from '@macuxierp/platform-sdk/listas';
import { SUFIXO_CODIGO, SUFIXO_DOCUMENTO, celulasDeCadastro, colunasDosFiltros, expandirColunasDeCadastro, filtrosParaApi, mapaDePartes, rotuloDaCelula, textoTodos } from '@/lib/descritor/lista';
import { urlDaLista, urlProxima } from '@/lib/listas-url';
import type { AcaoVista, FiltroTela, TelaLista } from '@/lib/descritor/tipos';
import { acoesDoCadastro, liberada, ROTULO_NOVO } from '@/lib/descritor/cadastro';
import { urlDaJanela, type AlvoDaJanela } from '@/lib/descritor/janela';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { AcoesDetalhe } from './acoes-detalhe';
import { AvisoCadastroSalvo } from './janela-cadastro';
import { TabelaVista } from './ui-cliente';
import { FiltrosLista } from './filtros-lista';
import { FiltroBusca } from './filtro-busca';
import { ordenarLinhas, ordenarPorRotulo } from '@/lib/ordem';
import { TEXTO_SEM_PERMISSAO, TEXTO_VAZIO, TEXTO_VAZIO_COM_FILTRO } from '@/lib/telas/comum';

/** Opções do filtro: lista curta (até 200) para selos pequenos; fonte com busca (produto, cliente) não carrega lista, o campo busca no servidor (T-0150). */
async function opcoesDoFiltro(f: FiltroTela, acesso: string, perfil: Perfil): Promise<readonly Opcao[]> {
  if (f.tipo === 'selecao') return ordenarPorRotulo(f.opcoes ?? []);
  if (f.tipo !== 'cadastro' || !f.fonte || fonteComBusca(f.fonte)) return [];
  return opcoesDaFonte(f.fonte, acesso, perfil);
}

/**
 * Completa o filtro de cadastro com o que a tela usa e a lista curta não traz: os registros das linhas da página e o valor filtrado, por id.
 * Assim a célula e o filtro mostram o nome, nunca o UUID; o que a API não devolve (apagado) vira "<Cadastro> removido".
 */
async function opcoesDaTela(f: FiltroTela, base: readonly Opcao[], itens: readonly unknown[], valor: string | undefined, acesso: string, perfil: Perfil): Promise<{ opcoes: readonly Opcao[]; falhou: boolean }> {
  if (f.tipo !== 'cadastro' || !f.fonte) return { opcoes: base, falhou: false };
  const usados = [...itens.map((l) => (l as Record<string, unknown>)[f.chave]).filter((v): v is string => typeof v === 'string'), ...(valor ? [valor] : [])];
  return completarComIds(f.fonte, base, usados, acesso, perfil);
}

/**
 * Ações da linha: as do módulo (`acaoDaLinha`) e, no padrão de cadastro (T-0147), "Editar" como principal e o menu "Ações ▾" com
 * Duplicar e Excluir por último. Com `cadastro`, o Editar é a principal; a principal do módulo, se houver, vai ao menu.
 */
function acoesDaLinha(tela: TelaLista, item: Record<string, unknown>, perfil: Perfil, janela: (alvo: AlvoDaJanela) => string): { acao?: AcaoVista | undefined; maisAcoes?: readonly AcaoVista[] } {
  const modulo = tela.acaoDaLinha ? { acao: tela.acaoDaLinha.acao(item, perfil) ?? undefined, mais: tela.acaoDaLinha.maisAcoes?.(item, perfil) ?? [] } : undefined;
  if (!tela.cadastro) return modulo ? { acao: modulo.acao, maisAcoes: modulo.mais } : {};
  const { principal, menu } = acoesDoCadastro(tela.cadastro, item, perfil, janela);
  // O Editar do cadastro é a principal; sem ele (ex.: usuários, em diálogo) vale a principal do módulo. As outras do módulo vêm antes do menu padrão.
  const deModulo = modulo ? [...(principal && modulo.acao ? [modulo.acao] : []), ...modulo.mais] : [];
  return { acao: principal ?? modulo?.acao, maisAcoes: [...deModulo, ...menu] };
}

/** Lista genérica a partir do descritor: filtros na URL (formulário GET que funciona sem JS; com JS se aplica ao mudar, RD-2382), tabela densa, paginação por cursor e CSV. */
export async function ListaGenerica({ tela, rota, rotaDaPagina, busca, perfil, acesso, fuso, outrasSecoes = [] }: { outrasSecoes?: readonly { rota: string; titulo: string }[]; tela: TelaLista; rota: string; rotaDaPagina: string; busca: URLSearchParams; perfil: Perfil; acesso: string; fuso: string }) {
  const filtros = filtrosDaUrl(tela.pagina, busca);
  const todasColunas = tela.colunas(perfil, fuso);
  let resultado;
  try {
    const [pagina, base] = await Promise.all([
      buscarPagina(tela.pagina.api, filtrosParaApi(tela.filtrosTela, filtros, fuso), tela.pagina.item, acesso),
      Promise.all(tela.filtrosTela.map((f) => opcoesDoFiltro(f, acesso, perfil))),
    ]);
    const completas = await Promise.all(tela.filtrosTela.map((f, i) => opcoesDaTela(f, base[i] ?? [], pagina.itens, filtros[f.chave], acesso, perfil)));
    resultado = [pagina, completas] as const;
  } catch (e) {
    // A lista renderiza fora do try da TelaGenerica: sessão vencida ou senha provisória resolvem aqui, como lá.
    if (ehFalhaDeSessao(e)) redirect(e instanceof NaoAutenticado ? '/sessao/renovar' : ROTA_SENHA);
    // 403 da API (ex.: usuários e auditoria só do administrador, RN-CORE-09): mensagem fixa em vez da tela de erro.
    if (e instanceof SemPermissao) return <p className="erro" role="alert">{textoSemPermissao(e, TEXTO_SEM_PERMISSAO)}</p>;
    throw e;
  }
  const [pagina, completas] = resultado;
  const opcoes = completas.map((c) => c.opcoes);
  // RD-2383: coluna sem nenhum valor nem selo nas linhas (ex.: pendências, selo) não ocupa lugar; sem linhas, todas ficam.
  const textos = pagina.itens.map((l) => ({ t: tela.linha(l as Record<string, unknown>, fuso), s: tela.selos?.(l as Record<string, unknown>, fuso) }));
  const colunas = textos.length === 0 ? todasColunas : todasColunas.filter((c) => textos.some((x) => (x.t[c.id] ?? '') !== '' || (x.s?.[c.id]?.length ?? 0) > 0));
  const largura = colunasDosFiltros([...(tela.pagina.busca ? [{ tipo: 'busca' as const, ...(tela.colunasBusca ? { colunas: tela.colunasBusca } : {}) }] : []), ...tela.filtrosTela.filter((f) => !f.oculto).map((f) => ({ tipo: f.tipo, chave: f.chave, ...(f.colunas ? { colunas: f.colunas } : {}) }))]);
  const col = (n: number) => `campo filtro-col-${largura[n] ?? 4}`;
  const rotulos = new Map(tela.filtrosTela.flatMap((f, i) => (f.tipo === 'cadastro' ? [[f.chave, mapaDeOpcoes(opcoes[i] ?? [])] as const] : [])));
  /** Filtro de cadastro por chave: a coluna de mesmo id mostra o nome do cadastro (UUID sem nome vira "removido", nunca o UUID). */
  const cadastros = new Map(tela.filtrosTela.flatMap((f, i) => (f.tipo === 'cadastro' && f.fonte ? [[f.chave, { fonte: f.fonte, falhou: completas[i]?.falhou ?? false }] as const] : [])));
  // T-0157: cada campo do cadastro numa coluna própria (Código | nome | CNPJ/CPF), nunca "código · descrição" numa célula só.
  const partes = new Map(tela.filtrosTela.flatMap((f, i) => (f.tipo === 'cadastro' ? [[f.chave, mapaDePartes(completas[i]?.opcoes ?? [])] as const] : [])));
  const comDocumento = new Set([...cadastros.keys()].filter((id) => pagina.itens.some((l) => partes.get(id)?.get(String((l as Record<string, unknown>)[id] ?? ''))?.documento)));
  const colunasDaTabela = expandirColunasDeCadastro(colunas, cadastros, comDocumento);
  /** Só filtro real acende o link "Limpar filtros" ao lado dos filtros: cursor e limite são paginação. */
  const filtrada = Object.keys(filtros).some((k) => k !== 'cursor' && k !== 'limite');
  const aoLimpar = urlDaLista(rota, filtros.limite ? { limite: filtros.limite } : {});
  const declarado = tela.pagina.vazio;
  const textoVazio = declarado ? (filtrada ? declarado.comFiltro : declarado.semFiltro) : filtrada ? TEXTO_VAZIO_COM_FILTRO : TEXTO_VAZIO;
  // TST-0013: as tabelas abrem por Nome ou Descrição; pedidos e notas, por data (a mais nova primeiro).
  const itens = ordenarLinhas(tela.pagina.id, pagina.itens, todasColunas.map((c) => c.id), (l, c) => tela.linha(l as Record<string, unknown>, fuso)[c] ?? '', (l) => l as Record<string, unknown>);
  const proxima = urlProxima(rota, filtros, pagina.proximo_cursor);
  const acaoBarra = tela.acaoDaBarra?.acao(perfil) ?? null;
  const iFilial = tela.filtrosTela.findIndex((f) => f.chave === 'filial_id');
  const barra = acaoBarra && acaoBarra.entrada === 'faixa' ? { ...acaoBarra, filiais: iFilial >= 0 ? (opcoes[iFilial] ?? []) : [] } : acaoBarra;
  const novo = tela.novo && liberada(perfil, tela.novo.criar) ? tela.novo : null;
  // T-0147: toda tela de cadastro tem o botão "+ Novo" (o nome da tela fica no título; o nome longo vira o nome acessível).
  const ehCadastro = tela.cadastro !== undefined;
  // Janela (T-0147): com `cadastro.janela`, Editar, Duplicar e "+ Novo" levam à própria lista com `?editar=`/`?novo=1`, filtros preservados.
  const naJanela = tela.cadastro?.janela !== undefined;
  const daJanela = (alvo: AlvoDaJanela) => urlDaJanela(rota, filtros, alvo);
  const rotaDoNovo = novo ? (naJanela ? daJanela({ novo: true }) : novo.rota) : '';
  const csv = tela.pagina.csv ? `/exportar-csv?${new URLSearchParams({ rota, ...filtros }).toString()}` : null;
  return (
    <section>
      <FiltrosLista rota={rota}>
        {tela.pagina.busca && (
          <label className={col(0)}><span>Buscar</span><input type="search" name="busca" defaultValue={filtros.busca ?? ''} maxLength={80} {...(tela.rotuloBusca ? { placeholder: tela.rotuloBusca } : {})} /></label>
        )}
        {tela.filtrosTela.map((f, i) => f.oculto ? null : (
          <label key={f.chave} className={col(tela.filtrosTela.slice(0, i).filter((x) => !x.oculto).length + (tela.pagina.busca ? 1 : 0))}>
            <span>{f.rotulo}</span>
            {f.tipo === 'texto' && <input name={f.chave} defaultValue={filtros[f.chave] ?? ''} maxLength={80} />}
            {f.tipo === 'data' && <input type="date" lang="pt-BR" name={f.chave} defaultValue={filtros[f.chave] ?? ''} />}
            {f.tipo === 'cadastro' && f.fonte && fonteComBusca(f.fonte) && (
              <FiltroBusca nome={f.chave} fonte={f.fonte} rotulo={f.rotulo} valorInicial={filtros[f.chave] ?? ''} rotuloInicial={rotuloDoValor(f.fonte, filtros[f.chave] ?? '', rotulos.get(f.chave) ?? new Map(), cadastros.get(f.chave)?.falhou)} />
            )}
            {(f.tipo === 'selecao' || (f.tipo === 'cadastro' && !(f.fonte && fonteComBusca(f.fonte)))) && (
              <select name={f.chave} defaultValue={filtros[f.chave] ?? ''}>
                <option value="">{f.vazio ?? textoTodos(f.rotulo)}</option>
                {(opcoes[i] ?? []).map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
              </select>
            )}
          </label>
        ))}
        {/* Sem JS não há aplicar ao mudar: o botão só aparece nesse caso (globals.css, `scripting: none`). */}
        <button className="mx-botao filtros-enviar" type="submit">Filtrar</button>
        {filtrada && <Link className="filtros-limpar" href={aoLimpar}>Limpar filtros</Link>}
      </FiltrosLista>
      <div className="cartao-tabela" data-lista={rotaDaPagina}>
      <TabelaVista
        colunas={colunasDaTabela.map((c) => ({ id: c.id, rotulo: c.rotulo, ...(c.tipo ? { tipo: c.tipo } : {}), ...(c.largura ? { largura: c.largura } : {}) }))}
        vazio={textoVazio}
        acoes={tela.acaoDaLinha || tela.cadastro ? { rota, rotaDaPagina } : undefined}
        linhas={itens.map((l, i) => {
          const item = l as Record<string, unknown>;
          const texto = tela.linha(item, fuso);
          const selos = tela.selos?.(item, fuso);
          const nome = tela.nomeDoRegistro?.(item);
          return {
            ...(selos ? { selos } : {}),
            chave: typeof item.id === 'string' ? item.id : String(i),
            celulas: Object.fromEntries(colunas.flatMap((c) => {
              const cad = cadastros.get(c.id);
              if (!cad) return [[c.id, rotuloDaCelula(texto[c.id] ?? '', rotulos.get(c.id))]];
              const x = celulasDeCadastro(cad.fonte, texto[c.id] ?? '', rotulos.get(c.id), partes.get(c.id), cad.falhou);
              return [[c.id + SUFIXO_CODIGO, x.codigo], [c.id, x.nome], [c.id + SUFIXO_DOCUMENTO, x.documento]];
            })),
            ...acoesDaLinha(tela, item, perfil, daJanela),
            ...(nome ? { nomeMenu: nome } : {}),
            ...(tela.rotaDaLinha
              ? {
                  destino: naJanela && typeof item.id === 'string' && liberada(perfil, tela.cadastro?.permissoes.editar)
                    ? daJanela({ editar: item.id })
                    : tela.rotaDaLinha(item),
                  rotulo: tela.rotuloDaLinha?.(item) ?? 'Abrir',
                }
              : {}),
          };
        })}
      />
      </div>
      {naJanela && <AvisoCadastroSalvo />}
      {/* RD-2381: uma barra só, no rodapé da página, com as ações da lista, Atualizar e a paginação juntas. */}
      <div className="barra-acoes barra-rodape-lista">
        {novo && <Link className="mx-botao" href={rotaDoNovo}>{ehCadastro ? ROTULO_NOVO : novo.rotulo}</Link>}
        <BotaoAtualizar />
        {csv && <a className="mx-botao-secundario" href={csv}>Exportar CSV</a>}
        {outrasSecoes.map((o) => <Link key={o.rota} className="mx-botao-secundario" href={o.rota}>{o.titulo}</Link>)}
        {barra && <AcoesDetalhe acoes={[barra]} rota={rota} rotaDaPagina={rotaDaPagina} origem="barra" compacta />}
        {proxima && <nav className="paginacao" aria-label="Paginação"><Link className="mx-botao-secundario" href={proxima}>Próxima página</Link></nav>}
      </div>
    </section>
  );
}
