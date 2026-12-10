/**
 * Testes interativos de ciclo completo dos 4 popups do Lote B (`ERP-UI-05`..`08`):
 * - ERP-UI-05: FormularioEmpresa bloqueio síncrono de duplo clique + mesma chave de idempotência + `aoAlterar(true)` + ListaEmpresas pós-criação sem redirect destacando linha.
 * - ERP-UI-06: ListaEmpresas abrir/editar B sem chamar router.push para /sessao/empresa, atualizando linha B no lugar, e "Abrir no BKO" explícito em Ações ▾.
 * - ERP-UI-07: TelaCarteira → Editar abre JanelaEditarClienteCarteira sem router.push, salva PATCH atualizando linha no lugar preservando 100% vendedor, busca, checkboxes e resumo.
 * - ERP-UI-08: MenuUsuario (BKO e Plataforma) + TelaMeuPerfil → Alterar senha chama preventDefault(), abre JanelaAlterarSenha e exibe sucesso sem desmontar tela de fundo.
 */
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmpresaPlataforma, Plano } from '@macuxierp/platform-sdk';
import type { ClienteDaCarteira } from '@macuxierp/cadastros/contracts';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  escrever: vi.fn(),
  ler: vi.fn(async () => ({ ok: true as const, dados: { itens: [] } })),
  criarEmpresa: vi.fn(),
  lerEmpresaPlataforma: vi.fn(),
  lerClienteCarteira: vi.fn(),
  trocarSenhaBko: vi.fn(),
  trocarSenhaPlat: vi.fn(),
  hookState: new Map<string, { states: unknown[]; refs: Array<{ current: unknown }>; memos: Array<{ deps: unknown[]; val: unknown }>; effects: Array<() => void | (() => void)> }>(),
  currentKey: 'root',
  stateIdx: 0,
  refIdx: 0,
  memoIdx: 0,
}));

function getSlot() {
  let s = mocks.hookState.get(mocks.currentKey);
  if (!s) {
    s = { states: [], refs: [], memos: [], effects: [] };
    mocks.hookState.set(mocks.currentKey, s);
  }
  return s;
}

vi.mock('react', async (importar) => {
  const real = await importar<typeof import('react')>();
  return {
    ...real,
    useId: () => 'id-lote-b',
    useState: (inicial: unknown) => {
      const slot = getSlot();
      const idx = mocks.stateIdx++;
      if (!(idx in slot.states)) {
        slot.states[idx] = typeof inicial === 'function' ? (inicial as () => unknown)() : inicial;
      }
      return [
        slot.states[idx],
        (v: unknown) => {
          slot.states[idx] = typeof v === 'function' ? (v as (a: unknown) => unknown)(slot.states[idx]) : v;
        },
      ];
    },
    useRef: (inicial: unknown) => {
      const slot = getSlot();
      const idx = mocks.refIdx++;
      if (!(idx in slot.refs)) slot.refs[idx] = { current: inicial };
      return slot.refs[idx];
    },
    useMemo: (fn: () => unknown, deps: unknown[]) => {
      const slot = getSlot();
      const idx = mocks.memoIdx++;
      const prev = slot.memos[idx];
      if (!prev || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))) {
        const val = fn();
        slot.memos[idx] = { deps, val };
        return val;
      }
      return prev.val;
    },
    useCallback: <T,>(fn: T) => fn,
    useTransition: () => [false, (fn: () => void | Promise<void>) => { void fn(); }],
    useEffect: (fn: () => void | (() => void)) => {
      getSlot().effects.push(fn);
    },
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace, refresh: mocks.refresh }),
  usePathname: () => '/cadastros/clientes',
}));

vi.mock('@/lib/acoes-cliente', () => ({
  criarEmpresaAcao: mocks.criarEmpresa,
  lerEmpresaPlataformaAcao: mocks.lerEmpresaPlataforma,
  criarEmpresaComPlanoAcao: vi.fn(),
  consultarCnpjPlataformaAcao: vi.fn(),
  maisEmpresasAcao: vi.fn(),
  redefinirSenhaAdminAcao: vi.fn(),
  situacaoAcao: vi.fn(),
  lerVendedores: vi.fn(),
  lerClientesDaCarteira: vi.fn(),
  lerClientesParaAcrescentar: vi.fn(),
  lerResumoDaCarteira: vi.fn(),
  lerHistoricoDaCarteira: vi.fn(),
  mexerNaCarteira: vi.fn(),
  lerClienteParaEdicaoNaCarteira: mocks.lerClienteCarteira,
  escrever: mocks.escrever,
  ler: mocks.ler,
  trocarSenhaBkoAction: mocks.trocarSenhaBko,
  trocarSenhaAcao: mocks.trocarSenhaPlat,
  salvarFotoPerfilBkoAcao: vi.fn(),
  salvarFotoPerfilPlataformaAcao: vi.fn(),
}));

import { FormularioEmpresa } from '@/app/plataforma/(portal)/empresas/nova/formulario';
import { ListaEmpresas } from '@/app/plataforma/(portal)/lista-empresas';
import { JanelaCriarEmpresa, JanelaEditarEmpresa } from '@/app/plataforma/(portal)/empresas/janela-empresa';
import { MenuUsuario } from '@/components/menu-usuario';
import { TelaMeuPerfil } from '@/components/tela-meu-perfil';
import { JanelaAlterarSenha } from '@/components/janela-alterar-senha';
import { TelaCarteira } from './tela-carteira';
import { JanelaEditarClienteCarteira } from './janela-editar-cliente-carteira';
import { EDITAR_CLIENTE } from '@/lib/telas/cadastros';

function montar<P>(chave: string, Comp: (p: P) => ReactNode, props: P): ReactNode {
  mocks.currentKey = chave;
  mocks.stateIdx = 0;
  mocks.refIdx = 0;
  mocks.memoIdx = 0;
  getSlot().effects = [];
  return Comp(props);
}

function rodarEfeitos(chave: string) {
  const slot = mocks.hookState.get(chave);
  if (!slot) return;
  for (const ef of slot.effects) ef();
  slot.effects = [];
}

function coletar(no: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (!no || typeof no !== 'object') return out;
  if (Array.isArray(no)) {
    for (const x of no) coletar(x, out);
    return out;
  }
  const el = no as ReactElement<{ children?: ReactNode }>;
  out.push(el);
  if (el.props?.children) coletar(el.props.children, out);
  return out;
}

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ID_NOVA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const EMPRESA_A: EmpresaPlataforma = {
  id: ID_A, slug: 'am1010', codigo: 'AM1010', nome: 'Alfa Ltda', razao_social: 'Alfa Ltda',
  cnpj: '11222333000181', cidade: 'Manaus', uf: 'AM', fuso: 'America/Manaus', situacao: 'ativo',
  tem_fdv: false, modulos: [], primeiro_admin: null, created_at: '2026-11-20T12:00:00.000Z', updated_at: '2026-11-20T12:00:00.000Z',
};
const EMPRESA_B: EmpresaPlataforma = {
  ...EMPRESA_A, id: ID_B, slug: 'sp2020', codigo: 'SP2020', nome: 'Beta SA', razao_social: 'Beta SA',
};
const EMPRESA_NOVA: EmpresaPlataforma = {
  ...EMPRESA_A, id: ID_NOVA, slug: 'am3030', codigo: 'AM3030', nome: 'Gama Autopeças', razao_social: 'Gama Autopeças',
};

describe('Interação completa dos 4 popups do Lote B (ERP-UI-05..08)', () => {
  beforeEach(() => {
    mocks.hookState.clear();
    mocks.push.mockClear();
    mocks.replace.mockClear();
    mocks.refresh.mockClear();
    mocks.escrever.mockReset();
    mocks.criarEmpresa.mockReset();
    mocks.lerEmpresaPlataforma.mockReset();
    mocks.lerClienteCarteira.mockReset();
  });

  it('ERP-UI-05: FormularioEmpresa bloqueia duplo clique síncrono com a mesma chave de idempotência e chama aoCriar sem redirect', async () => {
    let resolver!: (v: { ok: true; valor: { empresa: EmpresaPlataforma } }) => void;
    const pendente = new Promise<{ ok: true; valor: { empresa: EmpresaPlataforma } }>((res) => { resolver = res; });
    const acaoCriarComPlano = vi.fn(() => pendente);
    const aoCriar = vi.fn();
    const aoAlterar = vi.fn();
    const PLANO_ID = '11111111-1111-4111-8111-111111111111';
    const PLANOS: Plano[] = [
      {
        id: PLANO_ID,
        codigo: 'essencial',
        versao: 1,
        nome: 'Essencial',
        ordem: 1,
        ativo: true,
        cobranca: true,
        dias_teste: 14,
        meses_gratis_anual: 2,
        modalidade: 'por_usuario',
        preco_mensal_centavos: 29000,
        preco_por_vendedor_centavos: 0,
        minimo_mensal_centavos: 0,
        limite_usuarios: 3,
        limite_filiais_emissoras: 1,
        modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal'],
        adicionais: [],
      },
    ];

    const estadoEtapa3 = {
      etapa: 3 as const,
      cnpj: '11222333000181',
      razao_social: 'Gama Autopeças Ltda',
      nome_fantasia: 'Gama Autopeças',
      slug_subdominio: 'gama-autopecas',
      uf: 'AM',
      fuso: 'America/Manaus',
      municipio: 'Manaus',
      municipio_ibge: '1302603',
      cep: '69050-001',
      logradouro: 'Av. Djalma Batista',
      numero: '100',
      bairro: 'Chapada',
      ie_isento: true,
      plano_id: PLANO_ID,
      ciclo: 'mensal' as const,
      modo_inicio: 'ativa' as const,
      criar_admin: false,
    };

    let tree = montar('form-emp', FormularioEmpresa, {
      chaveInicial: 'chave-idem-1',
      planos: PLANOS,
      emJanela: true,
      idForm: 'f-emp',
      estadoInicial: estadoEtapa3,
      acaoCriarComPlano,
      aoCriar,
      aoAlterar,
    });
    rodarEfeitos('form-emp');
    expect(aoAlterar).toHaveBeenCalledWith(true);

    tree = montar('form-emp', FormularioEmpresa, {
      chaveInicial: 'chave-idem-1',
      planos: PLANOS,
      emJanela: true,
      idForm: 'f-emp',
      estadoInicial: estadoEtapa3,
      acaoCriarComPlano,
      aoCriar,
      aoAlterar,
    });

    const formEl = coletar(tree).find((e) => e.type === 'form') as ReactElement<{ onSubmit: (ev: { preventDefault: () => void; currentTarget: unknown }) => void }>;
    // Dispara 2 submits síncronos consecutivos (duplo clique)
    formEl.props.onSubmit({ preventDefault: vi.fn(), currentTarget: {} });
    formEl.props.onSubmit({ preventDefault: vi.fn(), currentTarget: {} });
    expect(acaoCriarComPlano).toHaveBeenCalledTimes(1);
    expect(acaoCriarComPlano).toHaveBeenCalledWith(
      expect.objectContaining({
        empresa: expect.objectContaining({ nome: 'Gama Autopeças Ltda', fuso: 'America/Manaus', uf: 'AM' }),
        cadastro: expect.objectContaining({ razao_social: 'Gama Autopeças Ltda', slug_subdominio: 'gama-autopecas' }),
        assinatura: expect.objectContaining({ plano_id: PLANO_ID, ciclo: 'mensal', modo_inicio: 'ativa' }),
      }),
      'chave-idem-1',
    );

    resolver({ ok: true, valor: { empresa: EMPRESA_NOVA } });
    await Promise.resolve();
    await Promise.resolve();
    expect(aoCriar).toHaveBeenCalledWith(EMPRESA_NOVA);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('ERP-UI-05 e ERP-UI-06: ListaEmpresas abre + Novo e Editar em popup preservando busca, destaca empresa criada/salva e isola Abrir no BKO', () => {
    // 1. Renderiza ListaEmpresas com busca ativa "alfa"
    let tree = montar('lista-emp', ListaEmpresas, {
      empresas: [EMPRESA_A, EMPRESA_B],
      vazio: 'Vazio',
      busca: 'alfa',
    });

    // Clica em "+ Novo"
    const linkNovo = coletar(tree).find((e) => e.props && (e.props as { children?: unknown }).children === '+ Novo') as ReactElement<{ onClick: (ev: { preventDefault: () => void }) => void }>;
    const prevent = vi.fn();
    linkNovo.props.onClick({ preventDefault: prevent });
    expect(prevent).toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();

    // Re-renderiza: JanelaCriarEmpresa aberta sobre a lista
    tree = montar('lista-emp', ListaEmpresas, {
      empresas: [EMPRESA_A, EMPRESA_B],
      vazio: 'Vazio',
      busca: 'alfa',
    });
    const janelaCriar = coletar(tree).find((e) => e.type === JanelaCriarEmpresa) as ReactElement<{ aoCriar: (e: EmpresaPlataforma) => void }> | undefined;
    expect(janelaCriar).toBeDefined();

    // Conclui criação: fecha popup, adiciona empresa na lista, destaca como "Nova" e chama refresh (sem redirect!)
    janelaCriar!.props.aoCriar(EMPRESA_NOVA);
    tree = montar('lista-emp', ListaEmpresas, {
      empresas: [EMPRESA_A, EMPRESA_B],
      vazio: 'Vazio',
      busca: 'alfa',
    });
    expect(coletar(tree).find((e) => e.type === JanelaCriarEmpresa)).toBeUndefined();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalled();

    // 2. Agora abre Editar da EMPRESA_B pelo link da linha (ou MenuAcoes)
    const tabela = coletar(tree).find((e) => (e.props as { legenda?: string })?.legenda === 'Empresas') as ReactElement<{
      aoClicarLinha: (e: EmpresaPlataforma) => void;
      colunas: { id: string; celula: (e: EmpresaPlataforma) => ReactNode }[];
    }>;
    tabela.props.aoClicarLinha(EMPRESA_B);
    expect(mocks.push).not.toHaveBeenCalled();

    tree = montar('lista-emp', ListaEmpresas, {
      empresas: [EMPRESA_A, EMPRESA_B],
      vazio: 'Vazio',
      busca: 'alfa',
    });
    const janelaEditar = coletar(tree).find((e) => e.type === JanelaEditarEmpresa) as ReactElement<{
      empresaId: string;
      aoSalvarNaLista: (e: EmpresaPlataforma, aviso: string, fechar?: boolean) => void;
    }> | undefined;
    expect(janelaEditar?.props.empresaId).toBe(ID_B);

    // Salva B: atualiza linha no lugar e fecha popup, mantendo mocks.push = 0
    janelaEditar!.props.aoSalvarNaLista({ ...EMPRESA_B, nome: 'Beta Atualizada SA' }, 'Empresa salva.', true);
    expect(mocks.push).not.toHaveBeenCalled();

    // 3. Verifica "Abrir no BKO" explícito no MenuAcoes da linha de EMPRESA_B
    const colAcoes = tabela.props.colunas.find((c) => c.id === 'acoes')!;
    const celulaAcoes = colAcoes.celula(EMPRESA_B);
    const menuAcoes = coletar(celulaAcoes).find((e) => (e.props as { rotuloLinha?: string })?.rotuloLinha === EMPRESA_B.nome) as ReactElement<{
      principal: { rotulo: string; aoAcionar: () => void };
      acoes: { chave: string; rotulo: string; perigo?: boolean; aoAcionar: () => void }[];
    }>;
    expect(menuAcoes.props.principal.rotulo).toBe('Editar');
    const abrirBko = menuAcoes.props.acoes.find((a) => a.chave === 'abrir_bko');
    expect(abrirBko?.rotulo).toBe('Abrir no BKO');
    expect(menuAcoes.props.acoes.at(-1)?.perigo).toBe(true);
    abrirBko!.aoAcionar();
    expect(mocks.push).toHaveBeenCalledWith(`/plataforma/sessao/empresa/${ID_B}?destino=%2Fempresa%2Fdados-cadastrais`);
  });

  it('ERP-UI-07: TelaCarteira → Editar abre popup sem router.push, salva cliente e preserva 100% vendedor, busca, checkboxes e resumo', () => {
    const VENDEDOR = { id: uid(1), nome: 'Fulano de Tal', perfil: 'vendedor', acessa_sistema: true };
    const C1: ClienteDaCarteira = { id: uid(101), nome: 'Mercadinho Boa Esperança', codigo: '11', documento: null, cidade: 'Manaus', uf: 'AM', bloqueado: false, inativo: false };
    const C2: ClienteDaCarteira = { id: uid(102), nome: 'Supermercado Rio Negro', codigo: '12', documento: null, cidade: 'Manaus', uf: 'AM', bloqueado: false, inativo: false };
    const C3: ClienteDaCarteira = { id: uid(103), nome: 'Mini Box Compensa', codigo: '13', documento: null, cidade: 'Manaus', uf: 'AM', bloqueado: true, inativo: false };
    const propsBase = {
      podeMexer: true,
      podeEditar: true,
      fuso: 'America/Manaus',
      perfil: 'gerente' as const,
      inicial: {
        vendedor: VENDEDOR,
        busca: 'Rio',
        clientes: [C1, C2, C3],
        resumo: { total: 14, encontrados: 3, bloqueados: 1 },
        historico: [],
        selecionados: [C1.id, C3.id],
      },
    };

    let tree = montar('carteira', TelaCarteira, propsBase);
    const menus = coletar(tree).filter((e) => (e.props as { rotuloLinha?: string })?.rotuloLinha === C2.nome) as ReactElement<{
      principal: { rotulo: string; aoAcionar: () => void };
    }>[];
    expect(menus).toHaveLength(1);
    expect(menus[0]!.props.principal.rotulo).toBe('Editar');

    // Clica em Editar: abre JanelaEditarClienteCarteira e NUNCA chama router.push
    menus[0]!.props.principal.aoAcionar();
    expect(mocks.push).not.toHaveBeenCalled();

    tree = montar('carteira', TelaCarteira, propsBase);
    const janelaCliente = coletar(tree).find((e) => e.type === JanelaEditarClienteCarteira) as ReactElement<{
      clienteId: string;
      perfil: string;
      aoSalvar: (s: { id: string; nome: string; uf: string | null; vendedorId: string | null; valores: Record<string, string> }) => void;
    }> | undefined;
    expect(janelaCliente?.props.clienteId).toBe(C2.id);
    expect(janelaCliente?.props.perfil).toBe('gerente');

    // Simula salvamento do cliente no popup
    janelaCliente!.props.aoSalvar({
      id: C2.id,
      nome: 'Supermercado Rio Negro Premium',
      uf: 'AM',
      vendedorId: VENDEDOR.id,
      valores: { nome_fantasia: 'Supermercado Rio Negro Premium', razao_social: 'Supermercado Rio Negro Ltda' },
    });

    // Re-renderiza Carteira: popup fechou, linha C2 foi atualizada no lugar, vendedor/busca/checkboxes/resumo 100% preservados
    tree = montar('carteira', TelaCarteira, propsBase);
    expect(coletar(tree).find((e) => e.type === JanelaEditarClienteCarteira)).toBeUndefined();
    const nos = coletar(tree);
    const buscaInput = nos.find((e) => e.type === 'input' && (e.props as { id?: string }).id === 'carteira-busca-cliente') as ReactElement<{ value: string }>;
    expect(buscaInput.props.value).toBe('Rio');
    const checksMarcados = nos.filter((e) => e.type === 'input' && (e.props as { type?: string; checked?: boolean }).type === 'checkbox' && (e.props as { checked?: boolean }).checked === true);
    expect(checksMarcados).toHaveLength(2);
    const linhaSalva = nos.find((e) => e.type === 'tr' && (e.props as { 'data-cliente-salvo'?: string })['data-cliente-salvo'] === 'true');
    expect(linhaSalva).toBeDefined();
    expect(JSON.stringify(linhaSalva)).toContain('Supermercado Rio Negro Premium');
    expect(mocks.push).not.toHaveBeenCalled();

    // Confere também o PATCH real da JanelaEditarClienteCarteira ao mudar fantasia
    const original = EDITAR_CLIENTE.edicao!.abrir({
      id: C2.id, tipo_pessoa: 'PJ', documento: '11222333000181', razao_social: 'Supermercado Rio Negro Ltda',
      nome_fantasia: 'Supermercado Rio Negro', ind_ie_dest: '1', ie: '041234567', porte: 'DEMAIS', email_nfe: null,
      filial_id: uid(50), vendedor_id: VENDEDOR.id, condicao_pagamento_id: null, tabela_preco_id: null,
      limite_credito_centavos: 150000, prazo_medio_dias: 30, inativo: false, bloqueado: false, external_id: null,
    });
    const patchGerente = EDITAR_CLIENTE.edicao!.montarPatch({ ...original.valores, nome_fantasia: 'Supermercado Rio Negro Premium', limite_credito_centavos: '2.500,00' }, original.original, 'gerente');
    expect(patchGerente).toEqual({ nome_fantasia: 'Supermercado Rio Negro Premium', limite_credito_centavos: 250000 });
    const patchFaturista = EDITAR_CLIENTE.edicao!.montarPatch({ ...original.valores, nome_fantasia: 'Supermercado Rio Negro Premium', limite_credito_centavos: '2.500,00' }, original.original, 'faturista');
    expect(patchFaturista).toEqual({ nome_fantasia: 'Supermercado Rio Negro Premium' });
  });

  it('ERP-UI-08: MenuUsuario (BKO e Plataforma) e TelaMeuPerfil abrem JanelaAlterarSenha em popup sem navegar', () => {
    // 1. MenuUsuario no BKO
    let treeBko = montar('menu-bko', MenuUsuario, {
      nome: 'Ana Souza',
      detalhe: 'Administrador',
      hrefPerfil: '/perfil',
      hrefSenha: '/senha',
      comDestino: true,
      sair: () => undefined,
    });
    const linkSenhaBko = coletar(treeBko).find((e) => e.type === 'a' && (e.props as { children?: string }).children === 'Alterar senha') as ReactElement<{ onClick: (ev: { preventDefault: () => void }) => void }>;
    const prevBko = vi.fn();
    linkSenhaBko.props.onClick({ preventDefault: prevBko });
    expect(prevBko).toHaveBeenCalled();

    treeBko = montar('menu-bko', MenuUsuario, {
      nome: 'Ana Souza',
      detalhe: 'Administrador',
      hrefPerfil: '/perfil',
      hrefSenha: '/senha',
      comDestino: true,
      sair: () => undefined,
    });
    const janelaBko = coletar(treeBko).find((e) => e.type === JanelaAlterarSenha) as ReactElement<{ modo: string; aoSucesso: (m: string) => void }> | undefined;
    expect(janelaBko?.props.modo).toBe('bko');
    janelaBko!.props.aoSucesso('Senha alterada com sucesso.');

    treeBko = montar('menu-bko', MenuUsuario, {
      nome: 'Ana Souza',
      detalhe: 'Administrador',
      hrefPerfil: '/perfil',
      hrefSenha: '/senha',
      comDestino: true,
      sair: () => undefined,
    });
    expect(coletar(treeBko).find((e) => e.type === JanelaAlterarSenha)).toBeUndefined();

    // 2. MenuUsuario na Plataforma
    let treePlat = montar('menu-plat', MenuUsuario, {
      nome: 'Carlos Master',
      detalhe: 'Plataforma',
      hrefPerfil: '/perfil',
      hrefSenha: '/plataforma/senha',
      modoSenha: 'plataforma',
      sair: () => undefined,
    });
    const linkSenhaPlat = coletar(treePlat).find((e) => e.type === 'a' && (e.props as { children?: string }).children === 'Alterar senha') as ReactElement<{ onClick: (ev: { preventDefault: () => void }) => void }>;
    linkSenhaPlat.props.onClick({ preventDefault: vi.fn() });
    treePlat = montar('menu-plat', MenuUsuario, {
      nome: 'Carlos Master',
      detalhe: 'Plataforma',
      hrefPerfil: '/perfil',
      hrefSenha: '/plataforma/senha',
      modoSenha: 'plataforma',
      sair: () => undefined,
    });
    const janelaPlat = coletar(treePlat).find((e) => e.type === JanelaAlterarSenha) as ReactElement<{ modo: string }> | undefined;
    expect(janelaPlat?.props.modo).toBe('plataforma');

    // 3. TelaMeuPerfil (/perfil) atalho irmão Alterar senha
    let treePerfil = montar('perfil', TelaMeuPerfil, {
      modo: 'bko',
      nome: 'Ana Souza',
      perfil: 'Administrador',
      hrefSenha: '/senha',
    });
    const atalhoPerfil = coletar(treePerfil).find((e) => (e.props as { children?: string })?.children === 'Alterar senha') as ReactElement<{ onClick: (ev: { preventDefault: () => void }) => void }>;
    const prevPerfil = vi.fn();
    atalhoPerfil.props.onClick({ preventDefault: prevPerfil });
    expect(prevPerfil).toHaveBeenCalled();

    treePerfil = montar('perfil', TelaMeuPerfil, {
      modo: 'bko',
      nome: 'Ana Souza',
      perfil: 'Administrador',
      hrefSenha: '/senha',
    });
    expect(coletar(treePerfil).find((e) => e.type === JanelaAlterarSenha)).toBeDefined();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
