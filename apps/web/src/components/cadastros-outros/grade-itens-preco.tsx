'use client';
/**
 * Grade editável dos itens da tabela de preço (Modelo 1 único, aprovado em 05/12/2026; ERP-UI-02):
 * - Colunas exatas: Código | Produto | Unidade | Qtd. na Emb. | Preço unitário | Ações (SEM coluna e SEM filtro "Origem do preço").
 * - Linhas da Caixa Master sem preço próprio salvo aparecem com preço calculado automaticamente (RN-CAD-24) e ação "Definir preço próprio" no MenuAcoes.
 * - Paginação fluida em memória (25 itens por página) com busca instantânea e filtro de filial para tabelas com +250 produtos.
 * - Uma única barra de ações no rodapé do bloco ou no rodapé da janela (botões embaixo e juntos).
 */
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type AcaoMenu, type ColunaTabela } from '@macuxierp/ui';
import type { Perfil } from '@macuxierp/platform-sdk';
import { apiItensPreco } from '@macuxierp/cadastros/web';
import type { Opcao, PartesDoRegistro } from '@/lib/descritor/fontes';
import { rotuloDoValor, mapaDeOpcoes } from '@/lib/descritor/busca';
import { mapaDePartes } from '@/lib/descritor/lista';
import { BotoesDoBloco } from '@/components/descritor/rodape-da-pagina';
import { SeletorBusca } from '@/components/descritor/seletor-busca';
import './grade-itens-preco.css';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { escrever } from '@/lib/acoes-cliente';
import {
  errosDaApiPorLinha,
  linhaVazia,
  lotePorLinha,
  type ErrosPorLinha,
  type LinhaPreco,
  type MetadadoProdutoPreco,
} from '@/lib/telas/cadastros-outros/itens-preco';
import { novaChave } from '@/lib/telas/comum';

type Campo = 'filial_id' | 'produto_id' | 'unidade' | 'preco_centavos' | 'desconto_maximo_bp';

const FONTE_PRODUTOS = '/v1/cadastros/produtos';
export const TAMANHO_PAGINA_ITENS_PRECO = 25;

function formatarQtdEmbalagem(qtd: number): string {
  return Number.isInteger(qtd) ? String(qtd) : qtd.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
}

/** Regra pura: há alteração pendente na grade quando alguma linha editável difere do estado original salvo. */
export function gradeItensAlterada(linhas: readonly LinhaPreco[], originais: readonly LinhaPreco[]): boolean {
  const porChave = new Map(originais.map((o) => [o.chave, o]));
  for (const l of linhas) {
    if (l.calculadaCaixaMaster) continue;
    const vazia = l.produto_id.trim() === '' && l.preco_centavos.trim() === '' && l.desconto_maximo_bp.trim() === '';
    if (vazia) continue;
    const o = porChave.get(l.chave);
    if (!o) return true;
    if (
      Boolean(o.calculadaCaixaMaster) !== Boolean(l.calculadaCaixaMaster)
      || o.filial_id.trim() !== l.filial_id.trim()
      || o.produto_id.trim() !== l.produto_id.trim()
      || o.unidade.trim() !== l.unidade.trim()
      || o.preco_centavos.trim() !== l.preco_centavos.trim()
      || o.desconto_maximo_bp.trim() !== l.desconto_maximo_bp.trim()
    ) return true;
  }
  return false;
}

export function GradeItensPreco({
  tabelaId,
  iniciais,
  filiais,
  produtos,
  metadadosProdutos = [],
  falhou = { filiais: false, produtos: false },
  perfil,
  proxima,
  rota,
  rodape,
  ativo = true,
  aoMudarAlterado,
  aoCancelar,
  aoSalvarComSucesso,
  tamanhoPagina = TAMANHO_PAGINA_ITENS_PRECO,
}: {
  tabelaId: string;
  iniciais: readonly LinhaPreco[];
  filiais: readonly Opcao[];
  produtos: readonly Opcao[];
  metadadosProdutos?: readonly MetadadoProdutoPreco[];
  falhou?: { filiais: boolean; produtos: boolean };
  perfil: Perfil;
  proxima: string | null;
  rota: string;
  /** Quando a grade roda dentro da janela de cadastro em abas: portal para o rodapé único da janela. */
  rodape?: HTMLElement | null;
  /** Controla se esta aba está ativa (só a aba ativa projeta os botões no rodapé da janela). */
  ativo?: boolean;
  /** Notifica o contêiner (janela) se há alterações não salvas na grade. */
  aoMudarAlterado?: (alterado: boolean) => void;
  /** Ação do botão Cancelar no rodapé da janela (passa por `pedirFechar`). */
  aoCancelar?: () => void;
  /** Callback após salvar itens com sucesso na API. */
  aoSalvarComSucesso?: (quantidade: number) => void;
  /** Quantidade de itens renderizados por página para manter fluidez com +250 produtos. */
  tamanhoPagina?: number;
}) {
  const router = useRouter();
  const [linhas, setLinhas] = useState<LinhaPreco[]>([...iniciais]);
  const [originais, setOriginais] = useState<readonly LinhaPreco[]>(() => [...iniciais]);
  const [buscaTexto, setBuscaTexto] = useState('');
  const [filialFiltro, setFilialFiltro] = useState<string>(filiais.length === 1 ? (filiais[0]?.valor ?? '') : '');
  const [paginaAtual, setPaginaAtual] = useState(1);
  const [erros, setErros] = useState<ErrosPorLinha>({});
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [ocupado, setOcupado] = useState(false);
  const chave = useRef<EstadoChave | null>(null);
  const contador = useRef(0);

  const [rotulosProduto, setRotulosProduto] = useState<ReadonlyMap<string, string>>(() => mapaDeOpcoes(produtos));
  const [partesProduto, setPartesProduto] = useState<ReadonlyMap<string, PartesDoRegistro>>(() => mapaDePartes(produtos));
  const metaPorId = useMemo(
    () => new Map(metadadosProdutos.map((m) => [m.id, m])),
    [metadadosProdutos],
  );

  const alterado = useMemo(() => gradeItensAlterada(linhas, originais), [linhas, originais]);
  useEffect(() => {
    aoMudarAlterado?.(alterado);
  }, [alterado, aoMudarAlterado]);

  const indicePorChave = useMemo(() => {
    const mapa = new Map<string, number>();
    linhas.forEach((l, i) => mapa.set(l.chave, i + 1));
    return mapa;
  }, [linhas]);

  const trocar = (k: string, campo: Campo, v: string) =>
    setLinhas((ls) =>
      ls.map((l) => {
        if (l.chave !== k) return l;
        if (campo === 'unidade') {
          const meta = metaPorId.get(l.produto_id);
          const un = v.trim().toUpperCase();
          const qtd =
            meta?.caixa_master_unidade && meta.caixa_master_unidade === un && meta.caixa_master_quantidade
              ? meta.caixa_master_quantidade
              : 1;
          return { ...l, unidade: un, quantidade_embalagem: qtd };
        }
        return { ...l, [campo]: v };
      }),
    );

  const filialPadrao = filialFiltro || filiais[0]?.valor || '';

  const linhasVisiveis = useMemo(() => {
    const termo = buscaTexto.trim().toLowerCase();
    return linhas.filter((l) => {
      if (filialFiltro && l.filial_id !== filialFiltro && !l.chave.startsWith('nova-')) return false;
      if (!termo) return true;
      if (l.chave.startsWith('nova-') && !l.produto_id) return true;
      const partes = partesProduto.get(l.produto_id);
      const rotulo = rotulosProduto.get(l.produto_id) ?? '';
      return (
        (partes?.codigo ?? '').toLowerCase().includes(termo)
        || (partes?.nome ?? '').toLowerCase().includes(termo)
        || rotulo.toLowerCase().includes(termo)
        || l.unidade.toLowerCase().includes(termo)
      );
    });
  }, [linhas, filialFiltro, buscaTexto, partesProduto, rotulosProduto]);

  const totalPaginas = Math.max(1, Math.ceil(linhasVisiveis.length / tamanhoPagina));
  const paginaSegura = Math.min(paginaAtual, totalPaginas);
  const inicioPagina = (paginaSegura - 1) * tamanhoPagina;
  const fimPagina = Math.min(linhasVisiveis.length, inicioPagina + tamanhoPagina);
  const linhasPagina = useMemo(
    () => linhasVisiveis.slice(inicioPagina, inicioPagina + tamanhoPagina),
    [linhasVisiveis, inicioPagina, tamanhoPagina],
  );

  const nova = () => {
    const novaLinha = linhaVazia(`nova-${++contador.current}`, filialPadrao);
    const proximoTotal = linhasVisiveis.length + 1;
    setLinhas((ls) => [...ls, novaLinha]);
    setPaginaAtual(Math.max(1, Math.ceil(proximoTotal / tamanhoPagina)));
  };
  const descartarNova = (k: string) => setLinhas((ls) => ls.filter((l) => l.chave !== k));
  const definirPrecoProprio = (k: string) =>
    setLinhas((ls) => ls.map((l) => (l.chave === k ? { ...l, calculadaCaixaMaster: false } : l)));

  async function salvar() {
    limpar();
    const lote = lotePorLinha(linhas, originais, perfil);
    setErros(lote.erros);
    if (lote.nada) return mostrar(resultadoErro('Nada foi alterado.'));
    if (!lote.corpo) return mostrar(resultadoErro('Corrija as linhas marcadas e salve de novo.'));
    setOcupado(true);
    const estado = chaveParaEnvio(chave.current ?? novoEstado(novaChave), lote.corpo, novaChave);
    chave.current = estado;
    const r = await escrever({ metodo: 'PUT', caminho: apiItensPreco(tabelaId), corpo: lote.corpo, idempotencia: estado.chave, recarregar: rota });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setOcupado(false);
    if (r.ok) {
      const qtd = lote.corpo.itens.length;
      setOriginais(linhas.map((l) => ({ ...l })));
      aoMudarAlterado?.(false);
      mostrar(resultadoSucesso(`${qtd} ${qtd === 1 ? 'item enviado' : 'itens enviados'}.`));
      chave.current = null;
      aoSalvarComSucesso?.(qtd);
      return router.refresh();
    }
    const { porLinha, geral } = errosDaApiPorLinha(r.campos, lote.chaves);
    setErros(porLinha);
    mostrar(resultadoErro(geral ?? r.mensagem));
  }

  const celulaErro = (l: LinhaPreco, campo: Campo | 'linha') => erros[l.chave]?.[campo];
  const erroDe = (l: LinhaPreco, c: Campo) => celulaErro(l, c) && <span className="erro-campo">{celulaErro(l, c)}</span>;

  const celulaProduto = (l: LinhaPreco) => {
    const idx = indicePorChave.get(l.chave) ?? 1;
    const nome = partesProduto.get(l.produto_id)?.nome || rotuloDoValor(FONTE_PRODUTOS, l.produto_id, rotulosProduto, falhou.produtos);
    if (l.calculadaCaixaMaster) {
      return <span className="grade-preco-produto-texto">{nome}</span>;
    }
    return (
      <div className="grade-preco-produto">
        <SeletorBusca
          fonte={FONTE_PRODUTOS}
          rotulo={`Produto, linha ${idx}`}
          valor={l.produto_id}
          rotuloDoValor={nome}
          textoEscolhido={(o) => o.partes?.nome || o.rotulo}
          aoEscolher={(v, r, o) => {
            if (v !== '') {
              setRotulosProduto((m) => new Map(m).set(v, r));
              if (o?.partes) setPartesProduto((m) => new Map(m).set(v, o.partes as PartesDoRegistro));
            }
            setLinhas((ls) =>
              ls.map((item) => {
                if (item.chave !== l.chave) return item;
                const meta = metaPorId.get(v);
                return {
                  ...item,
                  produto_id: v,
                  unidade: item.unidade || meta?.unidade_comercial || 'UN',
                  quantidade_embalagem: 1,
                };
              }),
            );
          }}
          invalido={Boolean(celulaErro(l, 'produto_id'))}
        />
        {erroDe(l, 'produto_id')}
      </div>
    );
  };

  const celulaUnidade = (l: LinhaPreco) => {
    const idx = indicePorChave.get(l.chave) ?? 1;
    const meta = metaPorId.get(l.produto_id);
    const ehNova = l.chave.startsWith('nova-');
    if (ehNova && meta?.caixa_master_unidade) {
      return (
        <>
          <select
            aria-label={`Unidade, linha ${idx}`}
            value={l.unidade || meta.unidade_comercial}
            onChange={(e) => trocar(l.chave, 'unidade', e.target.value)}
            aria-invalid={celulaErro(l, 'unidade') ? true : undefined}
          >
            <option value={meta.unidade_comercial}>{meta.unidade_comercial}</option>
            <option value={meta.caixa_master_unidade}>{meta.caixa_master_unidade}</option>
          </select>
          {erroDe(l, 'unidade')}
        </>
      );
    }
    if (ehNova) {
      return (
        <>
          <input
            aria-label={`Unidade, linha ${idx}`}
            value={l.unidade}
            placeholder="UN"
            maxLength={10}
            className="grade-preco-unidade"
            onChange={(e) => trocar(l.chave, 'unidade', e.target.value.toUpperCase())}
            aria-invalid={celulaErro(l, 'unidade') ? true : undefined}
          />
          {erroDe(l, 'unidade')}
        </>
      );
    }
    return <span className="sem-quebra">{l.unidade || 'UN'}</span>;
  };

  const celulaPreco = (l: LinhaPreco) => {
    const idx = indicePorChave.get(l.chave) ?? 1;
    if (l.calculadaCaixaMaster) {
      return <span className="sem-quebra grade-preco-calculado">R$ {l.preco_centavos}</span>;
    }
    return (
      <>
        <input
          aria-label={`Preço unitário, linha ${idx}`}
          value={l.preco_centavos}
          inputMode="decimal"
          onChange={(e) => trocar(l.chave, 'preco_centavos', e.target.value)}
          aria-invalid={celulaErro(l, 'preco_centavos') ? true : undefined}
        />
        {erroDe(l, 'preco_centavos')}
      </>
    );
  };

  const colunas: ColunaTabela<LinhaPreco>[] = [
    {
      id: 'produto_codigo',
      titulo: 'Código',
      celula: (l) => <span className="sem-quebra">{partesProduto.get(l.produto_id)?.codigo ?? ''}</span>,
    },
    { id: 'produto_id', titulo: 'Produto', celula: celulaProduto },
    { id: 'unidade', titulo: 'Unidade', celula: celulaUnidade },
    {
      id: 'quantidade_embalagem',
      titulo: 'Qtd. na Emb.',
      tipo: 'numero',
      celula: (l) => <span className="sem-quebra">{formatarQtdEmbalagem(l.quantidade_embalagem)}</span>,
    },
    { id: 'preco_centavos', titulo: 'Preço unitário', tipo: 'numero', celula: celulaPreco },
    {
      id: 'acoes',
      titulo: 'Ações',
      celula: (l) => {
        const idx = indicePorChave.get(l.chave) ?? 1;
        const ehNova = l.chave.startsWith('nova-');
        const ehCalc = Boolean(l.calculadaCaixaMaster);
        const ehCmHabilitada = l.chave.startsWith('calc-cm:') && !ehCalc;
        const acoes: AcaoMenu[] = ehCalc
          ? [{ chave: 'definir-proprio', rotulo: 'Definir preço próprio', aoAcionar: () => definirPrecoProprio(l.chave) }]
          : [
              {
                chave: 'remover',
                rotulo: ehCmHabilitada ? 'Voltar ao calculado' : 'Excluir',
                perigo: !ehCmHabilitada,
                aoAcionar: () =>
                  ehCmHabilitada
                    ? setLinhas((ls) => ls.map((item) => (item.chave === l.chave ? { ...item, calculadaCaixaMaster: true } : item)))
                    : descartarNova(l.chave),
                desabilitado: ehNova || ehCmHabilitada ? false : 'Item já salvo: a exclusão não é feita aqui.',
              },
            ];
        return (
          <>
            {celulaErro(l, 'linha') && <span className="erro-campo">{celulaErro(l, 'linha')}</span>}
            <MenuAcoes rotuloLinha={`linha ${idx}`} acoes={acoes} />
          </>
        );
      },
    },
  ];

  const botoesAcao = (
    <>
      <button type="button" className="mx-botao" onClick={() => void salvar()} disabled={ocupado}>
        {ocupado ? 'Salvando…' : 'Salvar itens'}
      </button>
      <button type="button" className="mx-botao-secundario" onClick={nova} disabled={ocupado}>
        Adicionar linha
      </button>
      {aoCancelar && (
        <button type="button" className="mx-botao-secundario" onClick={aoCancelar} disabled={ocupado}>
          Cancelar
        </button>
      )}
      {proxima && (
        <Link className="mx-botao-secundario" href={proxima}>
          Próxima página
        </Link>
      )}
    </>
  );

  const emJanela = rodape !== undefined;

  return (
    <section>
      <div className="grade-preco-filtros">
        <label className="campo campo-col-8">
          <span>Buscar produto</span>
          <input
            type="search"
            aria-label="Buscar por código ou produto"
            placeholder="Código, produto ou unidade"
            value={buscaTexto}
            onChange={(e) => {
              setBuscaTexto(e.target.value);
              setPaginaAtual(1);
            }}
          />
        </label>
        <label className="campo campo-col-4">
          <span>Filial</span>
          <select
            aria-label="Filtrar por filial"
            value={filialFiltro}
            onChange={(e) => {
              setFilialFiltro(e.target.value);
              setPaginaAtual(1);
            }}
          >
            <option value="">Todas as filiais</option>
            {filiais.map((f) => (
              <option key={f.valor} value={f.valor}>
                {f.rotulo}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="cartao-tabela">
        <div className="tabela-rolavel com-acoes grade-preco" data-codigo-col="1">
          <TabelaDensa
            colunas={colunas}
            linhas={linhasPagina}
            chaveLinha={(l) => l.chave}
            textoVazio="Nenhum item de preço nesta tabela. Use Adicionar linha."
          />
        </div>
      </div>
      {linhasVisiveis.length > tamanhoPagina && (
        <nav className="grade-preco-paginacao" aria-label="Paginação dos itens de preço">
          <span>
            Mostrando {inicioPagina + 1}–{fimPagina} de {linhasVisiveis.length} itens
          </span>
          <div className="grade-preco-paginacao-controles">
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={paginaSegura <= 1}
              onClick={() => setPaginaAtual((p) => Math.max(1, p - 1))}
            >
              Anterior
            </button>
            <span aria-live="polite">
              Página {paginaSegura} de {totalPaginas}
            </span>
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={paginaSegura >= totalPaginas}
              onClick={() => setPaginaAtual((p) => Math.min(totalPaginas, p + 1))}
            >
              Próxima
            </button>
          </div>
        </nav>
      )}
      {emJanela
        ? (ativo && rodape ? createPortal(botoesAcao, rodape) : null)
        : (
          <BotoesDoBloco classe="barra-acoes" propria>
            {botoesAcao}
          </BotoesDoBloco>
        )}
      <ResultadoAcao resultado={resultado} chave={chaveResultado} />
    </section>
  );
}
