'use client';
import {
  BASES_PERFIL_ACESSO,
  MODULOS_MATRIZ_PERFIL,
  ROTULO_BASE_PERFIL,
  ROTULO_MODULO_MATRIZ,
  ROTULO_VERBO_MATRIZ,
  VERBOS_MATRIZ_PERFIL,
  VERBOS_NAO_APLICAVEIS_MATRIZ,
  type BasePerfilAcesso,
  type MatrizPerfisAcesso,
  type ModuloMatrizPerfil,
  type PerfilAcessoItem,
  type VerboMatrizPerfil,
} from '@macuxierp/core/contracts';
import { AsteriscoObrigatorio, Dialogo, DialogoMotivo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type AcaoMenu, type ColunaTabela } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, useTransition } from 'react';
import {
  alterarSituacaoPerfilAcessoAcao,
  criarPerfilAcessoAcao,
  editarPerfilAcessoAcao,
  excluirPerfilAcessoAcao,
} from '@/app/(shell)/acesso/perfis/acoes';
import { Selo } from '@/components/descritor/ui-cliente';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { ROTULO_NOVO } from '@/lib/descritor/cadastro';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';

export type FiltroSituacaoPerfil = 'ativos' | 'inativos' | 'todos';

export interface SnapshotFormularioPerfil {
  nome: string;
  base_perfil: BasePerfilAcesso;
  escopo: string;
  permissoes: MatrizPerfisAcesso;
}

interface EstadoFormulario extends SnapshotFormularioPerfil {
  id: string | null;
  codigo: string | null;
  nomeOriginal: string;
  inicial: SnapshotFormularioPerfil;
}

/** Regra pura (ACH-3B-06): detecta alterações não salvas no nome, perfil base, escopo ou matriz de permissões. */
export function perfilAcessoAlterado(
  inicial: SnapshotFormularioPerfil,
  atual: SnapshotFormularioPerfil,
): boolean {
  if (
    atual.nome !== inicial.nome
    || atual.base_perfil !== inicial.base_perfil
    || atual.escopo !== inicial.escopo
  ) {
    return true;
  }
  for (const mod of MODULOS_MATRIZ_PERFIL) {
    for (const verbo of VERBOS_MATRIZ_PERFIL) {
      if (atual.permissoes[mod][verbo] !== inicial.permissoes[mod][verbo]) return true;
    }
  }
  return false;
}

const FORM_ID = 'form-perfil-acesso-empresa';

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function ehPerfilPadraoBase(codigo: string): boolean {
  return (BASES_PERFIL_ACESSO as readonly string[]).includes(codigo);
}

export function verboAplicavel(modulo: ModuloMatrizPerfil, verbo: VerboMatrizPerfil): boolean {
  const nao = VERBOS_NAO_APLICAVEIS_MATRIZ[modulo];
  return !nao || !nao.includes(verbo);
}

export function matrizVazia(): MatrizPerfisAcesso {
  const out = {} as Record<ModuloMatrizPerfil, { ver: boolean; criar: boolean; editar: boolean; inativar: boolean }>;
  for (const m of MODULOS_MATRIZ_PERFIL) {
    out[m] = { ver: false, criar: false, editar: false, inativar: false };
  }
  return out as MatrizPerfisAcesso;
}

export function clonarMatriz(m: MatrizPerfisAcesso): MatrizPerfisAcesso {
  const out = {} as Record<ModuloMatrizPerfil, { ver: boolean; criar: boolean; editar: boolean; inativar: boolean }>;
  for (const mod of MODULOS_MATRIZ_PERFIL) {
    out[mod] = { ...m[mod] };
  }
  return out as MatrizPerfisAcesso;
}

/**
 * RN-CORE-60: marcar qualquer ação de escrita (criar, editar, inativar) liga automaticamente `ver`;
 * desmarcar `ver` desliga as ações de escrita daquele módulo.
 */
export function alternarPermissaoMatriz(
  matriz: MatrizPerfisAcesso,
  modulo: ModuloMatrizPerfil,
  verbo: VerboMatrizPerfil,
  marcado: boolean,
): MatrizPerfisAcesso {
  if (!verboAplicavel(modulo, verbo)) return matriz;
  const linha = { ...matriz[modulo] };
  if (verbo === 'ver') {
    linha.ver = marcado;
    if (!marcado) {
      linha.criar = false;
      linha.editar = false;
      linha.inativar = false;
    }
  } else {
    linha[verbo] = marcado;
    if (marcado) linha.ver = true;
  }
  return { ...matriz, [modulo]: linha };
}

export function filtrarPerfisAcesso(
  perfis: readonly PerfilAcessoItem[],
  busca: string,
  situacao: FiltroSituacaoPerfil,
): PerfilAcessoItem[] {
  const termo = norm(busca.trim());
  return perfis.filter((p) => {
    if (situacao === 'ativos' && !p.ativo) return false;
    if (situacao === 'inativos' && p.ativo) return false;
    if (!termo) return true;
    const origemTxt = p.origem === 'personalizado' ? 'personalizado' : 'padrao';
    return norm(`${p.nome} ${p.escopo} ${origemTxt}`).includes(termo);
  });
}

export function rotuloOpcaoBase(perfis: readonly PerfilAcessoItem[], base: BasePerfilAcesso): string {
  const ref = perfis.find((p) => p.codigo === base);
  return `${ROTULO_BASE_PERFIL[base]} (${ref?.origem === 'personalizado' ? 'atual da empresa' : 'padrão'})`;
}

function matrizDaBase(perfis: readonly PerfilAcessoItem[], base: BasePerfilAcesso): { escopo: string; permissoes: MatrizPerfisAcesso } {
  const ref = perfis.find((p) => p.codigo === base);
  if (ref) return { escopo: ref.escopo, permissoes: clonarMatriz(ref.permissoes) };
  return { escopo: '', permissoes: matrizVazia() };
}

function rotuloUsuarios(n: number): string {
  return n === 1 ? '1 usuário' : `${n} usuários`;
}

function rotuloContagem(n: number): string {
  return n === 1 ? '1 perfil' : `${n} perfis`;
}

/**
 * Acesso › Perfis de acesso (P2, P1P2-SIM aprovado 03/12/2026; prints 04..06, 08; RN-CORE-60):
 * lista dos perfis da empresa com busca, filtro Situação (Ativos / Inativos / Todos), selo só na exceção
 * ("Personalizado" e "Inativo"), Editar + Ações ▾, rodapé único com "+ Novo" e janela com matriz 7 módulos × 4 verbos.
 */
function estadoInicialNovoPerfil(perfis: readonly PerfilAcessoItem[], base: BasePerfilAcesso = 'leitura', origemCopia?: PerfilAcessoItem): EstadoFormulario {
  const modelo = origemCopia
    ? { escopo: origemCopia.escopo, permissoes: clonarMatriz(origemCopia.permissoes) }
    : matrizDaBase(perfis, base);
  const nomeInicial = origemCopia ? `${origemCopia.nome} (cópia)`.slice(0, 60) : '';
  const baseInicial = origemCopia ? origemCopia.base_perfil : base;
  return {
    id: null,
    codigo: null,
    nomeOriginal: '',
    nome: nomeInicial,
    base_perfil: baseInicial,
    escopo: modelo.escopo,
    permissoes: modelo.permissoes,
    inicial: {
      nome: nomeInicial,
      base_perfil: baseInicial,
      escopo: modelo.escopo,
      permissoes: clonarMatriz(modelo.permissoes),
    },
  };
}

export function ListaPerfisAcesso({
  perfis,
  podeGerir,
  abrirNovoInicial = false,
}: {
  perfis: readonly PerfilAcessoItem[];
  podeGerir: boolean;
  /** ACH-3B-17: abre diretamente o popup "Novo perfil" quando acessado por `?novo=1`. */
  abrirNovoInicial?: boolean;
}) {
  const router = useRouter();
  const chaves = useRef(new ChavesIdempotencia());
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const [pendente, iniciar] = useTransition();
  const [busca, setBusca] = useState('');
  const [situacao, setSituacao] = useState<FiltroSituacaoPerfil>('ativos');
  const [form, setForm] = useState<EstadoFormulario | null>(() => (abrirNovoInicial && podeGerir ? estadoInicialNovoPerfil(perfis, 'leitura') : null));
  const [chaveSlot, setChaveSlot] = useState('novo');
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [camposErro, setCamposErro] = useState<Record<string, string>>({});
  const [confirmandoSituacao, setConfirmandoSituacao] = useState<PerfilAcessoItem | null>(null);
  const [confirmandoExclusao, setConfirmandoExclusao] = useState<PerfilAcessoItem | null>(null);

  const filtrados = useMemo(() => filtrarPerfisAcesso(perfis, busca, situacao), [perfis, busca, situacao]);

  const abrirNovo = (base: BasePerfilAcesso = 'leitura', origemCopia?: PerfilAcessoItem) => {
    limpar();
    setErroForm(null);
    setCamposErro({});
    const slot = 'novo';
    chaves.current.aposResposta(slot, { ok: true });
    setChaveSlot(slot);
    setForm(estadoInicialNovoPerfil(perfis, base, origemCopia));
  };

  const abrirEditar = (p: PerfilAcessoItem) => {
    limpar();
    setErroForm(null);
    setCamposErro({});
    const slot = `editar:${p.id}`;
    chaves.current.aposResposta(slot, { ok: true });
    setChaveSlot(slot);
    setForm({
      id: p.id,
      codigo: p.codigo,
      nomeOriginal: p.nome,
      nome: p.nome,
      base_perfil: p.base_perfil,
      escopo: p.escopo,
      permissoes: clonarMatriz(p.permissoes),
      inicial: {
        nome: p.nome,
        base_perfil: p.base_perfil,
        escopo: p.escopo,
        permissoes: clonarMatriz(p.permissoes),
      },
    });
  };

  const fecharForm = () => {
    setForm(null);
    setErroForm(null);
    setCamposErro({});
  };

  const aoTrocarBase = (novaBase: BasePerfilAcesso) => {
    if (!form || form.codigo === 'administrador') return;
    const modelo = matrizDaBase(perfis, novaBase);
    setForm({
      ...form,
      base_perfil: novaBase,
      escopo: form.id === null ? modelo.escopo : form.escopo,
      permissoes: modelo.permissoes,
    });
  };

  const salvar = () => {
    if (!form) return;
    setErroForm(null);
    setCamposErro({});
    const payload = {
      nome: form.nome.trim(),
      base_perfil: form.base_perfil,
      escopo: form.escopo.trim(),
      permissoes: form.permissoes,
    };
    const ehEdicao = form.id !== null;
    const idAlvo = form.id;
    const slot = chaveSlot;
    const chave = chaves.current.de(slot);
    iniciar(async () => {
      const r = ehEdicao && idAlvo
        ? await editarPerfilAcessoAcao(idAlvo, payload, chave)
        : await criarPerfilAcessoAcao(payload, chave);
      chaves.current.aposResposta(slot, r);
      if (!r.ok) {
        setErroForm(r.erro || 'Não foi possível salvar o perfil. Confira os campos.');
        setCamposErro(r.campos ?? {});
        return;
      }
      fecharForm();
      mostrar(resultadoSucesso(ehEdicao ? 'Perfil atualizado.' : 'Perfil criado.'));
      router.refresh();
    });
  };

  const confirmarAlterarSituacao = (p: PerfilAcessoItem) => {
    setConfirmandoSituacao(null);
    limpar();
    const novoAtivo = !p.ativo;
    const slot = `situacao:${p.id}:${novoAtivo ? '1' : '0'}`;
    const chave = chaves.current.de(slot);
    iniciar(async () => {
      const r = await alterarSituacaoPerfilAcessoAcao(p.id, novoAtivo, chave);
      chaves.current.aposResposta(slot, r);
      if (!r.ok) return mostrar(resultadoErro(r.erro || 'Não foi possível alterar a situação do perfil.'));
      mostrar(resultadoSucesso(novoAtivo ? 'Perfil reativado.' : 'Perfil inativado.'));
      router.refresh();
    });
  };

  const confirmarExcluir = (p: PerfilAcessoItem) => {
    setConfirmandoExclusao(null);
    limpar();
    iniciar(async () => {
      const r = await excluirPerfilAcessoAcao(p.id);
      if (!r.ok) return mostrar(resultadoErro(r.erro || 'Não foi possível excluir o perfil.'));
      mostrar(resultadoSucesso('Perfil excluído.'));
      router.refresh();
    });
  };

  const acoesLinha = (p: PerfilAcessoItem): AcaoMenu[] => {
    const lista: AcaoMenu[] = [
      { chave: 'duplicar', rotulo: 'Duplicar', desabilitado: pendente, aoAcionar: () => abrirNovo(p.base_perfil, p) },
    ];
    if (p.codigo !== 'administrador') {
      lista.push({
        chave: p.ativo ? 'inativar' : 'reativar',
        rotulo: p.ativo ? 'Inativar' : 'Reativar',
        desabilitado: pendente,
        aoAcionar: () => { limpar(); setConfirmandoSituacao(p); },
      });
    }
    if (!ehPerfilPadraoBase(p.codigo)) {
      lista.push({
        chave: 'excluir',
        rotulo: 'Excluir',
        perigo: true,
        desabilitado: p.usuarios > 0 ? `Possui ${rotuloUsuarios(p.usuarios)}. Transfira-os antes de excluir.` : pendente,
        aoAcionar: () => { limpar(); setConfirmandoExclusao(p); },
      });
    }
    return lista;
  };

  const colunas: ColunaTabela<PerfilAcessoItem>[] = [
    {
      id: 'nome',
      titulo: 'Perfil',
      celula: (p) => (
        <>
          <strong>{p.nome}</strong>
          <small className="perfil-acesso-escopo-mobile">{p.escopo || '—'}</small>
          <div className="perfil-acesso-meta-mobile">
            <span>
              {p.origem === 'personalizado' ? <Selo selo={{ texto: 'Personalizado', tom: 'neutro' }} /> : 'Padrão'}
            </span>
            {!p.ativo && <Selo selo={{ texto: 'Inativo', tom: 'aviso' }} />}
            <span className="perfil-acesso-usuarios-mobile">{rotuloUsuarios(p.usuarios)}</span>
          </div>
        </>
      ),
    },
    {
      id: 'origem',
      titulo: 'Origem',
      celula: (p) => (p.origem === 'personalizado' ? <Selo selo={{ texto: 'Personalizado', tom: 'neutro' }} /> : 'Padrão'),
    },
    {
      id: 'escopo',
      titulo: 'Escopo',
      celula: (p) => p.escopo || '—',
    },
    {
      id: 'usuarios',
      titulo: 'Usuários',
      tipo: 'numero',
      celula: (p) => p.usuarios,
    },
    {
      id: 'situacao',
      titulo: 'Situação',
      celula: (p) => (p.ativo ? <span className="situacao-ativa-texto">Ativo</span> : <Selo selo={{ texto: 'Inativo', tom: 'aviso' }} />),
    },
    ...(podeGerir
      ? [{
        id: 'acoes',
        titulo: 'Ações',
        celula: (p: PerfilAcessoItem) => (
          <MenuAcoes
            rotuloLinha={p.nome}
            principal={{ rotulo: 'Editar', aoAcionar: () => abrirEditar(p), desabilitado: pendente }}
            acoes={acoesLinha(p)}
          />
        ),
      }]
      : []),
  ];

  const ehAdminTravado = form?.codigo === 'administrador';
  const formAlterado = form ? perfilAcessoAlterado(form.inicial, form) : false;

  return (
    <>
      <div className="barra-filtros-perfis">
        <div className="filtros-perfis-controles">
          <div className="busca-lista">
            <input
              type="search"
              aria-label="Buscar perfil"
              placeholder="Buscar perfil..."
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
          </div>
          <select
            className="filtro-situacao-perfis"
            aria-label="Situação"
            value={situacao}
            onChange={(e) => setSituacao(e.target.value as FiltroSituacaoPerfil)}
          >
            <option value="ativos">Situação: Ativos</option>
            <option value="inativos">Situação: Inativos</option>
            <option value="todos">Situação: Todos</option>
          </select>
        </div>
        <span className="contador-perfis" aria-live="polite">{rotuloContagem(filtrados.length)}</span>
      </div>

      <ResultadoAcao resultado={resultado} chave={chaveResultado} />

      <div className="cartao-tabela">
        <div className="tabela-rolavel tabela-perfis-acesso com-sinal-rolagem legenda-so-leitor acoes-direita cabeca-acoes-so-leitor">
          <TabelaDensa
            colunas={colunas}
            linhas={filtrados}
            chaveLinha={(p) => p.id}
            textoVazio={busca.trim() ? 'Nenhum perfil encontrado para esta busca.' : 'Nenhum perfil nesta situação.'}
            legenda="Perfis de acesso da empresa"
          />
        </div>
      </div>

      {podeGerir && (
        <div className="barra-acoes barra-rodape-lista">
          <button type="button" className="mx-botao" onClick={() => abrirNovo('leitura')}>
            {ROTULO_NOVO}
          </button>
        </div>
      )}

      {form && (
        <Dialogo
          tamanho="media"
          titulo={form.id ? `Editar perfil · ${form.nomeOriginal}` : 'Novo perfil'}
          alterado={formAlterado}
          aoFechar={fecharForm}
          rodape={({ pedirFechar }) => (
            <>
              <button type="submit" form={FORM_ID} className="mx-botao" disabled={pendente}>
                {pendente ? 'Salvando…' : 'Salvar'}
              </button>
              <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={pedirFechar}>
                Cancelar
              </button>
            </>
          )}
        >
          <form
            id={FORM_ID}
            noValidate
            className="formulario"
            onSubmit={(e) => { e.preventDefault(); salvar(); }}
          >
            <label className="campo campo-col-8" htmlFor="perfil-nome" data-campo-obrigatorio="true">
              <span>Nome<AsteriscoObrigatorio /></span>
              <input
                id="perfil-nome"
                type="text"
                maxLength={60}
                required
                aria-required="true"
                placeholder="Ex.: Faturista"
                value={form.nome}
                onChange={(e) => setForm({ ...form, nome: e.target.value })}
                aria-invalid={camposErro.nome ? true : undefined}
                aria-describedby={camposErro.nome ? 'erro-perfil-nome' : undefined}
              />
              {camposErro.nome && <span id="erro-perfil-nome" className="erro-campo">{camposErro.nome}</span>}
            </label>
            <label className="campo campo-col-4" htmlFor="perfil-base">
              <span>Baseado em</span>
              <select
                id="perfil-base"
                value={form.base_perfil}
                disabled={ehAdminTravado}
                onChange={(e) => aoTrocarBase(e.target.value as BasePerfilAcesso)}
              >
                {BASES_PERFIL_ACESSO.map((b) => (
                  <option key={b} value={b}>{rotuloOpcaoBase(perfis, b)}</option>
                ))}
              </select>
            </label>

            <div className="campo campo-col-12">
              <div className="tabela-rolavel">
                <table className="matriz-plataforma matriz-perfis-acesso">
                  <caption className="sr-only">Matriz de permissões do perfil</caption>
                  <thead>
                    <tr>
                      <th scope="col">Módulo</th>
                      {VERBOS_MATRIZ_PERFIL.map((v) => (
                        <th key={v} scope="col">{ROTULO_VERBO_MATRIZ[v]}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {MODULOS_MATRIZ_PERFIL.map((m) => (
                      <tr key={m}>
                        <th scope="row">{ROTULO_MODULO_MATRIZ[m]}</th>
                        {VERBOS_MATRIZ_PERFIL.map((v) => {
                          if (!verboAplicavel(m, v)) {
                            return <td key={v}><span className="nao-se-aplica" aria-label="Não se aplica">—</span></td>;
                          }
                          return (
                            <td key={v}>
                              <input
                                type="checkbox"
                                className="mx-checkbox"
                                checked={form.permissoes[m][v]}
                                disabled={ehAdminTravado}
                                aria-label={`${ROTULO_MODULO_MATRIZ[m]}: ${ROTULO_VERBO_MATRIZ[v]}${ehAdminTravado ? ', fixo no Administrador' : ''}`}
                                onChange={(e) => setForm({
                                  ...form,
                                  permissoes: alternarPermissaoMatriz(form.permissoes, m, v, e.target.checked),
                                })}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {erroForm && (
              <p className="erro campo-col-12" role="alert">
                {erroForm}
              </p>
            )}
          </form>
        </Dialogo>
      )}

      {confirmandoSituacao && (
        <DialogoMotivo
          titulo={confirmandoSituacao.ativo ? `Inativar ${confirmandoSituacao.nome}?` : `Reativar ${confirmandoSituacao.nome}?`}
          aviso={confirmandoSituacao.ativo
            ? 'O perfil sai das opções para novos usuários e pode ser reativado depois.'
            : 'O perfil volta a ficar disponível para os usuários da empresa.'}
          semTexto
          rotuloConfirmar={confirmandoSituacao.ativo ? 'Inativar perfil' : 'Reativar perfil'}
          rotuloFechar="Cancelar"
          aoConfirmar={() => confirmarAlterarSituacao(confirmandoSituacao)}
          aoCancelar={() => setConfirmandoSituacao(null)}
        />
      )}

      {confirmandoExclusao && (
        <DialogoMotivo
          titulo={`Excluir ${confirmandoExclusao.nome}?`}
          aviso={confirmandoExclusao.usuarios > 0
            ? `Este perfil possui ${rotuloUsuarios(confirmandoExclusao.usuarios)}. Transfira-os antes de excluir.`
            : 'O perfil personalizado será removido permanentemente da empresa.'}
          semTexto
          destrutivo
          rotuloConfirmar="Excluir perfil"
          rotuloFechar="Cancelar"
          aoConfirmar={() => confirmarExcluir(confirmandoExclusao)}
          aoCancelar={() => setConfirmandoExclusao(null)}
        />
      )}
    </>
  );
}
