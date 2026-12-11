'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Abas, AsteriscoObrigatorio, Dialogo, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { GRUPOS_REGRA, acoesDaRegra, corpoDaRegra, opcoesDoCampo, type CampoRegra, type ErrosRegra, type GrupoRegra, type ValoresRegra } from '@macuxierp/fiscal/web';
import { pode, type Perfil } from '@macuxierp/platform-sdk';
import { escrever } from '@/lib/acoes-cliente';
import { resultadoErro } from '@/lib/resultado-acao';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import { API_REGRA, API_REGRAS, ROTA_REGRAS_FISCAIS } from '@/lib/telas/fiscal';
import { novaChave } from '@/lib/telas/comum';
import { avisoSalvoComFiltro, useJanela } from '@/components/descritor/janela-cadastro';

/** Campo da API que a tela mostra em outro campo (a fonte é um par: tipo e referência). */
const CAMPO_DA_TELA: Readonly<Record<string, string>> = { fonte: 'fonte_referencia' };

/**
 * Organização dos 6 grupos de `GRUPOS_REGRA` em 4 abas equilibradas na grade de 12 colunas (ERP-UI-03, MENOS É MAIS):
 * nenhuma aba quase vazia e a 1ª aba ("Dados cadastrais") concentra aplicação, vigência e fonte obrigatórias.
 */
export const ABAS_REGRA_FISCAL: readonly { id: string; rotulo: string; grupos: readonly string[] }[] = [
  { id: 'dados', rotulo: 'Dados cadastrais', grupos: ['alvo', 'fonte'] },
  { id: 'icms-st', rotulo: 'ICMS e ST', grupos: ['icms', 'st'] },
  { id: 'ipi-pis-cofins', rotulo: 'IPI, PIS e COFINS', grupos: ['ipi-pis-cofins'] },
  { id: 'reforma', rotulo: 'Reforma tributária', grupos: ['ibs-cbs-is'] },
];

const GRUPO_POR_ID: ReadonlyMap<string, GrupoRegra> = new Map(GRUPOS_REGRA.map((g) => [g.id, g]));

/** Regra pura: devolve o `id` da aba onde o campo da regra fiscal mora. */
export function abaDoCampoRegra(nomeCampo: string): string {
  for (const aba of ABAS_REGRA_FISCAL) {
    for (const gid of aba.grupos) {
      const g = GRUPO_POR_ID.get(gid);
      if (g?.campos.some((c) => c.nome === nomeCampo)) return aba.id;
    }
  }
  return ABAS_REGRA_FISCAL[0]!.id;
}

/**
 * Regra pura: escolhe qual aba ativar e qual campo focar quando há erros de validação.
 * Prefere o primeiro erro da aba atual; se não houver erro nela, ativa a primeira aba (na ordem oficial) com erro.
 */
export function primeiroCampoComErroDaRegra(
  erros: Readonly<Record<string, string>>,
  abaAtual: string,
): { aba: string; campo: string } | null {
  const ordemAbas = [
    ...ABAS_REGRA_FISCAL.filter((a) => a.id === abaAtual),
    ...ABAS_REGRA_FISCAL.filter((a) => a.id !== abaAtual),
  ];
  for (const aba of ordemAbas) {
    for (const gid of aba.grupos) {
      const g = GRUPO_POR_ID.get(gid);
      if (!g) continue;
      for (const c of g.campos) {
        if (erros[c.nome]) return { aba: aba.id, campo: c.nome };
      }
    }
  }
  const primeiraChave = Object.keys(erros).find((k) => Boolean(erros[k]));
  return primeiraChave ? { aba: abaDoCampoRegra(primeiraChave), campo: primeiraChave } : null;
}

/** Regra pura: detecta se algum valor da regra fiscal difere dos valores iniciais. */
export function regraAlterada(iniciais: ValoresRegra, atual: ValoresRegra): boolean {
  const chaves = new Set([...Object.keys(iniciais), ...Object.keys(atual)]);
  for (const k of chaves) {
    if ((iniciais[k] ?? '') !== (atual[k] ?? '')) return true;
  }
  return false;
}

/** Regra pura: verifica se a regra salva ainda atende aos filtros ativos da lista `/fiscal/regras-fiscais`. */
export function regraAtendeFiltrosLista(
  valores: ValoresRegra,
  filtros: Readonly<Record<string, string>>,
): boolean {
  if (filtros.tributo && valores.tributo !== filtros.tributo) return false;
  if (filtros.uf_origem && (valores.uf_origem ?? '') !== filtros.uf_origem) return false;
  if (filtros.uf_destino && (valores.uf_destino ?? '') !== filtros.uf_destino) return false;
  if (filtros.crt && (valores.crt ?? '') !== filtros.crt) return false;
  const busca = (filtros.busca ?? '').trim().toLowerCase();
  if (busca) {
    const ncm = (valores.ncm_prefixo ?? '').toLowerCase();
    const cfop = (valores.cfop ?? '').toLowerCase();
    if (!ncm.includes(busca) && !cfop.includes(busca)) return false;
  }
  return true;
}

interface Props {
  modo: 'criar' | 'editar';
  perfil: Perfil;
  /** Valores digitados iniciais (o módulo os monta: `valoresDaRegra`). */
  valores: ValoresRegra;
  /** Só na edição: o id da regra e o `updated_at` que viaja como If-Match. */
  id?: string;
  versao?: string;
  /** Filtros ativos na lista de regras fiscais (para avisar caso a regra salva saia do filtro). */
  filtrosAtivos?: Readonly<Record<string, string>>;
}

/** DELETE da regra: leva o `updated_at` no If-Match, como o PUT (a API recusa 400 sem ele). */
export const pedidoDeExclusao = (id: string, versao: string) => ({ metodo: 'DELETE' as const, caminho: API_REGRA.replace(':id', id), versao, recarregar: ROTA_REGRAS_FISCAIS });

/**
 * Formulário da regra fiscal (T-0127 / ERP-UI-03): campos e grade vêm do módulo (`GRUPOS_REGRA`, 12 colunas), organizados em
 * 4 abas limpas (`<Abas>`). A validação é a do `domain` (`corpoDaRegra`) e a API revalida. Erro em outra aba ativa a aba
 * automaticamente e foca o campo inválido. Na janela (`useJanela`), conecta `alterado` e `pedirFechar` para confirmação de descarte.
 */
export function FormularioRegra({ modo, perfil, valores: iniciais, id, versao, filtrosAtivos }: Props) {
  const router = useRouter();
  const janela = useJanela();
  const idForm = useId();
  const [valores, setValores] = useState<ValoresRegra>(iniciais);
  const [erros, setErros] = useState<ErrosRegra>({});
  const [abaAtiva, setAbaAtiva] = useState<string>(ABAS_REGRA_FISCAL[0]!.id);
  const [focoPendente, setFocoPendente] = useState<{ campo: string; seq: number } | null>(null);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [ocupado, setOcupado] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const chave = useRef<EstadoChave | null>(null);
  const editavel = pode(perfil, 'fiscal.regra.editar');
  const barra = acoesDaRegra(perfil, modo);
  const alterado = useMemo(() => editavel && regraAlterada(iniciais, valores), [editavel, iniciais, valores]);

  useEffect(() => {
    if (!janela) return;
    janela.marcarAlterado(alterado);
    return () => janela.marcarAlterado(false);
  }, [alterado, janela]);

  useEffect(() => {
    if (!focoPendente || typeof document === 'undefined') return;
    const alvo = document.getElementById(`campo-${focoPendente.campo}`);
    if (alvo && typeof alvo.focus === 'function') {
      alvo.focus();
    }
  }, [focoPendente, abaAtiva]);

  const trocar = (nome: string, v: string) => {
    setValores((x) => ({ ...x, [nome]: v }));
    if (erros[nome]) {
      setErros((atual) => {
        const proximo = { ...atual };
        delete proximo[nome];
        return proximo;
      });
    }
  };

  function focarErro(novosErros: Readonly<Record<string, string>>) {
    const alvo = primeiroCampoComErroDaRegra(novosErros, abaAtiva);
    if (!alvo) return;
    setAbaAtiva(alvo.aba);
    setFocoPendente((prev) => ({ campo: alvo.campo, seq: (prev?.seq ?? 0) + 1 }));
  }

  async function salvar(ev: React.FormEvent) {
    ev.preventDefault();
    if (!editavel || ocupado) return;
    limpar();
    const r = corpoDaRegra(valores);
    setErros(r.ok ? {} : r.erros);
    if (!r.ok) {
      focarErro(r.erros);
      return;
    }
    setOcupado(true);
    const criar = modo === 'criar';
    const estado = chaveParaEnvio(chave.current ?? novoEstado(novaChave), r.corpo, novaChave);
    chave.current = estado;
    const e = await escrever({
      metodo: criar ? 'POST' : 'PUT', caminho: criar ? API_REGRAS : API_REGRA.replace(':id', id ?? ''), corpo: r.corpo,
      ...(criar ? { idempotencia: estado.chave } : { versao: versao ?? '' }), recarregar: ROTA_REGRAS_FISCAIS,
    });
    chave.current = aposResposta(estado, Boolean(e.definitivo));
    setOcupado(false);
    if (e.ok) {
      if (janela) {
        janela.marcarAlterado(false);
        const atende = regraAtendeFiltrosLista(valores, filtrosAtivos ?? {});
        return janela.salvou(avisoSalvoComFiltro('Regra fiscal salva.', atende));
      }
      return router.push(ROTA_REGRAS_FISCAIS);
    }
    const errosApi = Object.fromEntries(Object.entries(e.campos ?? {}).map(([k, m]) => [CAMPO_DA_TELA[k] ?? k, m]));
    setErros(errosApi);
    focarErro(errosApi);
    mostrar(resultadoErro(e.mensagem));
  }

  async function excluir() {
    setOcupado(true);
    const e = await escrever(pedidoDeExclusao(id ?? '', versao ?? ''));
    setOcupado(false);
    setExcluindo(false);
    if (e.ok) {
      if (janela) {
        janela.marcarAlterado(false);
        return janela.salvou('Regra fiscal excluída.');
      }
      return router.push(ROTA_REGRAS_FISCAIS);
    }
    mostrar(resultadoErro(e.mensagem));
  }

  const descartar = () => { setValores(iniciais); setErros({}); limpar(); };
  const acao = (a: 'salvar' | 'descartar' | 'excluir') => [...barra.esquerda, ...barra.direita].find((x) => x.id === a);

  const renderGrupo = (g: GrupoRegra) =>
    janela ? (
      <section key={g.id} aria-labelledby={`h-regra-${g.id}`} style={{ gridColumn: '1 / -1', marginBottom: 16 }}>
        <h3 id={`h-regra-${g.id}`} className="janela-titulo-bloco">{g.titulo}</h3>
        <div className="formulario">
          {g.campos.map((c) => <CampoDaRegra key={c.nome} campo={c} valor={valores[c.nome] ?? ''} erro={erros[c.nome]} desligado={!editavel || ocupado} aoMudar={(v) => trocar(c.nome, v)} />)}
        </div>
      </section>
    ) : (
      <fieldset key={g.id} className="cartao-ficha" aria-labelledby={`h-regra-${g.id}`}>
        <h2 id={`h-regra-${g.id}`} className="titulo-cartao">{g.titulo}</h2>
        <div className="formulario">
          {g.campos.map((c) => <CampoDaRegra key={c.nome} campo={c} valor={valores[c.nome] ?? ''} erro={erros[c.nome]} desligado={!editavel || ocupado} aoMudar={(v) => trocar(c.nome, v)} />)}
        </div>
      </fieldset>
    );

  const abas = ABAS_REGRA_FISCAL.map((a) => ({
    id: a.id,
    rotulo: a.rotulo,
    conteudo: (
      <div className="formulario">
        {a.grupos.map((gid) => {
          const g = GRUPO_POR_ID.get(gid);
          return g ? renderGrupo(g) : null;
        })}
      </div>
    ),
  }));

  const barraJanela = (
    <>
      {acao('salvar') && <button className="mx-botao" type="submit" form={idForm} disabled={ocupado}>{ocupado ? 'Salvando…' : acao('salvar')?.rotulo}</button>}
      {janela && <button className="mx-botao-secundario" type="button" disabled={ocupado} onClick={() => janela.pedirFechar()}>{editavel ? 'Cancelar' : 'Fechar'}</button>}
      {acao('excluir') && <button className="mx-botao-secundario botao-perigo-contorno botao-direita" type="button" disabled={ocupado} onClick={() => setExcluindo(true)}>{acao('excluir')?.rotulo}</button>}
    </>
  );

  const barraPagina = (acao('salvar') || acao('descartar') || acao('excluir')) ? (
    <div className="barra-acoes barra-bloco">
      {acao('salvar') && <button className="mx-botao" type="submit" disabled={ocupado}>{ocupado ? 'Salvando…' : acao('salvar')?.rotulo}</button>}
      {acao('descartar') && <button className="mx-botao-secundario" type="button" disabled={ocupado} onClick={descartar}>{acao('descartar')?.rotulo}</button>}
      {acao('excluir') && <button className="mx-botao-secundario botao-perigo-contorno botao-direita" type="button" disabled={ocupado} onClick={() => setExcluindo(true)}>{acao('excluir')?.rotulo}</button>}
    </div>
  ) : null;

  return (
    <form id={idForm} className={janela ? undefined : 'formulario'} onSubmit={(ev) => void salvar(ev)} noValidate aria-busy={ocupado} aria-label={modo === 'criar' ? 'Nova regra fiscal' : 'Regra fiscal'}>
      <RegiaoErros temErro={Object.keys(erros).length > 0 || resultado !== null} />
      <div style={janela ? undefined : { gridColumn: '1 / -1' }}>
        <Abas rotulo="Regra fiscal" abas={abas} ativa={abaAtiva} aoMudar={setAbaAtiva} />
      </div>
      {janela
        ? (janela.rodape ? createPortal(barraJanela, janela.rodape) : <div className="barra-acoes barra-bloco">{barraJanela}</div>)
        : barraPagina}
      <ResultadoAcao resultado={resultado} chave={chaveResultado} />
      {excluindo && (
        <Dialogo
          titulo="Excluir esta regra?"
          aviso="A regra deixa de valer nas próximas notas."
          aoFechar={() => setExcluindo(false)}
          rodape={(
            <div className="barra-acoes">
              <button className="mx-botao" type="button" disabled={ocupado} onClick={() => void excluir()}>Excluir regra</button>
              <button className="mx-botao-secundario" type="button" onClick={() => setExcluindo(false)}>Cancelar</button>
            </div>
          )}
        >
          <></>
        </Dialogo>
      )}
    </form>
  );
}

function CampoDaRegra({ campo: c, valor, erro, desligado, aoMudar }: { campo: CampoRegra; valor: string; erro: string | undefined; desligado: boolean; aoMudar: (v: string) => void }) {
  const id = `campo-${c.nome}`;
  const rotulo = c.rotulo;
  const ajuda = c.ajuda;
  const comum = {
    id,
    disabled: desligado,
    required: Boolean(c.obrigatorio),
    'aria-required': c.obrigatorio || undefined,
    'aria-invalid': erro ? true : undefined,
    'aria-describedby': erro ? `${id}-erro` : ajuda ? `${id}-ajuda` : undefined,
  } as const;
  return (
    <label className={`campo campo-col-${c.colunas}`} htmlFor={id}>
      <span>{rotulo}{c.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
      {c.opcoes ? (
        <select {...comum} value={valor} onChange={(e) => aoMudar(e.target.value)}>
          {opcoesDoCampo(c, valor).map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
        </select>
      ) : (
        <input {...comum} type={c.tipo === 'data' ? 'date' : 'text'} lang="pt-BR" inputMode={c.tipo === 'percentual' || c.tipo === 'decimal4' ? 'decimal' : undefined} value={valor} onChange={(e) => aoMudar(e.target.value)} />
      )}
      {ajuda && <small className="apoio" id={`${id}-ajuda`}>{ajuda}</small>}
      {erro && <span id={`${id}-erro`} className="erro-campo">{erro}</span>}
    </label>
  );
}
