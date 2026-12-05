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
import { alterarModulosAcao } from '@/lib/acoes-cliente';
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
  formatarUsuariosModulo,
  montarLinhasPlataforma,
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
  podeVerUsuarios: boolean;
}

export type PropsTelaLicencas = PropsTelaLicencasPlataforma | PropsTelaLicencasBko;

const textoLimiteResumo = (emUso: number, contratado: number | null) =>
  contratado === null ? `${emUso} · Ilimitado` : `${emUso} de ${contratado}`;

/**
 * Tela compartilhada de Licenças (Superadmin `/plataforma/licencas` e BKO `/empresa/licencas`).
 * - Tabela Padrão Modelo 1 (`TabelaDensa` + `<MenuAcoes>` na última coluna, zero botão solto em célula de tabela).
 * - Selo só na exceção (`SYS-07`): `Regular` em texto limpo; selos apenas para `No limite`, `Excedida`, `Vencida` e `Inativa`.
 * - Barra única no rodapé (`.rodape-pagina`, estática no mobile ≤ 640 px), 1 único botão primário à esquerda.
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

  const [assinaturaAtual, setAssinaturaAtual] = useState<FichaAssinatura | null>(assinaturaInicial);
  const [marcados, setMarcados] = useState<Set<ModuloId>>(() => ativosDe(modulosSalvos ?? []));
  const [camposErro, setCamposErro] = useState<Record<string, string>>({});
  const [desligarAlvo, setDesligarAlvo] = useState<{ modulo: ModuloId; dependentes: ModuloId[] } | null>(null);
  const [modalAdicionarAberto, setModalAdicionarAberto] = useState(false);
  const [modalPlanoAberto, setModalPlanoAberto] = useState(false);
  const [detalheLinha, setDetalheLinha] = useState<LinhaLicencaTela | null>(null);

  useEffect(() => {
    setAssinaturaAtual(assinaturaInicial);
  }, [assinaturaInicial]);

  useEffect(() => {
    if (modulosSalvos !== null) {
      setMarcados(ativosDe(modulosSalvos));
      setCamposErro({});
    }
  }, [empresaIdProp, modulosSalvos]);

  const mudancas = useMemo(
    () => (modulosSalvos !== null ? mudancasDe(modulosSalvos, marcados) : []),
    [modulosSalvos, marcados],
  );

  const linhas = useMemo<LinhaLicencaTela[]>(() => {
    if (linhasBkoProp !== null) return [...linhasBkoProp];
    return montarLinhasPlataforma({
      modulosSalvos: modulosSalvos ?? [],
      marcados,
      usuarios: usuariosProp,
      assinatura: assinaturaAtual,
      manifestos: MANIFESTOS,
    });
  }, [linhasBkoProp, modulosSalvos, usuariosProp, marcados, assinaturaAtual]);

  const disponiveisParaAdicionar = useMemo(() => {
    if (deps === null) return [];
    return linhasModulos(marcados, deps).filter((l) => !l.marcado);
  }, [marcados, deps]);

  const pendencias = useMemo(
    () => (deps !== null ? pendenciasDe(camposErro, marcados, deps) : []),
    [camposErro, marcados, deps],
  );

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

  const salvarModulos = () => {
    if (props.modo !== 'plataforma' || deps === null || mudancas.length === 0) return;
    limpar();
    iniciar(async () => {
      const r = await alterarModulosAcao(props.empresaId, mudancas);
      setCamposErro(r.ok ? {} : r.campos);
      if (r.ok) {
        mostrar(resultadoSucesso('Licenças salvas.'));
        router.refresh();
      } else if (pendenciasDe(r.campos, marcados, deps).length === 0) {
        mostrar(resultadoErro(r.erro || 'Não foi possível salvar as licenças agora.'));
      }
    });
  };

  const acoesDaLinha = (linha: LinhaLicencaTela): AcaoMenu[] => {
    const acoes: AcaoMenu[] = [];
    if (props.modo === 'plataforma') {
      acoes.push({
        chave: 'usuarios',
        rotulo: 'Ver usuários',
        aoAcionar: () => router.push(`/plataforma/empresas/${props.empresaId}#usuarios`),
      });
      if (props.planosAtivos && props.editavel && props.planos.length > 0) {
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

  const colunas: ColunaTabela<LinhaLicencaTela>[] = [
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
      celula: (l) => <MenuAcoes rotuloLinha={l.nome} acoes={acoesDaLinha(l)} />,
    },
  ];

  const podeGerenciarPlano = props.modo === 'plataforma' && props.planosAtivos && props.editavel && props.planos.length > 0;
  const podeAdicionarModulo = props.modo === 'plataforma' && props.editavel && disponiveisParaAdicionar.length > 0;

  return (
    <>
      <div className="licencas-cabecalho">
        <div className="licencas-titulo-linha">
          <h1>Licenças</h1>
          {assinaturaAtual && (
            <span className="licencas-plano-selo">Plano {assinaturaAtual.plano.nome}</span>
          )}
          {assinaturaAtual?.teste_vencido && (
            <span className="selo selo-erro">Teste vencido</span>
          )}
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

      <div className="cartao-tabela">
        <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor cabeca-acoes-so-leitor tabela-licencas">
          <TabelaDensa
            colunas={colunas}
            linhas={linhas}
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

      {props.modo === 'plataforma' ? (
        <div className="rodape-pagina" role="region" aria-label="Ações da página">
          <button
            type="button"
            className="mx-botao"
            disabled={!props.editavel || pendente || mudancas.length === 0}
            onClick={salvarModulos}
          >
            {pendente ? 'Salvando…' : 'Salvar'}
          </button>
          {podeAdicionarModulo && (
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={pendente}
              onClick={() => setModalAdicionarAberto(true)}
            >
              + Adicionar módulo
            </button>
          )}
          {podeGerenciarPlano && (
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={pendente}
              onClick={() => setModalPlanoAberto(true)}
            >
              {assinaturaAtual ? 'Trocar plano' : 'Definir plano'}
            </button>
          )}
          {mudancas.length > 0 && (
            <span className="rodape-estado apoio" role="status">
              {mudancas.length === 1 ? '1 módulo alterado' : `${mudancas.length} módulos alterados`}
            </span>
          )}
          <ResultadoAcao resultado={resultado} chave={chaveResultado} />
        </div>
      ) : (
        <p className="apoio">Para alterar módulos ou trocar de plano, fale com a Macuxi.</p>
      )}

      {props.modo === 'plataforma' && modalAdicionarAberto && (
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
          {disponiveisParaAdicionar.length === 0 ? (
            <p className="apoio">Todos os módulos já estão ativos para esta empresa.</p>
          ) : (
            <ul className="lista-modulos-modal">
              {disponiveisParaAdicionar.map((item) => (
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

      {props.modo === 'plataforma' && modalPlanoAberto && (
        <ModalTrocarPlano
          empresaId={props.empresaId}
          assinatura={assinaturaAtual}
          planos={props.planos}
          aoSalvar={(atualizada) => {
            setAssinaturaAtual(atualizada);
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
    </>
  );
}
