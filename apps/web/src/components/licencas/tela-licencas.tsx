'use client';
import { TEXTO_SEM_PRAZO } from '@macuxierp/core/web';
import type { FichaAssinatura, LicencaModuloPlataforma, ModuloId, Plano } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import {
  Dialogo,
  DialogoMotivo,
  FaixaPendencias,
  MenuAcoes,
  ResultadoAcao,
  TabelaDensa,
  useResultado,
  type AcaoMenu,
  type ColunaTabela,
} from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { alterarAssinaturaBkoAcao, alterarModulosAcao, trocarPlanoAcao } from '@/lib/acoes-cliente';
import {
  alternar,
  ativosDe,
  dependentesLigados,
  linhasModulos,
  mudancasDe,
  nomeModulo,
  pendenciasDe,
  type Dependencia,
} from '@/lib/config/modulos';
import { MANIFESTOS } from '@/lib/manifestos';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import {
  CLASSE_SELO_SITUACAO,
  ROTULO_SITUACAO_LINHA,
  formatarContratadas,
  formatarReaisCentavos,
  formatarUsuariosModulo,
  montarLinhasPlataforma,
  montarModeloComercialLicencas,
  nomesModulosInclusos,
  quantidadesSalvasDaAssinatura,
  resumoFranquiaPlano,
  type LinhaLicencaComercial,
  type LinhaLicencaTela,
  type UsuarioResumoLicenca,
} from './modelo-licencas';
import { ModalTrocarPlano } from './modal-trocar-plano';

export interface PropsTelaLicencasPlataforma {
  modo: 'plataforma';
  empresaId: string;
  empresaNome: string;
  empresaCodigo?: string | null;
  fuso: string;
  editavel: boolean;
  modulosSalvos: readonly LicencaModuloPlataforma[];
  usuarios: readonly UsuarioResumoLicenca[] | null;
  deps: readonly Dependencia[];
  planosAtivos: boolean;
  assinatura: FichaAssinatura | null;
  planos: readonly Plano[];
}

export interface PropsTelaLicencasBko {
  modo: 'bko';
  fuso: string;
  linhas: readonly LinhaLicencaTela[];
  assinatura: FichaAssinatura | null;
  planos?: readonly Plano[];
  modulosAtivos?: readonly ModuloId[];
  podeVerUsuarios: boolean;
  editavel?: boolean;
}

export type PropsTelaLicencas = PropsTelaLicencasPlataforma | PropsTelaLicencasBko;

const textoLimiteResumo = (emUso: number, contratado: number | null) =>
  contratado === null ? `${emUso} · Ilimitado` : `${emUso} de ${contratado}`;

/**
 * Tela compartilhada de Licenças (Superadmin `/plataforma/licencas` e BKO `/empresa/licencas`).
 * - Tabela Padrão Modelo 1 (cabeçalho Azul Noite `#1E3350`, `th 12px` uppercase, 100% largura) com Stepper `− [qtd] +`
 *   em todas as linhas comerciais e `<MenuAcoes>` na última coluna.
 * - Aumentar/diminuir steppers NUNCA altera o tipo do plano; o excedente entra em ADICIONAIS (+15% HALF_UP).
 * - Selo só na exceção (`SYS-07`): `Regular` em texto limpo (ZERO badge verde); selos apenas para exceções.
 * - Bloco de Totais com 4 KPIs ocupando 100% horizontal (MENOS É MAIS) + barra única no rodapé (`.rodape-pagina`).
 */
export function TelaLicencas(props: PropsTelaLicencas) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();

  const empresaIdProp = props.modo === 'plataforma' ? props.empresaId : null;
  const modulosSalvos = props.modo === 'plataforma' ? props.modulosSalvos : null;
  const usuariosProp = props.modo === 'plataforma' ? props.usuarios : null;
  const deps = props.modo === 'plataforma' ? props.deps : null;
  const linhasBkoProp = props.modo === 'bko' ? props.linhas : null;
  const assinaturaInicial = props.assinatura;
  const planosLista = props.planos ?? [];
  const editavel = props.modo === 'plataforma' ? props.editavel : (props.editavel ?? props.podeVerUsuarios);

  const [assinaturaAtual, setAssinaturaAtual] = useState<FichaAssinatura | null>(assinaturaInicial);
  const [quantidades, setQuantidades] = useState<Record<string, number>>(() =>
    assinaturaInicial ? quantidadesSalvasDaAssinatura(assinaturaInicial) : {},
  );
  const [marcados, setMarcados] = useState<Set<ModuloId>>(() => ativosDe(modulosSalvos ?? []));
  const [camposErro, setCamposErro] = useState<Record<string, string>>({});
  const [desligarAlvo, setDesligarAlvo] = useState<{ modulo: ModuloId; dependentes: ModuloId[] } | null>(null);
  const [modalAdicionarAberto, setModalAdicionarAberto] = useState(false);
  const [modalPlanoAberto, setModalPlanoAberto] = useState(false);
  const [detalheLinha, setDetalheLinha] = useState<LinhaLicencaTela | null>(null);

  useEffect(() => {
    setAssinaturaAtual(assinaturaInicial);
    setQuantidades(assinaturaInicial ? quantidadesSalvasDaAssinatura(assinaturaInicial) : {});
  }, [assinaturaInicial]);

  useEffect(() => {
    if (modulosSalvos !== null) {
      setMarcados(ativosDe(modulosSalvos));
      setCamposErro({});
    }
  }, [empresaIdProp, modulosSalvos]);

  const mudancasModulos = useMemo(
    () => (modulosSalvos !== null ? mudancasDe(modulosSalvos, marcados) : []),
    [modulosSalvos, marcados],
  );

  const modulosAtivosComercial = useMemo<readonly ModuloId[] | undefined>(() => {
    if (props.modo === 'plataforma') {
      return [...marcados];
    }
    return props.modulosAtivos;
  }, [props.modo, marcados, props]);

  const modeloComercial = useMemo(() => {
    if (!assinaturaAtual) return null;
    return montarModeloComercialLicencas({
      assinatura: assinaturaAtual,
      quantidades,
      modulosAtivos: modulosAtivosComercial,
    });
  }, [assinaturaAtual, quantidades, modulosAtivosComercial]);

  const linhasLegado = useMemo<LinhaLicencaTela[]>(() => {
    if (assinaturaAtual) return [];
    if (linhasBkoProp !== null) return [...linhasBkoProp];
    return montarLinhasPlataforma({
      modulosSalvos: modulosSalvos ?? [],
      marcados,
      usuarios: usuariosProp,
      assinatura: null,
      manifestos: MANIFESTOS,
    });
  }, [assinaturaAtual, linhasBkoProp, modulosSalvos, usuariosProp, marcados]);

  const disponiveisParaAdicionar = useMemo(() => {
    if (deps === null) return [];
    return linhasModulos(marcados, deps).filter((l) => !l.marcado);
  }, [marcados, deps]);

  const avulsosZerados = useMemo(
    () => (modeloComercial ? modeloComercial.linhas.filter((l) => l.tipo === 'avulso' && (l.contratadas ?? 0) === 0) : []),
    [modeloComercial],
  );

  const pendencias = useMemo(
    () => (deps !== null ? pendenciasDe(camposErro, marcados, deps) : []),
    [camposErro, marcados, deps],
  );

  const alteracoesTotais = (modeloComercial?.alteracoesPendentes ?? 0) + mudancasModulos.length;
  const excedidas = modeloComercial?.excedidas ?? [];

  const alterarQtdStepper = (linha: LinhaLicencaComercial, delta: number) => {
    if (!editavel || !linha.podeAjustarStepper || linha.piso === null || linha.contratadas === null) return;
    const prox = Math.max(linha.piso, linha.contratadas + delta);
    if (prox === linha.contratadas) return;
    limpar();
    setQuantidades((prev) => ({ ...prev, [linha.id]: prox }));
  };

  const definirQtdStepper = (id: string, valor: number) => {
    if (!editavel) return;
    limpar();
    setQuantidades((prev) => ({ ...prev, [id]: Math.max(0, Math.trunc(valor)) }));
  };

  const descartarAlteracoes = () => {
    limpar();
    setCamposErro({});
    if (assinaturaAtual) {
      setQuantidades(quantidadesSalvasDaAssinatura(assinaturaAtual));
    }
    if (modulosSalvos !== null) {
      setMarcados(ativosDe(modulosSalvos));
    }
  };

  const aplicarModulo = (modulo: ModuloId, ligar: boolean) => {
    if (deps === null) return;
    limpar();
    setCamposErro({});
    setMarcados((atual) => alternar(modulo, ligar, atual, deps));
  };

  const solicitarDesligar = (modulo: ModuloId) => {
    if (deps === null) return;
    const dependentes = dependentesLigados(modulo, marcados, deps);
    if (dependentes.length > 0) setDesligarAlvo({ modulo, dependentes });
    else aplicarModulo(modulo, false);
  };

  const salvarAlteracoes = () => {
    if (!editavel || pendente || alteracoesTotais === 0 || excedidas.length > 0) return;
    limpar();
    iniciar(async () => {
      // 1. Se houve alteração nos steppers de licenças/adicionais (mantém o MESMO plano_id!).
      if (assinaturaAtual && modeloComercial && modeloComercial.alteracoesPendentes > 0) {
        const entrada = {
          plano_id: assinaturaAtual.plano.id,
          ciclo: assinaturaAtual.ciclo,
          adicionais: modeloComercial.adicionaisAtuais,
          vendedores_fdv: assinaturaAtual.plano.modalidade === 'combo_fdv' ? (assinaturaAtual.vendedores_fdv ?? 0) : null,
        };
        const rAss =
          props.modo === 'plataforma'
            ? await trocarPlanoAcao(props.empresaId, entrada)
            : await alterarAssinaturaBkoAcao(entrada);
        if (!rAss.ok) {
          mostrar(resultadoErro(rAss.erro || 'Não foi possível salvar as alterações de licenças agora.'));
          return;
        }
        setAssinaturaAtual(rAss.valor);
        setQuantidades(quantidadesSalvasDaAssinatura(rAss.valor));
      }

      // 2. No Superadmin, se também houve alteração de módulos legados/extras.
      if (props.modo === 'plataforma' && deps !== null && mudancasModulos.length > 0) {
        const rMod = await alterarModulosAcao(props.empresaId, mudancasModulos);
        setCamposErro(rMod.ok ? {} : rMod.campos);
        if (!rMod.ok) {
          if (pendenciasDe(rMod.campos, marcados, deps).length === 0) {
            mostrar(resultadoErro(rMod.erro || 'Não foi possível salvar os módulos agora.'));
          }
          return;
        }
      }

      mostrar(resultadoSucesso('Alterações de licenças salvas.'));
      router.refresh();
    });
  };

  const navegarPlataformaEmpresa = (empresaId: string, destino: string) => {
    router.push(`/plataforma/sessao/empresa/${encodeURIComponent(empresaId)}?destino=${encodeURIComponent(destino)}`);
  };

  const navegarGerenciar = (alvo: LinhaLicencaComercial['alvoGerenciar']) => {
    if (props.modo === 'plataforma') {
      if (alvo === 'usuarios') navegarPlataformaEmpresa(props.empresaId, '/acesso/usuarios');
      else if (alvo === 'filiais') navegarPlataformaEmpresa(props.empresaId, '/cadastros/filiais');
      else navegarPlataformaEmpresa(props.empresaId, '/empresa/integracao?aba=api');
    } else {
      if (alvo === 'usuarios') router.push('/acesso/usuarios');
      else if (alvo === 'filiais') router.push('/cadastros/filiais');
      else router.push('/empresa/integracao');
    }
  };

  const acoesDaLinhaComercial = (linha: LinhaLicencaComercial): AcaoMenu[] => {
    const acoes: AcaoMenu[] = [];
    const podeIrGerenciar =
      props.modo === 'plataforma' || linha.alvoGerenciar !== 'usuarios' || props.podeVerUsuarios;
    if (podeIrGerenciar) {
      acoes.push({
        chave: 'gerenciar',
        rotulo: linha.rotuloGerenciar,
        aoAcionar: () => navegarGerenciar(linha.alvoGerenciar),
      });
    }
    if (editavel && linha.podeAjustarStepper) {
      if (linha.tipo === 'avulso') {
        acoes.push({
          chave: 'zerar',
          rotulo: 'Zerar módulo',
          perigo: true,
          desabilitado: pendente || (linha.contratadas ?? 0) === 0,
          aoAcionar: () => definirQtdStepper(linha.id, 0),
        });
      } else if (linha.franquiaPlano !== null) {
        acoes.push({
          chave: 'repor',
          rotulo: `Voltar à franquia (${linha.franquiaPlano})`,
          desabilitado: pendente || linha.contratadas === linha.franquiaPlano,
          aoAcionar: () => definirQtdStepper(linha.id, linha.franquiaPlano ?? 0),
        });
      }
    }
    return acoes;
  };

  const acoesDaLinhaLegado = (linha: LinhaLicencaTela): AcaoMenu[] => {
    const acoes: AcaoMenu[] = [];
    if (props.modo === 'plataforma') {
      acoes.push({
        chave: 'usuarios',
        rotulo: 'Ver usuários',
        aoAcionar: () => navegarPlataformaEmpresa(props.empresaId, '/acesso/usuarios'),
      });
      if (props.planosAtivos && props.editavel && planosLista.length > 0) {
        acoes.push({
          chave: 'plano',
          rotulo: 'Gerenciar plano',
          desabilitado: pendente,
          aoAcionar: () => setModalPlanoAberto(true),
        });
      }
      if (props.editavel) {
        if (linha.ativo) {
          acoes.push({
            chave: 'inativar',
            rotulo: 'Inativar módulo',
            perigo: true,
            desabilitado: pendente,
            aoAcionar: () => solicitarDesligar(linha.modulo),
          });
        } else {
          const info = linhasModulos(marcados, deps ?? []).find((x) => x.modulo === linha.modulo);
          acoes.push({
            chave: 'ativar',
            rotulo: 'Ativar módulo',
            desabilitado: pendente ? true : info?.desabilitado ? (info.motivo ?? true) : false,
            aoAcionar: () => aplicarModulo(linha.modulo, true),
          });
        }
      }
    } else {
      if (props.podeVerUsuarios) {
        acoes.push({
          chave: 'usuarios',
          rotulo: 'Ver usuários',
          aoAcionar: () => router.push('/acesso/usuarios'),
        });
      }
      acoes.push({
        chave: 'detalhes',
        rotulo: 'Ver detalhes',
        aoAcionar: () => setDetalheLinha(linha),
      });
    }
    return acoes;
  };

  const colunasLegado: ColunaTabela<LinhaLicencaTela>[] = [
    {
      id: 'modulo',
      titulo: 'Módulo',
      celula: (l) => (
        <span className="licenca-modulo-celula">
          <strong>{l.nome}</strong>
          {l.pendente && <span className="apoio"> · Não salvo</span>}
        </span>
      ),
    },
    {
      id: 'usuarios',
      titulo: 'Usuários',
      celula: (l) => <span className="num sem-quebra">{formatarUsuariosModulo(l.usuariosEmUso)}</span>,
    },
    {
      id: 'contratadas',
      titulo: 'Contratadas',
      celula: (l) => <span className="num sem-quebra">{formatarContratadas(l.contratadas)}</span>,
    },
    {
      id: 'situacao',
      titulo: 'Situação',
      tipo: 'status',
      celula: (l) => {
        if (l.situacao === 'regular') {
          return <span className="situacao-ativa-texto">{ROTULO_SITUACAO_LINHA[l.situacao]}</span>;
        }
        return <span className={`selo ${CLASSE_SELO_SITUACAO[l.situacao]}`}>{ROTULO_SITUACAO_LINHA[l.situacao]}</span>;
      },
    },
    {
      id: 'acoes',
      titulo: 'Ações',
      celula: (l) => <MenuAcoes rotuloLinha={l.nome} acoes={acoesDaLinhaLegado(l)} />,
    },
  ];

  const podeTrocarPlano =
    editavel &&
    planosLista.length > 0 &&
    (props.modo === 'bko' ? Boolean(assinaturaAtual) : props.planosAtivos);

  const podeAbrirAdicionarModulo =
    editavel &&
    ((props.modo === 'plataforma' && disponiveisParaAdicionar.length > 0) || avulsosZerados.length > 0);

  const modulosInclusosTexto = assinaturaAtual ? nomesModulosInclusos(assinaturaAtual.plano).join(', ') : '';

  const rotuloPlanoCabecalho = assinaturaAtual
    ? assinaturaAtual.plano.cobranca
      ? `Plano ${assinaturaAtual.plano.nome} · ${formatarReaisCentavos(assinaturaAtual.plano.preco_mensal_centavos)}/mês`
      : `Plano ${assinaturaAtual.plano.nome} · Sem cobrança`
    : null;

  const metaCabecalho = assinaturaAtual
    ? assinaturaAtual.plano.cobranca
      ? `Ciclo ${assinaturaAtual.ciclo === 'anual' ? 'anual' : 'mensal'} · Anual com ${assinaturaAtual.plano.meses_gratis_anual} meses grátis · NF-e ilimitada`
      : 'Uso interno · NF-e ilimitada'
    : null;

  return (
    <div className="lic-pagina">
      <div className="licencas-cabecalho">
        <div className="licencas-cabecalho-linha">
          <div className="licencas-titulo-linha">
            <h1>Licenças</h1>
            {rotuloPlanoCabecalho && <span className="licencas-plano-selo">{rotuloPlanoCabecalho}</span>}
            {assinaturaAtual?.teste_vencido && <span className="selo selo-erro">Teste vencido</span>}
          </div>
          {metaCabecalho && <p className="licencas-meta">{metaCabecalho}</p>}
        </div>
        {props.modo === 'plataforma' && (
          <p className="apoio licencas-contexto">
            {props.empresaNome}
            {props.empresaCodigo ? (
              <>
                {' '}
                · <span className="licencas-codigo">{props.empresaCodigo}</span>
              </>
            ) : null}
          </p>
        )}
      </div>

      {pendencias.length > 0 && <FaixaPendencias itens={pendencias} />}

      {/* BLOCO DE EXCEÇÕES — exibido somente quando há linha excedida (emUso > contratadas) */}
      {excedidas.length > 0 && (
        <section className="lic-bloco-criticas" aria-labelledby="titulo-excecoes-licencas" role="alert">
          <div className="lic-criticas-cab">
            <h2 id="titulo-excecoes-licencas" className="lic-criticas-titulo">
              Ajuste necessário antes de salvar ({excedidas.length})
            </h2>
          </div>
          <ul className="lic-criticas-lista">
            {excedidas.map((l) => {
              const contratadasNum = l.contratadas ?? 0;
              const excesso = l.emUso - contratadasNum;
              const rotuloUn = excesso === 1 ? l.entidadeSingular : l.entidadePlural;
              return (
                <li key={l.id} className="lic-critica-linha">
                  <div className="lic-critica-principal">
                    <span className="lic-critica-codigo">LICENCA_EXCEDIDA</span>
                    <span className="lic-critica-msg">
                      <strong>{l.nome}:</strong> {l.emUso} em uso para {contratadasNum} contratadas. Ajuste a quantidade ou
                      inative {excesso} {rotuloUn} em Ações ▾ → {l.rotuloGerenciar}.
                    </span>
                  </div>
                  <span className="lic-critica-status">
                    {excesso} {rotuloUn} acima
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* TABELA MODELO 1 — MODO COMERCIAL (COM ASSINATURA) OU MODO LEGADO (SEM ASSINATURA) */}
      {assinaturaAtual && modeloComercial ? (
        <>
          <section className="lic-painel" aria-labelledby="titulo-tabela-licencas">
            <div className="lic-painel-topo">
              <h2 id="titulo-tabela-licencas" className="lic-painel-titulo">
                Licenças e módulos contratados
              </h2>
              {modulosInclusosTexto && (
                <span className="lic-painel-meta">Inclusos no plano: {modulosInclusosTexto}</span>
              )}
            </div>

            <div className="tabela-rolavel com-sinal-rolagem">
              <table className="mx-tabela lic-tabela">
                <thead>
                  <tr>
                    <th scope="col">Módulo / Licença</th>
                    <th scope="col" className="lic-col-num">
                      Em uso
                    </th>
                    <th scope="col" className="lic-col-centro">
                      Contratadas
                    </th>
                    <th scope="col" className="lic-col-centro">
                      Adicionais
                    </th>
                    <th scope="col" className="lic-col-num">
                      Unit. adicional
                    </th>
                    <th scope="col" className="lic-col-num">
                      Subtotal
                    </th>
                    <th scope="col">Situação</th>
                    <th scope="col" className="lic-col-num">
                      Ações
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {modeloComercial.linhas.map((l) => {
                    const trClasse = l.excedida
                      ? 'lic-linha-excecao-erro'
                      : l.situacao === 'no_limite'
                        ? 'lic-linha-excecao'
                        : l.alterado
                          ? 'lic-linha-alterada'
                          : '';
                    const desabMenos =
                      !editavel || pendente || l.contratadas === null || l.piso === null || l.contratadas <= l.piso;
                    const dicaMenos =
                      l.tipo === 'plano' && l.piso !== null && l.contratadas !== null && l.contratadas <= l.piso
                        ? `Franquia mínima do Plano ${assinaturaAtual.plano.nome} (${l.piso} un). Para reduzir, use Trocar plano.`
                        : `Diminuir ${l.nome}`;
                    const dicaMais = `Aumentar ${l.nome}`;

                    return (
                      <tr key={l.id} className={trClasse} data-linha={l.id}>
                        <td>
                          <div className="lic-celula">
                            <span className="lic-nome">{l.nome}</span>
                            <span className="lic-sub">{l.subtitulo}</span>
                          </div>
                        </td>
                        <td className="lic-col-num num">{l.emUso}</td>
                        <td className="lic-col-centro">
                          {l.podeAjustarStepper && l.contratadas !== null ? (
                            <div className={`lic-stepper${l.alterado ? ' lic-stepper--alterado' : ''}`}>
                              <button
                                type="button"
                                className="lic-stepper-btn"
                                disabled={desabMenos}
                                title={dicaMenos}
                                aria-label={dicaMenos}
                                onClick={() => alterarQtdStepper(l, -1)}
                              >
                                −
                              </button>
                              <span className="lic-stepper-val">{l.contratadas}</span>
                              <button
                                type="button"
                                className="lic-stepper-btn"
                                disabled={!editavel || pendente}
                                title={dicaMais}
                                aria-label={dicaMais}
                                onClick={() => alterarQtdStepper(l, 1)}
                              >
                                +
                              </button>
                            </div>
                          ) : (
                            <span className="num sem-quebra">{formatarContratadas(l.contratadas)}</span>
                          )}
                        </td>
                        <td className="lic-col-centro">
                          {l.qtdAdicionais > 0 ? (
                            <span className="lic-adicional-pos">+{l.qtdAdicionais}</span>
                          ) : (
                            <span className="lic-adicional-zero">—</span>
                          )}
                        </td>
                        <td className="lic-col-num num">
                          {l.unitAdicionalCentavos > 0 ? formatarReaisCentavos(l.unitAdicionalCentavos) : '—'}
                        </td>
                        <td className="lic-col-num">
                          {l.tipo === 'plano' && l.qtdAdicionais === 0 ? (
                            <span className="lic-subtotal-incluso">Incluso no plano</span>
                          ) : (
                            <span className="lic-subtotal-valor num">{formatarReaisCentavos(l.subtotalCentavos)}</span>
                          )}
                        </td>
                        <td>
                          {l.situacao === 'regular' ? (
                            <span className="situacao-ativa-texto">{ROTULO_SITUACAO_LINHA[l.situacao]}</span>
                          ) : (
                            <span className={`selo ${CLASSE_SELO_SITUACAO[l.situacao]}`}>
                              {ROTULO_SITUACAO_LINHA[l.situacao]}
                            </span>
                          )}
                        </td>
                        <td className="lic-col-num">
                          <MenuAcoes rotuloLinha={l.nome} acoes={acoesDaLinhaComercial(l)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* BLOCO DE TOTAIS — 4 CARTÕES KPI OCUPANDO 100% HORIZONTAL (MENOS É MAIS) */}
          <section className="lic-grade-kpis" aria-label="Resumo financeiro mensal">
            <div className="lic-kpi-card">
              <span className="lic-kpi-rotulo">Plano atual</span>
              <span className="lic-kpi-valor num">{formatarReaisCentavos(modeloComercial.resumo.planoBaseCentavos)}/mês</span>
              <span className="lic-kpi-apoio">
                Plano {assinaturaAtual.plano.nome} · {resumoFranquiaPlano(assinaturaAtual.plano)}
              </span>
            </div>

            <div className="lic-kpi-card">
              <span className="lic-kpi-rotulo">Licenças adicionais (+15%)</span>
              <span className="lic-kpi-valor num">
                {formatarReaisCentavos(modeloComercial.resumo.adicionaisPacoteCentavos)}/mês
              </span>
              <span className="lic-kpi-apoio">
                {modeloComercial.resumo.qtdAdicionaisPacote > 0
                  ? `+${modeloComercial.resumo.qtdAdicionaisPacote} ${modeloComercial.resumo.qtdAdicionaisPacote === 1 ? 'licença' : 'licenças'} (${modeloComercial.detalhesAdicionais.join(', ')})`
                  : 'Sem licenças acima da franquia'}
              </span>
            </div>

            <div className="lic-kpi-card">
              <span className="lic-kpi-rotulo">Módulos avulsos</span>
              <span className="lic-kpi-valor num">
                {formatarReaisCentavos(modeloComercial.resumo.modulosAvulsosCentavos)}/mês
              </span>
              <span className="lic-kpi-apoio">
                {modeloComercial.detalhesAvulsos.length > 0
                  ? modeloComercial.detalhesAvulsos.join(' · ')
                  : 'Nenhum módulo avulso ativo'}
              </span>
            </div>

            <div className="lic-kpi-card lic-kpi-total">
              <span className="lic-kpi-rotulo">Total mensal</span>
              <span className="lic-kpi-valor num">
                {formatarReaisCentavos(modeloComercial.resumo.totalMensalCentavos)}/mês
              </span>
              <span className="lic-kpi-apoio">Plano {assinaturaAtual.plano.nome} + adicionais + módulos</span>
            </div>
          </section>
        </>
      ) : (
        <div className="cartao-tabela">
          <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor cabeca-acoes-so-leitor tabela-licencas">
            <TabelaDensa
              colunas={colunasLegado}
              linhas={linhasLegado}
              chaveLinha={(l) => l.modulo}
              legenda="Módulos e licenças contratadas"
              textoVazio={
                props.modo === 'plataforma'
                  ? 'Nenhum módulo ativo além da base. Use "+ Adicionar módulo" no rodapé para ativar.'
                  : 'Nenhum módulo licenciado para esta empresa.'
              }
            />
          </div>
        </div>
      )}

      {/* BARRA ÚNICA DE AÇÕES NO RODAPÉ */}
      {props.modo === 'plataforma' || assinaturaAtual ? (
        <div className="rodape-pagina lic-rodape-acoes" role="region" aria-label="Ações da página">
          <button
            type="button"
            className="mx-botao"
            disabled={!editavel || pendente || alteracoesTotais === 0 || excedidas.length > 0}
            onClick={salvarAlteracoes}
          >
            {pendente ? 'Salvando…' : 'Salvar alterações'}
          </button>

          {podeTrocarPlano && (
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={pendente}
              onClick={() => setModalPlanoAberto(true)}
            >
              {assinaturaAtual ? 'Trocar plano' : 'Definir plano'}
            </button>
          )}

          {podeAbrirAdicionarModulo && (
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={pendente}
              onClick={() => setModalAdicionarAberto(true)}
            >
              + Adicionar módulo
            </button>
          )}

          <span className="lic-rodape-pendentes" role="status" aria-live="polite">
            {alteracoesTotais > 0
              ? alteracoesTotais === 1
                ? '1 alteração pendente'
                : `${alteracoesTotais} alterações pendentes`
              : 'Sem alterações pendentes'}
          </span>

          <ResultadoAcao resultado={resultado} chave={chaveResultado} />

          {alteracoesTotais > 0 && (
            <button
              type="button"
              className="mx-botao-secundario lic-btn-descartar"
              disabled={pendente}
              onClick={descartarAlteracoes}
            >
              Descartar
            </button>
          )}
        </div>
      ) : (
        <p className="apoio">Para alterar módulos ou trocar de plano, fale com a Macuxi.</p>
      )}

      {/* MODAL + ADICIONAR MÓDULO */}
      {modalAdicionarAberto && (
        <Dialogo
          titulo="Adicionar módulo"
          aoFechar={() => setModalAdicionarAberto(false)}
          rodape={
            <div className="barra-acoes">
              <button type="button" className="mx-botao-secundario" onClick={() => setModalAdicionarAberto(false)}>
                Fechar
              </button>
            </div>
          }
        >
          {avulsosZerados.length === 0 && disponiveisParaAdicionar.length === 0 ? (
            <p className="apoio">Todos os módulos disponíveis já estão ativos para esta empresa.</p>
          ) : (
            <ul className="lista-modulos-modal">
              {avulsosZerados.map((item) => (
                <li key={item.id} className="item-modulo-modal">
                  <div className="item-modulo-info">
                    <strong>{item.nome}</strong>
                    <span className="apoio">
                      {item.subtitulo} · {formatarReaisCentavos(item.unitAdicionalCentavos)}/mês
                    </span>
                  </div>
                  <button
                    type="button"
                    className="mx-botao-secundario"
                    disabled={pendente}
                    onClick={() => {
                      definirQtdStepper(item.id, 1);
                      setModalAdicionarAberto(false);
                    }}
                  >
                    Adicionar
                  </button>
                </li>
              ))}
              {props.modo === 'plataforma' &&
                disponiveisParaAdicionar.map((item) => (
                  <li key={item.modulo} className="item-modulo-modal">
                    <div className="item-modulo-info">
                      <strong>{nomeModulo(item.modulo)}</strong>
                      {item.motivo && <span className="apoio">{item.motivo}</span>}
                    </div>
                    <button
                      type="button"
                      className="mx-botao-secundario"
                      disabled={item.desabilitado || pendente}
                      onClick={() => {
                        aplicarModulo(item.modulo, true);
                        setModalAdicionarAberto(false);
                      }}
                    >
                      Adicionar
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </Dialogo>
      )}

      {props.modo === 'plataforma' && desligarAlvo && (
        <DialogoMotivo
          titulo={`Inativar ${nomeModulo(desligarAlvo.modulo)}?`}
          aviso={`Também serão inativados: ${desligarAlvo.dependentes.map(nomeModulo).join(', ')}.`}
          semTexto
          rotuloConfirmar="Inativar"
          rotuloFechar="Manter ativo"
          destrutivo
          aoConfirmar={() => {
            aplicarModulo(desligarAlvo.modulo, false);
            setDesligarAlvo(null);
          }}
          aoCancelar={() => setDesligarAlvo(null)}
        />
      )}

      {modalPlanoAberto && (
        <ModalTrocarPlano
          empresaId={props.modo === 'plataforma' ? props.empresaId : undefined}
          assinatura={assinaturaAtual}
          planos={planosLista}
          aoSalvar={(atualizada) => {
            setAssinaturaAtual(atualizada);
            setQuantidades(quantidadesSalvasDaAssinatura(atualizada));
            setModalPlanoAberto(false);
            mostrar(resultadoSucesso(`Plano atualizado para ${atualizada.plano.nome}.`));
            router.refresh();
          }}
          aoFechar={() => setModalPlanoAberto(false)}
        />
      )}

      {props.modo === 'bko' && detalheLinha && (
        <Dialogo
          titulo={detalheLinha.nome}
          aoFechar={() => setDetalheLinha(null)}
          rodape={
            <div className="barra-acoes">
              <button type="button" className="mx-botao-secundario" onClick={() => setDetalheLinha(null)}>
                Fechar
              </button>
            </div>
          }
        >
          <dl className="dados-licenca-detalhe">
            <div>
              <dt>Situação</dt>
              <dd>{ROTULO_SITUACAO_LINHA[detalheLinha.situacao]}</dd>
            </div>
            <div>
              <dt>Válido até</dt>
              <dd className="num">
                {detalheLinha.validoAte === undefined
                  ? '—'
                  : detalheLinha.validoAte
                    ? formatarDataHora(detalheLinha.validoAte, props.fuso)
                    : TEXTO_SEM_PRAZO}
              </dd>
            </div>
            {assinaturaAtual && (
              <>
                <div>
                  <dt>Plano</dt>
                  <dd>{assinaturaAtual.plano.nome}</dd>
                </div>
                <div>
                  <dt>Usuários ativos</dt>
                  <dd className="num">
                    {textoLimiteResumo(assinaturaAtual.usuarios.em_uso, assinaturaAtual.usuarios.contratado)}
                  </dd>
                </div>
                <div>
                  <dt>Filiais emissoras</dt>
                  <dd className="num">
                    {textoLimiteResumo(
                      assinaturaAtual.filiais_emissoras.em_uso,
                      assinaturaAtual.filiais_emissoras.contratado,
                    )}
                  </dd>
                </div>
              </>
            )}
          </dl>
        </Dialogo>
      )}
    </div>
  );
}
