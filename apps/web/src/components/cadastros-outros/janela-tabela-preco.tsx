'use client';
/**
 * Janela da tabela de preço em abas (ERP-UI-01 e ERP-UI-02, padrão SIM-JANELA):
 * - Tamanho grande (960 px), grade de 12 colunas preenchida horizontalmente (Nome 6 + Início 3 + Fim 3).
 * - Criação (?novo=1 / ?novo=1&de=<id>): aba "Itens de preço" sinalizada como "Disponível depois de salvar"; ao gravar o cabeçalho
 *   (POST), continua na mesma janela já abrindo a aba "Itens de preço" sem trocar de página, atualizando a URL para `?editar=<novoId>`.
 * - Edição (?editar=<id>): abas oficiais `<Abas>` ("Dados cadastrais" e "Itens de preço") preservando estado editado ao alternar abas,
 *   com paginação fluida na grade para +250 produtos e confirmação de descarte (`alterado`) em X, ← Voltar, Esc e Cancelar.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Abas, AsteriscoObrigatorio, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import type { Perfil } from '@macuxierp/platform-sdk';
import {
  API_TABELAS_PRECO,
  camposDaTabelaPreco,
  corpoAlterarTabelaPreco,
  corpoCriarTabelaPreco,
  validarTabelaPreco,
  type CampoEdicao,
  type TabelaPrecoResumo,
} from '@macuxierp/cadastros/web';
import type { Opcao } from '@/lib/descritor/fontes';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import { urlDaJanela } from '@/lib/descritor/janela';
import { escrever } from '@/lib/acoes-cliente';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { novaChave } from '@/lib/telas/comum';
import type { LinhaPreco, MetadadoProdutoPreco } from '@/lib/telas/cadastros-outros/itens-preco';
import { JanelaCadastro, avisoSalvoComFiltro, useJanela } from '@/components/descritor/janela-cadastro';
import { GradeItensPreco } from './grade-itens-preco';
import './grade-itens-preco.css';

export interface DadosTabelaAberta {
  readonly id: string;
  readonly valores: Readonly<Record<string, string>>;
  readonly original: TabelaPrecoResumo;
}

export interface PropsJanelaTabelaPreco {
  /** Presente na edição; ausente na criação (?novo=1 ou ?novo=1&de=<id>). */
  tabela?: DadosTabelaAberta;
  /** Valores iniciais da cópia (?de=<id>), sem id nem external_id. */
  copia?: Readonly<Record<string, string>>;
  /** Itens já salvos da tabela (edição). */
  itensIniciais: readonly LinhaPreco[];
  filiais: readonly Opcao[];
  produtos: readonly Opcao[];
  metadadosProdutos: readonly MetadadoProdutoPreco[];
  falhou?: { filiais: boolean; produtos: boolean };
  proximaPaginaItens?: string | null;
  perfil: Perfil;
  rotaLista: string;
  urlDaLista: string;
  filtrosAtivos: Readonly<Record<string, string>>;
  /** Tamanho da página na grade de itens (padrão 25; sobrescrevível em testes). */
  tamanhoPaginaItens?: number;
}

const COLUNAS_CABECALHO: Readonly<Record<string, number>> = {
  nome: 6,
  vigencia_inicio: 3,
  vigencia_fim: 3,
};

/** Regra pura: verifica se o nome editado ainda atende à busca ativa da lista de tabelas de preço. */
export function tabelaAtendeFiltroLista(nome: string, filtros: Readonly<Record<string, string>>): boolean {
  const busca = (filtros.busca ?? '').trim().toLowerCase();
  if (!busca) return true;
  return nome.trim().toLowerCase().includes(busca);
}

/** Regra pura: detecta alterações no cabeçalho em relação ao último estado salvo. */
export function cabecalhoTabelaAlterado(
  inicial: Readonly<Record<string, string>>,
  atual: Readonly<Record<string, string>>,
): boolean {
  const chaves = new Set([...Object.keys(inicial), ...Object.keys(atual)]);
  for (const k of chaves) {
    if ((inicial[k] ?? '') !== (atual[k] ?? '')) return true;
  }
  return false;
}

function tituloTabela(nome?: string): string {
  const limpo = nome?.trim();
  return limpo ? `Editar tabela de preço · ${limpo}` : 'Nova tabela de preço';
}

export function JanelaTabelaPreco(props: PropsJanelaTabelaPreco) {
  const tituloInicial = props.tabela ? tituloTabela(props.tabela.original.nome) : 'Nova tabela de preço';
  return (
    <JanelaCadastro
      titulo={tituloInicial}
      tamanho="grande"
      urlDaLista={props.urlDaLista}
      salvo="Tabela de preço salva."
    >
      <ConteudoTabelaPreco {...props} />
    </JanelaCadastro>
  );
}

function ConteudoTabelaPreco({
  tabela,
  copia,
  itensIniciais,
  filiais,
  produtos,
  metadadosProdutos,
  falhou = { filiais: false, produtos: false },
  proximaPaginaItens = null,
  perfil,
  rotaLista,
  filtrosAtivos,
  tamanhoPaginaItens,
}: PropsJanelaTabelaPreco) {
  const router = useRouter();
  const janela = useJanela();
  const idForm = useId();

  const [tabelaIdAtual, setTabelaIdAtual] = useState<string | null>(tabela?.id ?? null);
  const [originalAtual, setOriginalAtual] = useState<TabelaPrecoResumo | null>(tabela?.original ?? null);
  const [valoresSalvos, setValoresSalvos] = useState<Readonly<Record<string, string>>>(() => tabela?.valores ?? copia ?? {});
  const [valores, setValores] = useState<Readonly<Record<string, string>>>(() => tabela?.valores ?? copia ?? {});
  const [aba, setAba] = useState<string>('dados');
  const [erros, setErros] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState(false);
  const [alteradoItens, setAlteradoItens] = useState(false);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const chave = useRef<EstadoChave | null>(null);

  const modoAtual = tabelaIdAtual ? 'editar' : 'criar';
  const campos = useMemo<readonly CampoEdicao[]>(
    () =>
      camposDaTabelaPreco(perfil, modoAtual).map(({ ajuda: _ajuda, ...c }) => ({
        ...c,
        ...(c.nome === 'vigencia_fim' ? { rotulo: 'Fim (opcional)' } : {}),
      })),
    [perfil, modoAtual],
  );

  const alteradoDados = useMemo(() => cabecalhoTabelaAlterado(valoresSalvos, valores), [valoresSalvos, valores]);
  const temAlteracao = alteradoDados || alteradoItens;

  useEffect(() => {
    if (!janela) return;
    janela.marcarAlterado(temAlteracao);
    return () => janela.marcarAlterado(false);
  }, [temAlteracao, janela]);

  const trocar = (nome: string, v: string) => {
    setValores((x) => ({ ...x, [nome]: v }));
    if (erros[nome]) {
      setErros((e) => {
        const n = { ...e };
        delete n[nome];
        return n;
      });
    }
  };

  const aoCancelar = useCallback(() => {
    janela?.pedirFechar();
  }, [janela]);

  async function salvarCabecalho(ev: React.FormEvent) {
    ev.preventDefault();
    if (ocupado) return;
    limpar();
    const e = validarTabelaPreco(valores, modoAtual, perfil);
    setErros(e);
    if (Object.keys(e).length > 0) return;

    if (tabelaIdAtual && originalAtual) {
      const patch = corpoAlterarTabelaPreco(valores, originalAtual);
      if (patch === null) return mostrar(resultadoErro('Nada foi alterado.'));
      setOcupado(true);
      const estado = chaveParaEnvio(chave.current ?? novoEstado(novaChave), patch, novaChave);
      chave.current = estado;
      const r = await escrever({
        metodo: 'PATCH',
        caminho: `${API_TABELAS_PRECO}/${tabelaIdAtual}`,
        corpo: patch,
        idempotencia: estado.chave,
        recarregar: rotaLista,
      });
      chave.current = aposResposta(estado, Boolean(r.definitivo));
      setOcupado(false);
      if (!r.ok) {
        setErros(r.campos ?? {});
        return mostrar(resultadoErro(r.mensagem));
      }
      const novoOriginal: TabelaPrecoResumo = {
        ...originalAtual,
        nome: (valores.nome ?? '').trim(),
        vigencia_inicio: (valores.vigencia_inicio ?? '').trim(),
        vigencia_fim: (valores.vigencia_fim ?? '').trim() || null,
      };
      setOriginalAtual(novoOriginal);
      setValoresSalvos({ ...valores });
      janela?.definirTitulo(tituloTabela(novoOriginal.nome));
      const atendeFiltro = tabelaAtendeFiltroLista(novoOriginal.nome, filtrosAtivos);
      const avisoFinal = avisoSalvoComFiltro('Tabela de preço salva.', atendeFiltro);
      if (!alteradoItens && janela) {
        janela.marcarAlterado(false);
        return janela.salvou(avisoFinal);
      }
      router.refresh();
      return mostrar(resultadoSucesso(`${avisoFinal} Salve também os itens alterados.`));
    }

    const corpo = corpoCriarTabelaPreco(valores);
    if (!corpo) return;
    setOcupado(true);
    const estado = chaveParaEnvio(chave.current ?? novoEstado(novaChave), corpo, novaChave);
    chave.current = estado;
    const r = await escrever({
      metodo: 'POST',
      caminho: API_TABELAS_PRECO,
      corpo,
      idempotencia: estado.chave,
      recarregar: rotaLista,
    });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setOcupado(false);
    if (!r.ok) {
      setErros(r.campos ?? {});
      return mostrar(resultadoErro(r.mensagem));
    }
    const novoId = r.id;
    const nomeCriado = (valores.nome ?? '').trim();
    if (novoId) {
      const novoOriginal: TabelaPrecoResumo = {
        id: novoId,
        nome: nomeCriado,
        vigencia_inicio: (valores.vigencia_inicio ?? '').trim(),
        vigencia_fim: (valores.vigencia_fim ?? '').trim() || null,
        padrao: false,
        external_id: null,
        inativo: false,
      };
      setTabelaIdAtual(novoId);
      setOriginalAtual(novoOriginal);
      setValoresSalvos({ ...valores });
      chave.current = null;
      janela?.marcarAlterado(false);
      janela?.definirTitulo(tituloTabela(nomeCriado));
      // Transição explícita (ERP-UI-01): continua na mesma janela já abrindo "Itens de preço" e atualiza a URL para ?editar=<novoId>.
      setAba('itens');
      router.replace(urlDaJanela(rotaLista, filtrosAtivos, { editar: novoId }), { scroll: false });
      router.refresh();
      const atendeFiltro = tabelaAtendeFiltroLista(nomeCriado, filtrosAtivos);
      const avisoCriada = avisoSalvoComFiltro('Tabela de preço criada. Inclua os itens de preço abaixo.', atendeFiltro);
      return mostrar(resultadoSucesso(avisoCriada));
    }
    if (janela) {
      janela.marcarAlterado(false);
      return janela.salvou();
    }
  }

  const rodape = janela?.rodape ?? null;

  const barraDados = (
    <>
      <button className="mx-botao" type="submit" form={idForm} disabled={ocupado}>
        {ocupado ? 'Salvando…' : tabelaIdAtual ? 'Salvar alterações' : 'Salvar'}
      </button>
      <button className="mx-botao-secundario" type="button" onClick={aoCancelar} disabled={ocupado}>
        Cancelar
      </button>
    </>
  );

  const formularioDados = (
    <form id={idForm} className="formulario" onSubmit={(ev) => void salvarCabecalho(ev)} noValidate aria-busy={ocupado}>
      <RegiaoErros temErro={Object.keys(erros).length > 0 || resultado !== null} />
      {campos.map((c) => {
        const id = `campo-${c.nome}`;
        const cols = COLUNAS_CABECALHO[c.nome] ?? 4;
        const erro = erros[c.nome];
        return (
          <label key={c.nome} className={`campo campo-col-${cols}`} htmlFor={id}>
            <span>{c.rotulo}{c.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
            <input
              id={id}
              type={c.tipo === 'data' ? 'date' : 'text'}
              lang="pt-BR"
              required={Boolean(c.obrigatorio)}
              aria-required={c.obrigatorio || undefined}
              value={valores[c.nome] ?? ''}
              disabled={ocupado}
              onChange={(e) => trocar(c.nome, e.target.value)}
              aria-invalid={erro ? true : undefined}
              aria-describedby={erro ? `${id}-erro` : undefined}
            />
            {erro && <span id={`${id}-erro`} className="erro-campo">{erro}</span>}
          </label>
        );
      })}
      <div style={{ gridColumn: '1 / -1' }}>
        <ResultadoAcao resultado={resultado} chave={chaveResultado} />
      </div>
      {aba === 'dados' && (rodape ? createPortal(barraDados, rodape) : <div className="barra-acoes barra-bloco">{barraDados}</div>)}
    </form>
  );

  if (!tabelaIdAtual) {
    return (
      <div>
        <div className="grade-preco-abas-novo" role="tablist" aria-label="Tabela de preço">
          <button type="button" role="tab" aria-selected="true" className="grade-preco-aba-ativa">
            Dados cadastrais
          </button>
          <button
            type="button"
            role="tab"
            aria-selected="false"
            disabled
            title="Disponível depois de salvar"
            className="grade-preco-aba-desab"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M5 7V5a3 3 0 0 1 6 0v2m-7 0h8a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>Itens de preço</span>
            <span className="grade-preco-aba-dica">Disponível depois de salvar</span>
          </button>
        </div>
        <div role="tabpanel">{formularioDados}</div>
      </div>
    );
  }

  const abas = [
    { id: 'dados', rotulo: 'Dados cadastrais', conteudo: formularioDados },
    {
      id: 'itens',
      rotulo: 'Itens de preço',
      conteudo: (
        <>
          {aba === 'itens' && resultado && <ResultadoAcao resultado={resultado} chave={chaveResultado} />}
          <GradeItensPreco
            tabelaId={tabelaIdAtual}
            iniciais={itensIniciais}
            filiais={filiais}
            produtos={produtos}
            metadadosProdutos={metadadosProdutos}
            falhou={falhou}
            perfil={perfil}
            rota={rotaLista}
            proxima={proximaPaginaItens}
            rodape={aba === 'itens' ? rodape : null}
            ativo={aba === 'itens'}
            aoMudarAlterado={setAlteradoItens}
            aoCancelar={aoCancelar}
            {...(tamanhoPaginaItens ? { tamanhoPagina: tamanhoPaginaItens } : {})}
          />
        </>
      ),
    },
  ];

  return <Abas rotulo="Tabela de preço" abas={abas} ativa={aba} aoMudar={setAba} />;
}
