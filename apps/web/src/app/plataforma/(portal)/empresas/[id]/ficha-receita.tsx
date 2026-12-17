'use client';
import type { CampoContato, FichaReceitaPlanaMascarada } from '@macuxierp/core/contracts';
import { AsteriscoObrigatorio, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useId, useRef, useState, useTransition, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RevelarMascarado } from '@/components/revelar-mascarado';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { ERRO_CAMPOS } from '@/lib/textos';
import { TEXTO_FICHA_VAZIA, estadoDaFicha, origemDaConsulta, textosCnaeSecundarios, cnaesSecundariosNoCampo } from '@/lib/config/ficha';
import {
  GRUPOS_FICHA, OPCOES_PORTE, OPCOES_REGIME, camposMudados, formComPrevia, formDaFicha, textoPrevia, textoSalvo, validarFicha,
  type CampoFicha, type DefCampo, type FormFicha,
} from '@/lib/config/ficha-edicao';
import { previaReceitaAcao, revelarContatoAcao, salvarFichaAcao } from '@/lib/acoes-cliente';
import { aplicarEnderecoNoFormulario, buscarCepNoCliente, cepCompleto } from '@/lib/cep';
import { alternarIsentoNoFormulario, ehIeIsento } from '@/lib/ie-isento';

const MAPA_ENDERECO_FICHA = {
  logradouro: 'logradouro',
  bairro: 'bairro',
  municipio_ibge: 'municipio_ibge',
  uf: 'uf',
} as const;

interface Props {
  empresaId: string;
  ficha: FichaReceitaPlanaMascarada | null;
  /** Razão social da empresa: vale enquanto a ficha não a traz. */
  razaoEmpresa: string | null;
  /** "Manaus/AM" (cadastro ou ficha); usado para derivar o nome do município na linha 2 de Endereço. */
  lugar?: string | null;
  fuso: string;
  /** Empresa encerrada não edita nem consulta a Receita. */
  editavel: boolean;
  /** O CNPJ (com a troca ou o motivo do bloqueio), na linha 1 de Identificação (6 + 4 + 2 = 12). */
  cnpj?: ReactNode;
  /** Rodapé da página (regra 12): quando existe, Salvar, Atualizar pela Receita, Descartar, Trocar CNPJ e o estado vão para ele. */
  rodapeAlvo?: HTMLElement | null;
  /** "Trocar CNPJ": entra na barra da ficha, depois do Descartar. */
  acaoCnpj?: ReactNode;
  /** Bloco que divide a grade da Ficha com os cartões (os Módulos, ao lado de Atividades e Contato). */
  lateral?: ReactNode;
  /** Modo popup sobre a lista da Plataforma (ERP-UI-06): conecta `alterado`, Cancelar e atualização da linha ao fundo. */
  emJanela?: boolean;
  aoMudarAlterado?: (alterado: boolean) => void;
  aoSalvarSucesso?: (dados: { form: FormFicha; camposAlterados: string[] }) => void;
  botaoCancelar?: ReactNode;
}

type Erros = Partial<Record<CampoFicha, string>>;
type Origem = { tipo: 'manual' } | { tipo: 'receita'; consultadoEm: string };

/** Extrai apenas o nome do município (sem "/UF") da ficha ou de `lugar`. */
function extrairNomeMunicipio(descrita: FichaReceitaPlanaMascarada | null, lugar: string | null): string {
  const daFicha = descrita?.municipio_nome?.trim();
  if (daFicha) return daFicha;
  if (!lugar) return '';
  const parte = lugar.split('/')[0]?.trim() ?? '';
  return parte.length > 2 ? parte : '';
}

/** E-mail e telefone: o salvo só aparece mascarado (com o "Mostrar"); o campo vazio mantém o salvo (RD-2373: sem placeholder que explique). */
function SalvoMascarado({ empresaId, campo, mascarado }: { empresaId: string; campo: CampoContato; mascarado: string }) {
  return (
    <span className="dica-campo dica-salvo">
      Salvo: <RevelarMascarado rotulo={campo === 'email' ? 'e-mail' : 'telefone'} mascarado={mascarado} revelar={() => revelarContatoAcao(empresaId, campo).then((r) => (r.ok ? { ok: true as const, valor: r.valor.valor } : r))} />
    </span>
  );
}

function classeLargura(def: DefCampo): string {
  if (def.colunas) return ` campo-col-${def.colunas}`;
  return `${def.curto ? ' campo-curto' : ''}${def.medio ? ' campo-medio' : ''}${def.oito ? ' campo-8' : ''}${def.largo ? ' campo-largo' : ''}`;
}

function Campo({
  def,
  valor,
  erro,
  desabilitado,
  entradaDesabilitada = false,
  placeholder,
  classeExtra = '',
  opcoesRegime,
  aoMudar,
  extra,
  acaoInline,
  classeLinha = 'campo-cep-linha',
}: {
  def: DefCampo;
  valor: string;
  erro?: string;
  desabilitado: boolean;
  entradaDesabilitada?: boolean;
  placeholder?: string;
  classeExtra?: string;
  opcoesRegime?: typeof OPCOES_REGIME;
  aoMudar: (v: string) => void;
  extra?: ReactNode;
  acaoInline?: ReactNode;
  classeLinha?: string;
}) {
  const id = `ficha-${def.campo}`;
  const obrigatorio = def.campo === 'razao_social' || def.campo === 'numero';
  const comum = {
    id,
    name: def.campo,
    value: valor,
    disabled: desabilitado || entradaDesabilitada,
    required: obrigatorio || undefined,
    'aria-required': obrigatorio ? ('true' as const) : undefined,
    'aria-invalid': erro ? true : undefined,
    'aria-describedby': erro ? `${id}-erro` : undefined,
  } as const;
  const entrada = (
    <input
      {...comum}
      type={def.tipo === 'email' ? 'email' : def.tipo === 'telefone' ? 'tel' : 'text'}
      inputMode={def.tipo === 'data' ? 'numeric' : undefined}
      maxLength={def.tipo === 'data' ? 10 : def.max}
      placeholder={placeholder ?? (def.tipo === 'data' ? 'dd/mm/aaaa' : undefined)}
      autoComplete="off"
      onChange={(e) => aoMudar(e.target.value)}
    />
  );
  const listaRegime = opcoesRegime ?? OPCOES_REGIME;
  return (
    <div className={`campo${classeLargura(def)}${classeExtra ? ` ${classeExtra}` : ''}`}>
      <label htmlFor={id} className="rotulo-campo">{def.rotulo}{obrigatorio && <AsteriscoObrigatorio />}</label>
      {def.tipo === 'regime' ? (
        <select {...comum} onChange={(e) => aoMudar(e.target.value)}>
          {listaRegime.map((o) => (
            <option key={o.valor} value={o.valor}>{o.rotulo}</option>
          ))}
        </select>
      ) : def.tipo === 'porte' ? (
        <select {...comum} onChange={(e) => aoMudar(e.target.value)}>
          {OPCOES_PORTE.map((o) => (
            <option key={o.valor} value={o.valor}>{o.rotulo}</option>
          ))}
        </select>
      ) : def.tipo === 'lista' ? (
        <textarea {...comum} rows={3} onChange={(e) => aoMudar(e.target.value)} />
      ) : acaoInline ? (
        <div className={classeLinha}>
          {entrada}
          {acaoInline}
        </div>
      ) : (
        entrada
      )}
      {extra ?? (!erro && def.dica && <span className="dica-campo">{def.dica}</span>)}
      {erro && <span id={`${id}-erro`} className="erro-campo">{erro}</span>}
    </div>
  );
}

/**
 * Ficha da Receita editável (Simulação Enxuta v4 — RN-CORE-16):
 * - Zero cartão dentro de cartão: título de seção discreto em caixa alta fora/acima de cada cartão branco.
 * - Identificação (6+4+2 e 4+4+4), Endereço (3+7+2 e 3+3+3+2+1), Atividades (5) + Contato (4) + Módulos (3) alinhados.
 * - Dados da Receita em leitura pura dt/dd (1 linha horizontal no desktop, zero inputs desabilitados).
 * - Barra única no rodapé: Salvar (único botão primário), Atualizar pela Receita, Descartar e Suspender empresa à direita.
 */
export function FichaReceita({
  empresaId,
  ficha,
  razaoEmpresa,
  lugar = null,
  fuso,
  editavel,
  cnpj,
  rodapeAlvo,
  acaoCnpj = null,
  lateral = null,
  emJanela = false,
  aoMudarAlterado,
  aoSalvarSucesso,
  botaoCancelar = null,
}: Props) {
  const router = useRouter();
  const idForm = useId();
  const [salvo, setSalvo] = useState<FormFicha>(() => formDaFicha(ficha, razaoEmpresa));
  const [form, setForm] = useState<FormFicha>(salvo);
  const [origem, setOrigem] = useState<Origem>({ tipo: 'manual' });
  /** De onde vêm as descrições dos CNAE e o nome do município: a ficha salva ou a prévia da Receita. */
  const [descrita, setDescrita] = useState<FichaReceitaPlanaMascarada | null>(ficha);
  const [municipioCep, setMunicipioCep] = useState<string | null>(null);
  const [erros, setErros] = useState<Erros>({});
  const [acao, setAcao] = useState<'previa' | 'salvar' | null>(null);
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [erroCep, setErroCep] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();
  // 36 A: um retorno por ação
  const [rPrevia, kPrevia, mostrarPrevia, limparPrevia] = useResultado();
  const [rSalvar, kSalvar, mostrarSalvar, limparSalvar] = useResultado();
  const chaves = useRef(new ChavesIdempotencia());
  const ieAnteriorRef = useRef<string>(ehIeIsento(salvo.ie) ? '' : salvo.ie);
  const consulta = descrita ? origemDaConsulta(descrita, fuso) : null;
  const estado = estadoDaFicha(descrita);
  const mudados = camposMudados(salvo, form);
  const bloqueado = pendente || !editavel;
  const ieIsento = ehIeIsento(form.ie);
  const ehMei = form.porte === 'MEI';
  const municipioExibido = municipioCep ?? extrairNomeMunicipio(descrita, lugar);

  useEffect(() => {
    aoMudarAlterado?.(editavel && mudados.length > 0);
  }, [editavel, mudados.length, aoMudarAlterado]);

  const mudar = (c: CampoFicha, v: string) => {
    if (c === 'ie' && !ehIeIsento(v)) ieAnteriorRef.current = v;
    setForm((f) => {
      if (c === 'porte') {
        if (v === 'MEI') return { ...f, porte: v, regime_receita: 'mei' };
        const proximoRegime = f.regime_receita === 'mei' ? (v ? 'simples' : '') : f.regime_receita;
        return { ...f, porte: v, regime_receita: proximoRegime };
      }
      return { ...f, [c]: v };
    });
    setOrigem({ tipo: 'manual' });
    if (c === 'cep' && erroCep) setErroCep(null);
    if (erros[c])
      setErros((e) => {
        const n = { ...e };
        delete n[c];
        return n;
      });
  };

  const alternarIsento = (marcar: boolean) => {
    const { proximo, novaIeAnterior } = alternarIsentoNoFormulario(form, marcar, ieAnteriorRef.current, false);
    ieAnteriorRef.current = novaIeAnterior;
    mudar('ie', proximo.ie ?? '');
  };

  const buscarCep = async () => {
    if (bloqueado || buscandoCep || !cepCompleto(form.cep)) return;
    setBuscandoCep(true);
    setErroCep(null);
    const r = await buscarCepNoCliente(form.cep, { portal: true });
    setBuscandoCep(false);
    if (!r.ok) {
      setErroCep(r.erro);
      return;
    }
    const { proximo, alterados } = aplicarEnderecoNoFormulario(form, MAPA_ENDERECO_FICHA, r.endereco);
    setForm(proximo);
    if (r.endereco.municipio?.trim()) setMunicipioCep(r.endereco.municipio.trim());
    if (alterados.length > 0) {
      const tocados = new Set<CampoFicha>(alterados as CampoFicha[]);
      setOrigem({ tipo: 'manual' });
      setErros((e) => {
        const n = { ...e };
        for (const c of tocados) delete n[c];
        return n;
      });
    }
  };

  const atualizar = () =>
    iniciar(async () => {
      setAcao('previa');
      setErroCep(null);
      limparSalvar();
      const r = await previaReceitaAcao(empresaId, chaves.current.de('receita'));
      chaves.current.aposResposta('receita', r);
      if (r.ok) {
        const novo = formComPrevia(form, r.valor.previa);
        setForm(novo);
        setDescrita(r.valor.previa);
        setMunicipioCep(null);
        setOrigem({ tipo: 'receita', consultadoEm: r.valor.consultado_em });
        setErros({});
        mostrarPrevia(resultadoSucesso(textoPrevia(r.valor.diferentes)));
      } else mostrarPrevia(resultadoErro(r.erro));
      setAcao(null);
    });

  const salvar = () => {
    const consultadoEm = origem.tipo === 'receita' ? origem.consultadoEm : undefined;
    limparPrevia();
    setErroCep(null);
    const v = validarFicha(form, origem.tipo, consultadoEm);
    if (!v.ok) {
      setErros(v.campos);
      mostrarSalvar(resultadoErro(ERRO_CAMPOS));
      return;
    }
    iniciar(async () => {
      setAcao('salvar');
      const r = await salvarFichaAcao(empresaId, form, origem.tipo, consultadoEm, chaves.current.de('salvar'));
      chaves.current.aposResposta('salvar', r);
      if (r.ok) {
        const limpo = { ...form, email: '', telefone: '' };
        setSalvo(limpo);
        setForm(limpo);
        setOrigem({ tipo: 'manual' });
        setErros({});
        aoMudarAlterado?.(false);
        if (aoSalvarSucesso) {
          aoSalvarSucesso({ form: limpo, camposAlterados: r.valor.campos_alterados });
        } else {
          mostrarSalvar(resultadoSucesso(textoSalvo(r.valor.campos_alterados)));
        }
        router.refresh();
      } else {
        setErros(r.campos as Erros);
        mostrarSalvar(resultadoErro(r.erro || ERRO_CAMPOS));
      }
      setAcao(null);
    });
  };

  const descartar = () => {
    setForm(salvo);
    ieAnteriorRef.current = ehIeIsento(salvo.ie) ? '' : salvo.ie;
    setDescrita(ficha);
    setMunicipioCep(null);
    setOrigem({ tipo: 'manual' });
    setErros({});
    setErroCep(null);
    limparPrevia();
    limparSalvar();
  };

  /** A descrição oficial do CNAE (CNAE 2.3) aparece enquanto o código é o que veio da ficha ou da prévia. */
  const descricaoCnae = (c: CampoFicha): ReactNode => {
    if (!descrita) return undefined;
    // RD-2425: o código fica só no campo (formatado); sob ele, a descrição oficial.
    if (c === 'cnae_principal' && descrita.cnae_principal && descrita.cnae_principal_descricao?.trim() && form.cnae_principal.replace(/\D/g, '') === descrita.cnae_principal)
      return <span className="dica-campo">{descrita.cnae_principal_descricao.trim()}</span>;
    const secundarios = c === 'cnae_secundarios' && form.cnae_secundarios.trim() === cnaesSecundariosNoCampo(descrita.cnae_secundarios) ? textosCnaeSecundarios(descrita) : [];
    if (secundarios.length === 0) return undefined;
    return (
      <ul className="dica-campo lista-cnae" aria-label="CNAE secundários com a descrição">
        {secundarios.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    );
  };

  const extra = (c: CampoFicha): ReactNode => {
    if (c === 'cep' && erroCep) {
      return (
        <span className="retorno-cep retorno-cep--erro" role="alert">
          {erroCep}
        </span>
      );
    }
    if (c === 'email' || c === 'telefone') {
      const mascarado = c === 'email' ? ficha?.email_mascarado : ficha?.telefone_mascarado;
      return mascarado ? <SalvoMascarado empresaId={empresaId} campo={c} mascarado={mascarado} /> : undefined;
    }
    return descricaoCnae(c);
  };

  const botaoCep = (
    <button
      type="button"
      className="mx-botao-secundario botao-buscar-cep"
      disabled={bloqueado || buscandoCep || !cepCompleto(form.cep)}
      onClick={() => void buscarCep()}
    >
      {buscandoCep ? 'Buscando…' : 'Buscar CEP'}
    </button>
  );

  const checkboxIsento = (
    <label className="checkbox-isento" htmlFor="ficha-ie-isento">
      <input
        id="ficha-ie-isento"
        className="mx-checkbox"
        type="checkbox"
        checked={ieIsento}
        disabled={bloqueado}
        onChange={(e) => alternarIsento(e.target.checked)}
      />
      <span>Isento</span>
    </label>
  );

  const opcoesRegimeVisiveis = ehMei
    ? OPCOES_REGIME
    : OPCOES_REGIME.filter((o) => o.valor !== 'mei' || form.regime_receita === 'mei');

  const barra = (
    <>
      <button className="mx-botao" type="submit" form={idForm} disabled={bloqueado || mudados.length === 0}>
        {acao === 'salvar' ? 'Salvando…' : 'Salvar'}
      </button>
      <button className="mx-botao-secundario" type="button" disabled={bloqueado} onClick={atualizar}>
        {acao === 'previa' ? 'Consultando a Receita…' : 'Atualizar pela Receita'}
      </button>
      {!emJanela && (
        <button className="mx-botao-secundario" type="button" disabled={bloqueado || mudados.length === 0} onClick={descartar}>
          Descartar
        </button>
      )}
      {acaoCnpj}
      {botaoCancelar}
      <span className="rodape-estado apoio" role="status">
        {mudados.length === 0 ? '' : mudados.length === 1 ? '1 campo alterado' : `${mudados.length} campos alterados`}
      </span>
    </>
  );

  return (
    <section className="ficha-editavel" aria-labelledby="h-ficha">
      <h2 id="h-ficha" className="so-leitor">Ficha da Receita</h2>
      <RegiaoErros temErro={Object.keys(erros).length > 0} />
      <ResultadoAcao resultado={rPrevia} chave={kPrevia} />
      <form
        id={idForm}
        noValidate
        aria-labelledby="h-ficha"
        onSubmit={(e) => {
          e.preventDefault();
          if (mudados.length > 0) salvar();
        }}
      >
        <div className="formulario grade-secoes-ficha">
          {GRUPOS_FICHA.map((g) => (
            <Fragment key={g.id}>
              <div className={`secao-ficha cartao-${g.colunas}`}>
                <h3 id={`h-ficha-${g.id}`} className="titulo-secao-ficha">{g.titulo}</h3>
                {g.id === 'situacao' ? (
                  <div className="cartao-ficha cartao-leitura-receita" role="region" aria-labelledby={`h-ficha-${g.id}`}>
                    <dl className="dados-receita-leitura">
                      <div>
                        <dt>Situação</dt>
                        <dd>{form.situacao_cadastral || '—'}</dd>
                      </div>
                      <div>
                        <dt>Data da situação</dt>
                        <dd className="num-tabular">{form.situacao_cadastral_data || '—'}</dd>
                      </div>
                      <div>
                        <dt>Abertura</dt>
                        <dd className="num-tabular">{form.data_abertura || '—'}</dd>
                      </div>
                      <div>
                        <dt>Natureza jurídica</dt>
                        <dd>{form.natureza_juridica || '—'}</dd>
                      </div>
                      <div>
                        <dt>Última consulta</dt>
                        <dd className="num-tabular">{consulta ?? (estado === 'com_dados' ? '—' : TEXTO_FICHA_VAZIA[estado])}</dd>
                      </div>
                    </dl>
                  </div>
                ) : (
                  <fieldset className="formulario cartao-ficha" aria-labelledby={`h-ficha-${g.id}`}>
                    {g.campos.map((d) => {
                      const ehIe = d.campo === 'ie';
                      const ehRegime = d.campo === 'regime_receita';
                      const valorExibido = ehIe && ieIsento
                        ? ''
                        : ehRegime && ehMei
                          ? 'mei'
                          : form[d.campo];
                      return (
                        <Fragment key={d.campo}>
                          <Campo
                            def={d}
                            valor={valorExibido}
                            erro={erros[d.campo]}
                            desabilitado={bloqueado}
                            entradaDesabilitada={(ehIe && ieIsento) || (ehRegime && ehMei)}
                            placeholder={ehIe && ieIsento ? '—' : undefined}
                            classeExtra={d.campo === 'municipio_ibge' ? 'campo-mono' : ''}
                            opcoesRegime={ehRegime ? opcoesRegimeVisiveis : undefined}
                            aoMudar={(v) => mudar(d.campo, v)}
                            extra={extra(d.campo)}
                            acaoInline={d.campo === 'cep' ? botaoCep : ehIe ? checkboxIsento : undefined}
                            classeLinha={ehIe ? 'campo-ie-linha' : 'campo-cep-linha'}
                          />
                          {/* CNPJ logo depois do nome fantasia (6 + 4 + 2 = 12) */}
                          {d.campo === 'nome_fantasia' && cnpj}
                          {/* Município logo depois do Bairro (3 + 3 + 3 + 2 + 1 = 12) */}
                          {d.campo === 'bairro' && (
                            <div className="campo campo-col-3 campo-municipio">
                              <span className="rotulo-campo" id="rotulo-municipio">Município</span>
                              <p className="valor-leitura-campo" aria-labelledby="rotulo-municipio">{municipioExibido || '—'}</p>
                            </div>
                          )}
                        </Fragment>
                      );
                    })}
                  </fieldset>
                )}
              </div>
              {/* Módulos ao lado de Atividades e Contato (5 + 4 + 3 = 12), com alturas alinhadas */}
              {g.id === 'contato' && lateral}
            </Fragment>
          ))}
        </div>
        {rodapeAlvo === undefined ? <div className="barra-acoes rodape-cartao">{barra}</div> : rodapeAlvo ? createPortal(barra, rodapeAlvo) : null}
        <ResultadoAcao resultado={rSalvar} chave={kSalvar} />
      </form>
    </section>
  );
}
