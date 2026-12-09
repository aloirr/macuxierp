'use client';
import type { ContaUnificadaItem, PainelContasUnificadasResposta } from '@macuxierp/platform-sdk';
import {
  Chip,
  Dialogo,
  ResultadoAcao,
  TabelaDensa,
  useResultado,
  type ColunaTabela,
} from '@macuxierp/ui';
import { useMemo, useRef, useState, useTransition } from 'react';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import {
  atualizarContaUnificadaAcao,
  inativarContaUnificadaAcao,
  recarregarPainelContasAcao,
} from './acoes';

export interface PropsTelaContasUnificadas {
  painelInicial: PainelContasUnificadasResposta;
}

const MODULOS_ERP_CATALOGO = [
  { id: 'cadastros', rotulo: 'Cadastros' },
  { id: 'pedido', rotulo: 'Pedidos' },
  { id: 'faturamento', rotulo: 'Faturamento' },
  { id: 'fiscal', rotulo: 'Fiscal' },
  { id: 'integracao-fdv', rotulo: 'Integração FDV' },
] as const;

const MODULOS_FDV_CATALOGO = [
  { id: 'catalogo', rotulo: 'Catálogo' },
  { id: 'vendedor', rotulo: 'Vendas' },
  { id: 'promotor', rotulo: 'Trade / Promotor' },
  { id: 'gestor', rotulo: 'Gestão' },
  { id: 'pesquisa', rotulo: 'Pesquisa' },
  { id: 'treinamento', rotulo: 'Treinamento' },
] as const;

const PERFIS_ERP_OPCOES = [
  { id: 'administrador', rotulo: 'Administrador' },
  { id: 'gerente', rotulo: 'Gerente' },
  { id: 'supervisor', rotulo: 'Supervisor' },
  { id: 'administrativo', rotulo: 'Administrativo' },
  { id: 'faturista', rotulo: 'Faturista' },
  { id: 'fiscal', rotulo: 'Fiscal' },
  { id: 'vendedor', rotulo: 'Vendedor' },
  { id: 'leitura', rotulo: 'Leitura' },
] as const;

const PERFIS_FDV_OPCOES = [
  { id: 'admin_cliente', rotulo: 'Administrador' },
  { id: 'gestor', rotulo: 'Gestor' },
  { id: 'supervisor', rotulo: 'Supervisor' },
  { id: 'vendedor', rotulo: 'Vendedor' },
  { id: 'promotor', rotulo: 'Promotor' },
  { id: 'consulta', rotulo: 'Consulta' },
] as const;

const ROTULO_MODULO: Readonly<Record<string, string>> = {
  core: 'Base',
  cadastros: 'Cadastros',
  pedido: 'Pedidos',
  faturamento: 'Faturamento',
  fiscal: 'Fiscal',
  'integracao-fdv': 'Integração',
  catalogo: 'Catálogo',
  vendedor: 'Vendas',
  promotor: 'Trade',
  gestor: 'Gestão',
  pesquisa: 'Pesquisa',
  treinamento: 'Treinamento',
  integracao: 'Integração',
};

const ROTULO_PERFIL_FDV: Readonly<Record<string, string>> = {
  admin_cliente: 'Administrador',
  admin: 'Administrador',
  gestor: 'Gestor',
  gerente: 'Gerente',
  supervisor: 'Supervisor',
  vendedor: 'Vendedor',
  promotor: 'Promotor',
  consulta: 'Consulta',
  integracao: 'Integração',
};

function resumirErp(c: ContaUnificadaItem): string {
  const mods = c.erp_modulos
    .filter((m) => m !== 'core')
    .map((m) => ROTULO_MODULO[m] ?? m);
  return mods.length > 0 ? mods.join(', ') : 'Base';
}

function resumirFdv(c: ContaUnificadaItem): string {
  const perfil = c.fdv_perfil ? (ROTULO_PERFIL_FDV[c.fdv_perfil] ?? c.fdv_perfil) : '';
  const mods = c.fdv_modulos
    .filter((m) => m !== 'core')
    .map((m) => ROTULO_MODULO[m] ?? m)
    .filter((rot) => rot.toLowerCase() !== perfil.toLowerCase());
  const partes = [perfil, ...mods].filter(Boolean);
  return partes.length > 0 ? partes.join(' · ') : 'Ativo';
}

/**
 * Painel Unificado Plataforma › Contas (`/plataforma/contas`, T-0238 — Paridade 1:1 com Macuxi FDV).
 * - MENOS É MAIS: grade 12 colunas (`Buscar` 4, `Empresa` 3, `Sistema` 3, `Situação` 2).
 * - Botões embaixo e juntos: barra única no rodapé da página e do popup.
 * - Popup `Editar acessos — <Nome>` sobre a lista preservando busca, filtros, rolagem e devolução de foco.
 */
export function TelaContasUnificadas({ painelInicial }: PropsTelaContasUnificadas) {
  const [painel, setPainel] = useState<PainelContasUnificadasResposta>(painelInicial);
  const [busca, setBusca] = useState('');
  const [filtroEmpresa, setFiltroEmpresa] = useState('');
  const [filtroSistema, setFiltroSistema] = useState<'' | 'erp' | 'fdv' | 'email'>('');
  const [filtroSituacao, setFiltroSituacao] = useState<'' | 'ativas' | 'inativas'>('');
  const [pendente, iniciar] = useTransition();
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();

  // Estado do Popup `Editar acessos — <Nome>`
  const gatilhoRef = useRef<HTMLButtonElement | null>(null);
  const [editando, setEditando] = useState<ContaUnificadaItem | null>(null);
  const [erpAtivo, setErpAtivo] = useState(false);
  const [erpPerfil, setErpPerfil] = useState('vendedor');
  const [erpModulos, setErpModulos] = useState<string[]>([]);
  const [fdvAtivo, setFdvAtivo] = useState(false);
  const [fdvPerfil, setFdvPerfil] = useState<
    'admin_cliente' | 'gestor' | 'supervisor' | 'vendedor' | 'promotor' | 'consulta' | 'integracao'
  >('vendedor');
  const [fdvModulos, setFdvModulos] = useState<string[]>([]);
  const [emailAtivo, setEmailAtivo] = useState(false);
  const [mailCargo, setMailCargo] = useState('');
  const [mailSecundario, setMailSecundario] = useState('');
  const [confirmandoInativar, setConfirmandoInativar] = useState(false);

  const empresasUnicas = useMemo(() => {
    const nomes = new Set<string>();
    for (const e of painel.empresas) nomes.add(e.nome);
    for (const c of painel.contas) nomes.add(c.empresa_nome);
    return [...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [painel]);

  const contasFiltradas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return painel.contas.filter((c) => {
      if (q && !c.nome.toLowerCase().includes(q) && !c.email.toLowerCase().includes(q) && !c.empresa_nome.toLowerCase().includes(q)) {
        return false;
      }
      if (filtroEmpresa && c.empresa_nome !== filtroEmpresa) return false;
      if (filtroSistema === 'erp' && !c.erp_ativo) return false;
      if (filtroSistema === 'fdv' && !c.fdv_ativo) return false;
      if (filtroSistema === 'email' && !c.email_corporativo_ativo) return false;
      if (filtroSituacao === 'ativas' && !c.ativa) return false;
      if (filtroSituacao === 'inativas' && c.ativa) return false;
      return true;
    });
  }, [painel.contas, busca, filtroEmpresa, filtroSistema, filtroSituacao]);

  const abrirEdicao = (conta: ContaUnificadaItem, botao: HTMLButtonElement | null) => {
    limpar();
    gatilhoRef.current = botao;
    setEditando(conta);
    setConfirmandoInativar(false);
    setErpAtivo(conta.erp_ativo);
    setErpPerfil(conta.erp_perfil ?? 'vendedor');
    setErpModulos(conta.erp_modulos.filter((m) => m !== 'core'));
    setFdvAtivo(conta.fdv_ativo);
    const perfilFdvInicial = (
      ['admin_cliente', 'gestor', 'supervisor', 'vendedor', 'promotor', 'consulta', 'integracao'].includes(
        conta.fdv_perfil ?? '',
      )
        ? conta.fdv_perfil
        : conta.fdv_perfil === 'admin'
          ? 'admin_cliente'
          : conta.fdv_perfil === 'gerente'
            ? 'gestor'
            : 'vendedor'
    ) as typeof fdvPerfil;
    setFdvPerfil(perfilFdvInicial);
    setFdvModulos(conta.fdv_modulos.filter((m) => m !== 'core'));
    setEmailAtivo(conta.email_corporativo_ativo);
    setMailCargo(conta.mail_cargo ?? '');
    setMailSecundario(conta.mail_email_secundario ?? '');
  };

  const fecharEdicao = () => {
    setEditando(null);
    setConfirmandoInativar(false);
    setTimeout(() => gatilhoRef.current?.focus(), 0);
  };

  const recarregar = async (avisar = false) => {
    const r = await recarregarPainelContasAcao();
    if (!r.ok) {
      mostrar(resultadoErro(r.erro));
      return;
    }
    setPainel(r.valor);
    if (avisar) mostrar(resultadoSucesso('Painel de contas atualizado.'));
  };

  const alternarModuloErp = (id: string) => {
    setErpModulos((atual) => (atual.includes(id) ? atual.filter((m) => m !== id) : [...atual, id]));
  };

  const alternarModuloFdv = (id: string) => {
    // RN-PRO-01: promotor nunca acumula vendas/pedido
    if (fdvPerfil === 'promotor' && id === 'vendedor') return;
    setFdvModulos((atual) => (atual.includes(id) ? atual.filter((m) => m !== id) : [...atual, id]));
  };

  const salvarEdicao = () => {
    if (!editando) return;
    iniciar(async () => {
      const modulosFdvFinal = fdvPerfil === 'promotor' ? fdvModulos.filter((m) => m !== 'vendedor') : fdvModulos;
      const r = await atualizarContaUnificadaAcao(editando.email, {
        erp_ativo: erpAtivo,
        erp_perfil: erpPerfil,
        erp_modulos: erpAtivo ? ['core', ...erpModulos] : [],
        fdv_ativo: fdvAtivo,
        fdv_perfil: fdvPerfil,
        fdv_modulos: fdvAtivo ? ['core', ...modulosFdvFinal] : [],
        email_corporativo_ativo: emailAtivo,
        mail_cargo: mailCargo.trim(),
        mail_email_secundario: mailSecundario.trim() || null,
      });
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      fecharEdicao();
      mostrar(resultadoSucesso('Acessos da conta atualizados.'));
      await recarregar(false);
    });
  };

  const confirmarInativacao = () => {
    if (!editando) return;
    iniciar(async () => {
      const r = await inativarContaUnificadaAcao(editando.email);
      if (!r.ok) {
        mostrar(resultadoErro(r.erro));
        return;
      }
      fecharEdicao();
      mostrar(resultadoSucesso('Conta inativada nos sistemas.'));
      await recarregar(false);
    });
  };

  const colunas: ColunaTabela<ContaUnificadaItem>[] = [
    { id: 'usuario', titulo: 'Usuário', celula: (c) => <strong>{c.nome}</strong> },
    { id: 'email', titulo: 'Login (e-mail)', celula: (c) => <span className="bd-codigo">{c.email}</span> },
    { id: 'empresa', titulo: 'Empresa', celula: (c) => c.empresa_nome },
    {
      id: 'erp',
      titulo: 'ERP',
      celula: (c) => (c.erp_ativo ? resumirErp(c) : <Chip tom="neutro">• Sem acesso</Chip>),
    },
    {
      id: 'fdv',
      titulo: 'FDV',
      celula: (c) => (c.fdv_ativo ? resumirFdv(c) : <Chip tom="neutro">• Sem acesso</Chip>),
    },
    {
      id: 'mail',
      titulo: 'E-mail',
      celula: (c) => (c.email_corporativo_ativo ? 'Ativo' : <Chip tom="neutro">• Inativo</Chip>),
    },
    {
      id: 'situacao',
      titulo: 'Situação',
      celula: (c) => (c.ativa ? 'Ativa' : <Chip tom="neutro">• Inativa</Chip>),
    },
    {
      id: 'acoes',
      titulo: '',
      celula: (c) => (
        <button
          type="button"
          className="mx-botao-secundario"
          disabled={pendente}
          onClick={(ev) => abrirEdicao(c, ev.currentTarget)}
          data-testid={`contas.editar.${c.email}`}
        >
          Editar
        </button>
      ),
    },
  ];

  const semAcessoBkoFdv = fdvPerfil === 'vendedor' || fdvPerfil === 'promotor' || fdvPerfil === 'supervisor';

  return (
    <div className="bd-pagina" data-testid="contas.pagina">
      <div className="bd-topo">
        <h1>Contas</h1>
      </div>

      <ResultadoAcao resultado={resultado} chave={chaveResultado} />

      <section className="bd-cartao" aria-label="Filtros de contas">
        <div className="bd-grade-12">
          <div className="bd-col-4">
            <div className="campo">
              <label htmlFor="contas-busca">Buscar</label>
              <input
                id="contas-busca"
                type="search"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Nome, login ou empresa"
                data-testid="contas.busca"
              />
            </div>
          </div>
          <div className="bd-col-3">
            <div className="campo">
              <label htmlFor="contas-empresa">Empresa</label>
              <select
                id="contas-empresa"
                value={filtroEmpresa}
                onChange={(e) => setFiltroEmpresa(e.target.value)}
                data-testid="contas.filtro-empresa"
              >
                <option value="">Todas</option>
                {empresasUnicas.map((nome) => (
                  <option key={nome} value={nome}>
                    {nome}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="bd-col-3">
            <div className="campo">
              <label htmlFor="contas-sistema">Sistema</label>
              <select
                id="contas-sistema"
                value={filtroSistema}
                onChange={(e) => setFiltroSistema(e.target.value as '' | 'erp' | 'fdv' | 'email')}
                data-testid="contas.filtro-sistema"
              >
                <option value="">Todos</option>
                <option value="erp">Macuxi ERP</option>
                <option value="fdv">Macuxi FDV</option>
                <option value="email">E-mail corporativo</option>
              </select>
            </div>
          </div>
          <div className="bd-col-2">
            <div className="campo">
              <label htmlFor="contas-situacao">Situação</label>
              <select
                id="contas-situacao"
                value={filtroSituacao}
                onChange={(e) => setFiltroSituacao(e.target.value as '' | 'ativas' | 'inativas')}
                data-testid="contas.filtro-situacao"
              >
                <option value="">Todas</option>
                <option value="ativas">Ativas</option>
                <option value="inativas">Inativas</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      <section className="bd-cartao">
        <div className="bd-cartao-topo">
          <h2>Contas de acesso</h2>
          <span className="bd-cartao-meta bd-num">
            {contasFiltradas.length} {contasFiltradas.length === 1 ? 'conta' : 'contas'}
          </span>
        </div>
        <TabelaDensa
          colunas={colunas}
          linhas={contasFiltradas}
          chaveLinha={(c) => c.email}
          textoVazio="Nenhuma conta encontrada com os filtros aplicados."
        />
      </section>

      <div className="rodape-pagina bd-rodape" role="region" aria-label="Ações da página">
        <BotaoAtualizar
          className="mx-botao-secundario"
          desabilitado={pendente}
          aoAtualizar={() => recarregar(true)}
        />
      </div>

      {editando && (
        <Dialogo
          titulo={`Editar acessos — ${editando.nome}`}
          aoFechar={fecharEdicao}
          rodape={
            <>
              <button
                type="button"
                className="mx-botao mx-botao-primario"
                disabled={pendente}
                onClick={salvarEdicao}
                data-testid="contas.modal-salvar"
              >
                {pendente ? 'Salvando…' : 'Salvar'}
              </button>
              <button
                type="button"
                className="mx-botao-secundario"
                disabled={pendente}
                onClick={fecharEdicao}
                data-testid="contas.modal-cancelar"
              >
                Cancelar
              </button>
              {editando.ativa && !confirmandoInativar && (
                <button
                  type="button"
                  className="mx-botao-destrutivo botao-destrutivo rodape-destrutivo"
                  disabled={pendente}
                  onClick={() => setConfirmandoInativar(true)}
                  data-testid="contas.modal-inativar"
                >
                  Inativar conta
                </button>
              )}
              {confirmandoInativar && (
                <button
                  type="button"
                  className="mx-botao-destrutivo botao-destrutivo rodape-destrutivo"
                  disabled={pendente}
                  onClick={confirmarInativacao}
                  data-testid="contas.modal-confirmar-inativar"
                >
                  Confirmar inativação
                </button>
              )}
            </>
          }
        >
          <div className="bd-pilha">
            <div className="bd-resumo-estatico" data-testid="contas.modal-resumo">
              <strong>{editando.empresa_nome}</strong> — <span className="bd-codigo">{editando.email}</span>
            </div>

            <fieldset className="bd-cartao">
              <legend>Macuxi ERP</legend>
              <div className="bd-grade-12">
                <div className="bd-col-4">
                  <label className="campo-check">
                    <input
                      type="checkbox"
                      checked={erpAtivo}
                      onChange={(e) => setErpAtivo(e.target.checked)}
                      data-testid="contas.modal-erp-ativo"
                    />
                    <span>Acesso ativo no ERP</span>
                  </label>
                </div>
                {erpAtivo && (
                  <div className="bd-col-8">
                    <div className="campo">
                      <label htmlFor="conta-erp-perfil">Perfil no ERP</label>
                      <select
                        id="conta-erp-perfil"
                        value={erpPerfil}
                        onChange={(e) => setErpPerfil(e.target.value)}
                        data-testid="contas.modal-erp-perfil"
                      >
                        {PERFIS_ERP_OPCOES.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.rotulo}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>
              {erpAtivo && (
                <div className="bd-grade-12" style={{ marginTop: 10 }}>
                  {MODULOS_ERP_CATALOGO.map((m) => (
                    <div key={m.id} className="bd-col-4">
                      <label className="campo-check">
                        <input
                          type="checkbox"
                          checked={erpModulos.includes(m.id)}
                          onChange={() => alternarModuloErp(m.id)}
                        />
                        <span>{m.rotulo}</span>
                      </label>
                    </div>
                  ))}
                </div>
              )}
            </fieldset>

            <fieldset className="bd-cartao">
              <legend>Macuxi FDV</legend>
              <div className="bd-grade-12">
                <div className="bd-col-4">
                  <label className="campo-check">
                    <input
                      type="checkbox"
                      checked={fdvAtivo}
                      onChange={(e) => setFdvAtivo(e.target.checked)}
                      data-testid="contas.modal-fdv-ativo"
                    />
                    <span>Acesso ativo no FDV</span>
                  </label>
                </div>
                {fdvAtivo && (
                  <div className="bd-col-8">
                    <div className="campo">
                      <label htmlFor="conta-fdv-perfil">Perfil no FDV</label>
                      <select
                        id="conta-fdv-perfil"
                        value={fdvPerfil}
                        onChange={(e) => {
                          const novo = e.target.value as typeof fdvPerfil;
                          setFdvPerfil(novo);
                          if (novo === 'promotor') {
                            setFdvModulos((m) => m.filter((x) => x !== 'vendedor'));
                          }
                        }}
                        data-testid="contas.modal-fdv-perfil"
                      >
                        {PERFIS_FDV_OPCOES.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.rotulo}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>
              {fdvAtivo && (
                <>
                  <div className="bd-grade-12" style={{ marginTop: 10 }}>
                    {MODULOS_FDV_CATALOGO.map((m) => {
                      const bloqueadoPromotor = fdvPerfil === 'promotor' && m.id === 'vendedor';
                      return (
                        <div key={m.id} className="bd-col-4">
                          <label className="campo-check">
                            <input
                              type="checkbox"
                              checked={!bloqueadoPromotor && fdvModulos.includes(m.id)}
                              disabled={bloqueadoPromotor}
                              onChange={() => alternarModuloFdv(m.id)}
                            />
                            <span>{m.rotulo}</span>
                          </label>
                        </div>
                      );
                    })}
                  </div>
                  {fdvPerfil === 'promotor' && (
                    <p className="bd-cartao-meta" style={{ marginTop: 8 }}>
                      Promotor não cria, edita, cancela nem aprova pedido (RN-PRO-01).
                    </p>
                  )}
                  {semAcessoBkoFdv && (
                    <p className="bd-cartao-meta" style={{ marginTop: 4 }}>
                      Acesso restrito ao aplicativo; sem acesso ao Backoffice Web nem à Plataforma (RN-CORE-33).
                    </p>
                  )}
                </>
              )}
            </fieldset>

            <fieldset className="bd-cartao">
              <legend>E-mail corporativo</legend>
              <div className="bd-grade-12">
                <div className="bd-col-4">
                  <label className="campo-check">
                    <input
                      type="checkbox"
                      checked={emailAtivo}
                      onChange={(e) => setEmailAtivo(e.target.checked)}
                      data-testid="contas.modal-email-ativo"
                    />
                    <span>Caixa de e-mail ativa</span>
                  </label>
                </div>
                {emailAtivo && (
                  <>
                    <div className="bd-col-4">
                      <div className="campo">
                        <label htmlFor="conta-mail-cargo">Cargo na assinatura</label>
                        <input
                          id="conta-mail-cargo"
                          type="text"
                          value={mailCargo}
                          onChange={(e) => setMailCargo(e.target.value)}
                          placeholder="Ex.: Consultor comercial"
                        />
                      </div>
                    </div>
                    <div className="bd-col-4">
                      <div className="campo">
                        <label htmlFor="conta-mail-secundario">E-mail secundário (recuperação)</label>
                        <input
                          id="conta-mail-secundario"
                          type="email"
                          value={mailSecundario}
                          onChange={(e) => setMailSecundario(e.target.value)}
                          placeholder="Opcional"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>
            </fieldset>
          </div>
        </Dialogo>
      )}
    </div>
  );
}
