import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Perfil } from '@macuxierp/platform-sdk';
import { filtrosDaUrl } from '@macuxierp/platform-sdk/listas';
import { buscarPagina } from '@/lib/listas';
import { NaoAutenticado, SemPermissao, ehFalhaDeSessao, textoSemPermissao } from '@/lib/api';
import { completarComIds, opcoesDaFonte } from '@/lib/descritor/opcoes-servidor';
import { fonteComBusca, mapaDeOpcoes } from '@/lib/descritor/busca';
import { colunasDosFiltros, filtrosParaApi, textoTodos } from '@/lib/descritor/lista';
import { urlDaLista, urlProxima } from '@/lib/listas-url';
import type { FiltroTela, TelaLista } from '@/lib/descritor/tipos';
import { ROTA_SENHA } from '@/lib/troca-pendente';
import { ordenarLinhas, ordenarPorRotulo } from '@/lib/ordem';
import { TEXTO_SEM_PERMISSAO, TEXTO_VAZIO, TEXTO_VAZIO_COM_FILTRO } from '@/lib/telas/comum';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { AcoesDetalhe } from '@/components/descritor/acoes-detalhe';
import { FiltrosLista } from '@/components/descritor/filtros-lista';
import { TabelaNotasExpansivel, type LinhaNotaTabela } from './tabela-notas-expansivel';
import './notas-fiscais.css';

export type PeriodoNotas = '90' | '180' | 'todas';

/** Calcula a data civil (AAAA-MM-DD) de `diasAtras` dias antes de `referencia` no fuso do tenant (Manaus). */
export function dataRetroativaCivil(diasAtras: number, fuso: string, referencia: Date = new Date()): string {
  const alvo = new Date(referencia.getTime() - diasAtras * 24 * 60 * 60 * 1000);
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: fuso,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(alvo);
  const v = (t: string) => partes.find((p) => p.type === t)?.value ?? '01';
  return `${v('year')}-${v('month')}-${v('day')}`;
}

export function periodoAtivoNotas(de: string | undefined, ate: string | undefined, fuso: string, referencia: Date = new Date()): PeriodoNotas {
  if (!de && !ate) return 'todas';
  if (!ate && de === dataRetroativaCivil(90, fuso, referencia)) return '90';
  if (!ate && de === dataRetroativaCivil(180, fuso, referencia)) return '180';
  return 'todas';
}

function urlDoPeriodo(rota: string, filtros: Readonly<Record<string, string>>, periodo: PeriodoNotas, fuso: string, referencia: Date): string {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(filtros)) {
    if (k === 'de' || k === 'ate' || k === 'cursor') continue;
    base[k] = v;
  }
  if (periodo === '90') base.de = dataRetroativaCivil(90, fuso, referencia);
  if (periodo === '180') base.de = dataRetroativaCivil(180, fuso, referencia);
  return urlDaLista(rota, base);
}

async function opcoesDoFiltro(f: FiltroTela, acesso: string, perfil: Perfil) {
  if (f.tipo === 'selecao') return ordenarPorRotulo(f.opcoes ?? []);
  if (f.tipo !== 'cadastro' || !f.fonte || fonteComBusca(f.fonte)) return [];
  return opcoesDaFonte(f.fonte, acesso, perfil);
}

/**
 * Lista de Notas Fiscais (T-0222, simulação aprovada 02):
 * - Mantém filtro segmentado obrigatório `90 dias | 180 dias | Todas` (decisão explícita do Alexandre);
 * - Mantém filtros oficiais (Situação, Ambiente, Filial, Série, Número, De, Até);
 * - Expande linha da NF-e exibindo a subtabela `nota_itens`;
 * - Barra única de ações no rodapé (Inutilizar números, Exportar CSV, Próxima página).
 */
export async function ListaNotasFiscais({
  tela,
  rota,
  rotaDaPagina,
  busca,
  perfil,
  acesso,
  fuso,
  agora = new Date(),
}: {
  tela: TelaLista;
  rota: string;
  rotaDaPagina: string;
  busca: URLSearchParams;
  perfil: Perfil;
  acesso: string;
  fuso: string;
  agora?: Date;
}) {
  const filtros = filtrosDaUrl(tela.pagina, busca);
  const todasColunas = tela.colunas(perfil, fuso);
  let resultado;
  try {
    const [pagina, base] = await Promise.all([
      buscarPagina('/v1/faturamento/notas', filtrosParaApi(tela.filtrosTela, filtros, fuso), tela.pagina.item, acesso),
      Promise.all(tela.filtrosTela.map((f) => opcoesDoFiltro(f, acesso, perfil))),
    ]);
    const completas = await Promise.all(
      tela.filtrosTela.map((f, i) => {
        if (f.tipo !== 'cadastro' || !f.fonte) return Promise.resolve({ opcoes: base[i] ?? [], falhou: false });
        const usados = [
          ...pagina.itens.map((l) => (l as Record<string, unknown>)[f.chave]).filter((v): v is string => typeof v === 'string'),
          ...(filtros[f.chave] ? [filtros[f.chave]!] : []),
        ];
        return completarComIds(f.fonte, base[i] ?? [], usados, acesso, perfil);
      }),
    );
    resultado = [pagina, completas] as const;
  } catch (e) {
    if (ehFalhaDeSessao(e)) redirect(e instanceof NaoAutenticado ? '/sessao/renovar' : ROTA_SENHA);
    if (e instanceof SemPermissao) return <p className="erro" role="alert">{textoSemPermissao(e, TEXTO_SEM_PERMISSAO)}</p>;
    throw e;
  }

  const [pagina, completas] = resultado;
  const opcoes = completas.map((c) => c.opcoes);
  const rotulos = new Map(tela.filtrosTela.flatMap((f, i) => (f.tipo === 'cadastro' ? [[f.chave, mapaDeOpcoes(opcoes[i] ?? [])] as const] : [])));
  const largura = colunasDosFiltros(tela.filtrosTela.filter((f) => !f.oculto).map((f) => ({ tipo: f.tipo, chave: f.chave, ...(f.colunas ? { colunas: f.colunas } : {}) })));
  const col = (n: number) => `campo filtro-col-${largura[n] ?? 4}`;

  const filtrada = Object.keys(filtros).some((k) => k !== 'cursor' && k !== 'limite');
  const aoLimpar = urlDaLista(rota, filtros.limite ? { limite: filtros.limite } : {});
  const itensOrdenados = ordenarLinhas(
    tela.pagina.id,
    pagina.itens,
    todasColunas.map((c) => c.id),
    (l, c) => tela.linha(l as Record<string, unknown>, fuso)[c] ?? '',
    (l) => l as Record<string, unknown>,
  );

  const linhas: LinhaNotaTabela[] = itensOrdenados.map((item) => {
    const rec = item as Record<string, unknown>;
    const id = String(rec.id);
    const celulasBase = tela.linha(rec, fuso);
    const celulas: Record<string, string> = { ...celulasBase };
    for (const [chave, mapa] of rotulos) {
      const bruto = rec[chave];
      if (typeof bruto === 'string' && mapa.has(bruto)) celulas[chave] = mapa.get(bruto) ?? celulas[chave] ?? '';
    }
    const selos = tela.selos?.(rec, fuso);
    const rotuloNota = tela.rotuloDaLinha?.(rec) ?? `NF-e ${celulas.numero ?? id}`;
    return {
      id,
      numeroRotulo: rotuloNota,
      destino: tela.rotaDaLinha?.(rec) ?? `${rota}/${id}`,
      celulas,
      ...(selos ? { selos } : {}),
    };
  });

  const ativo = periodoAtivoNotas(filtros.de, filtros.ate, fuso, agora);
  const proxima = urlProxima(rota, filtros, pagina.proximo_cursor);
  const acaoBarra = tela.acaoDaBarra?.acao(perfil) ?? null;
  const iFilial = tela.filtrosTela.findIndex((f) => f.chave === 'filial_id');
  const barra = acaoBarra && acaoBarra.entrada === 'faixa' ? { ...acaoBarra, filiais: iFilial >= 0 ? (opcoes[iFilial] ?? []) : [] } : acaoBarra;
  const csv = tela.pagina.csv ? `/exportar-csv?${new URLSearchParams({ rota, ...filtros }).toString()}` : null;
  const textoVazio = tela.pagina.vazio
    ? filtrada
      ? tela.pagina.vazio.comFiltro
      : tela.pagina.vazio.semFiltro
    : filtrada
      ? TEXTO_VAZIO_COM_FILTRO
      : TEXTO_VAZIO;

  return (
    <section>
      <div className="notas-barra-periodo">
        <div className="filtro-segmentado" role="tablist" aria-label="Período das notas fiscais">
          {(
            [
              ['90', '90 dias'],
              ['180', '180 dias'],
              ['todas', 'Todas'],
            ] as const
          ).map(([idPeriodo, rotulo]) => (
            <Link
              key={idPeriodo}
              href={urlDoPeriodo(rota, filtros, idPeriodo, fuso, agora)}
              role="tab"
              aria-selected={ativo === idPeriodo}
              className={`filtro-segmentado-op${ativo === idPeriodo ? ' ativo' : ''}`}
            >
              {rotulo}
            </Link>
          ))}
        </div>
      </div>

      <FiltrosLista rota={rota}>
        {tela.filtrosTela.map((f, i) =>
          f.oculto ? null : (
            <label key={f.chave} className={col(i)}>
              <span>{f.rotulo}</span>
              {f.tipo === 'texto' && <input name={f.chave} defaultValue={filtros[f.chave] ?? ''} maxLength={80} />}
              {f.tipo === 'data' && <input type="date" lang="pt-BR" name={f.chave} defaultValue={filtros[f.chave] ?? ''} />}
              {(f.tipo === 'selecao' || f.tipo === 'cadastro') && (
                <select name={f.chave} defaultValue={filtros[f.chave] ?? ''}>
                  <option value="">{f.vazio ?? textoTodos(f.rotulo)}</option>
                  {(opcoes[i] ?? []).map((o) => (
                    <option key={o.valor} value={o.valor}>
                      {o.rotulo}
                    </option>
                  ))}
                </select>
              )}
            </label>
          ),
        )}
        <button className="mx-botao filtros-enviar" type="submit">
          Filtrar
        </button>
        {filtrada && (
          <Link className="filtros-limpar" href={aoLimpar}>
            Limpar filtros
          </Link>
        )}
      </FiltrosLista>

      <div className="cartao-tabela">
        <TabelaNotasExpansivel colunas={todasColunas} linhas={linhas} vazio={textoVazio} />
      </div>

      <div className="barra-acoes barra-rodape-lista">
        {barra && <AcoesDetalhe acoes={[barra]} rota={rota} rotaDaPagina={rotaDaPagina} origem="barra" compacta />}
        <BotaoAtualizar />
        {csv && (
          <a className="mx-botao-secundario" href={csv}>
            Exportar CSV
          </a>
        )}
        {proxima && (
          <nav className="paginacao" aria-label="Paginação">
            <Link className="mx-botao-secundario" href={proxima}>
              Próxima página
            </Link>
          </nav>
        )}
      </div>
    </section>
  );
}
