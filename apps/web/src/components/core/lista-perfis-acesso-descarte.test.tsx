/**
 * Teste de regressão ACH-3B-06 (Perfis — `/core/perfis` e `/plataforma/perfis`):
 * prova que `ListaPerfisAcesso` e `JanelaPerfil` rastreiam alterações reais no nome, perfil base e matriz
 * de permissões e acionam "Descartar as alterações?" ao tentar fechar com alterações não salvas, enquanto
 * fecham imediatamente quando nada foi alterado.
 */
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatrizPerfisAcesso, PerfilAcessoItem } from '@macuxierp/core/contracts';
import { MATRIZ_PADRAO_PLATAFORMA, paresTravadosPlataforma, type PerfilPlataformaMatriz } from '@macuxierp/platform-sdk';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  criar: vi.fn(),
  editar: vi.fn(),
  alterarSituacao: vi.fn(),
  excluir: vi.fn(),
  editarPlataforma: vi.fn(),
  janelaPlataforma: {
    urlDaLista: '/plataforma/perfis',
    fechar: vi.fn(),
    pedirFechar: vi.fn(),
    marcarAlterado: vi.fn(),
    definirTitulo: vi.fn(),
    salvou: vi.fn(),
    naoEncontrado: vi.fn(),
    rodape: {} as HTMLElement,
  },
  hookState: new Map<string, { states: unknown[]; refs: Array<{ current: unknown }>; effects: Array<() => void | (() => void)> }>(),
  currentKey: 'root',
  stateIdx: 0,
  refIdx: 0,
}));

function getSlot() {
  let s = mocks.hookState.get(mocks.currentKey);
  if (!s) {
    s = { states: [], refs: [], effects: [] };
    mocks.hookState.set(mocks.currentKey, s);
  }
  return s;
}

vi.mock('react', async (importar) => {
  const real = await importar<typeof import('react')>();
  return {
    ...real,
    useId: () => 'id-perfil-teste',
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
      return slot.refs[idx]!;
    },
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useTransition: () => [false, (fn: () => void) => { fn(); }],
    useEffect: (fn: () => void | (() => void)) => {
      getSlot().effects.push(fn);
    },
    useLayoutEffect: (fn: () => void | (() => void)) => {
      getSlot().effects.push(fn);
    },
    useContext: () => mocks.janelaPlataforma,
  };
});

vi.mock('react-dom', async (importar) => {
  const real = await importar<typeof import('react-dom')>();
  return {
    ...real,
    createPortal: (children: ReactNode) => children,
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));

vi.mock('@/app/(shell)/acesso/perfis/acoes', () => ({
  criarPerfilAcessoAcao: mocks.criar,
  editarPerfilAcessoAcao: mocks.editar,
  alterarSituacaoPerfilAcessoAcao: mocks.alterarSituacao,
  excluirPerfilAcessoAcao: mocks.excluir,
}));

vi.mock('@/lib/acoes-cliente', () => ({
  editarPerfilAcao: mocks.editarPlataforma,
}));

import { TEXTOS_DESCARTE } from '@macuxierp/ui';
import {
  ListaPerfisAcesso,
  alternarPermissaoMatriz,
  clonarMatriz,
  matrizVazia,
  perfilAcessoAlterado,
} from './lista-perfis-acesso';
import { JanelaPerfil } from '@/app/plataforma/(portal)/perfis/janela-perfil';

interface No {
  type: unknown;
  props: Record<string, unknown>;
}

function ehNo(v: unknown): v is No {
  return typeof v === 'object' && v !== null && 'type' in v && 'props' in v;
}

function expandir(node: ReactNode, path = 'r'): ReactNode {
  if (Array.isArray(node)) return node.map((c, i) => expandir(c, `${path}.${i}`));
  if (!ehNo(node)) return node;
  if (typeof node.type === 'function') {
    const chave = `${path}:${node.type.name || 'anon'}`;
    const prevKey = mocks.currentKey;
    const prevS = mocks.stateIdx;
    const prevR = mocks.refIdx;
    mocks.currentKey = chave;
    mocks.stateIdx = 0;
    mocks.refIdx = 0;
    const slot = getSlot();
    slot.effects = [];
    const saida = (node.type as (p: Record<string, unknown>) => ReactNode)(node.props);
    const efeitos = [...slot.effects];
    mocks.currentKey = prevKey;
    mocks.stateIdx = prevS;
    mocks.refIdx = prevR;
    const expandido = expandir(saida, `${path}>${node.type.name || 'fn'}`);
    for (const ef of efeitos) {
      try {
        ef();
      } catch {
        // Ignora efeitos que exigem DOM completo neste harness
      }
    }
    return expandido;
  }
  const n: No = node;
  if (n.props?.children !== undefined) {
    return { type: n.type, props: { ...n.props, children: expandir(n.props.children as ReactNode, `${path}.c`) } } as unknown as ReactElement;
  }
  return n as unknown as ReactNode;
}

function achar(node: unknown, pred: (n: No) => boolean, out: No[] = []): No[] {
  if (Array.isArray(node)) {
    for (const x of node) achar(x, pred, out);
    return out;
  }
  if (!ehNo(node)) return out;
  if (pred(node)) out.push(node);
  if (node.props?.children !== undefined) achar(node.props.children, pred, out);
  return out;
}

function textoDe(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textoDe).join('');
  if (ehNo(node)) return textoDe(node.props?.children);
  return '';
}

const MATRIZ_FATURISTA: MatrizPerfisAcesso = {
  empresa: { ver: true, criar: false, editar: false, inativar: false },
  cadastros: { ver: true, criar: true, editar: true, inativar: false },
  precos_credito: { ver: true, criar: false, editar: false, inativar: false },
  pedidos: { ver: true, criar: true, editar: true, inativar: false },
  faturamento: { ver: true, criar: true, editar: true, inativar: false },
  fiscal: { ver: true, criar: false, editar: false, inativar: false },
  integracao_fdv: { ver: true, criar: false, editar: false, inativar: false },
};

const PERFIS: PerfilAcessoItem[] = [
  {
    id: '00000000-0000-4000-8000-000000000002',
    codigo: 'faturista',
    nome: 'Faturista',
    origem: 'personalizado',
    base_perfil: 'faturista',
    escopo: 'Cadastros, pedidos e emissão de NF-e',
    permissoes: MATRIZ_FATURISTA,
    ativo: true,
    usuarios: 5,
    updated_at: '2026-12-03T12:00:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000005',
    codigo: 'leitura',
    nome: 'Leitura',
    origem: 'padrao',
    base_perfil: 'leitura',
    escopo: 'Somente consulta',
    permissoes: matrizVazia(),
    ativo: true,
    usuarios: 1,
    updated_at: '2026-12-03T12:00:00.000Z',
  },
];

describe('ACH-3B-06: guarda de descarte em ListaPerfisAcesso (/core/perfis) e JanelaPerfil (/plataforma/perfis)', () => {
  beforeEach(() => {
    mocks.hookState.clear();
    mocks.push.mockReset();
    mocks.refresh.mockReset();
    mocks.janelaPlataforma.fechar.mockReset();
    mocks.janelaPlataforma.pedirFechar.mockReset();
    mocks.janelaPlataforma.marcarAlterado.mockReset();
  });

  it('perfilAcessoAlterado detecta alterações em nome, base_perfil, escopo e matriz de permissões', () => {
    const inicial = {
      nome: 'Faturista',
      base_perfil: 'faturista' as const,
      escopo: 'Escopo',
      permissoes: clonarMatriz(MATRIZ_FATURISTA),
    };
    expect(perfilAcessoAlterado(inicial, { ...inicial, permissoes: clonarMatriz(MATRIZ_FATURISTA) })).toBe(false);
    expect(perfilAcessoAlterado(inicial, { ...inicial, nome: 'Faturista Senior' })).toBe(true);
    expect(perfilAcessoAlterado(inicial, { ...inicial, base_perfil: 'vendedor' })).toBe(true);
    expect(perfilAcessoAlterado(inicial, { ...inicial, escopo: 'Outro' })).toBe(true);
    const matrizEditada = alternarPermissaoMatriz(inicial.permissoes, 'fiscal', 'criar', true);
    expect(perfilAcessoAlterado(inicial, { ...inicial, permissoes: matrizEditada })).toBe(true);
    const matrizRevertida = alternarPermissaoMatriz(matrizEditada, 'fiscal', 'criar', false);
    expect(perfilAcessoAlterado(inicial, { ...inicial, permissoes: matrizRevertida })).toBe(false);
  });

  it('sem alteração: + Novo fecha direto via Cancelar e via Escape sem exibir "Descartar as alterações?"', () => {
    const el = <ListaPerfisAcesso perfis={PERFIS} podeGerir />;
    let arvore = expandir(el);

    // Abre "+ Novo"
    const btnNovo = achar(arvore, (n) => n.type === 'button' && textoDe(n).includes('+ Novo'))[0]!;
    (btnNovo.props.onClick as () => void)();
    arvore = expandir(el);
    expect(achar(arvore, (n) => n.props?.role === 'dialog')).toHaveLength(1);

    // Clicar em Cancelar fecha imediatamente sem alertdialog
    const btnCancelar = achar(arvore, (n) => n.type === 'button' && textoDe(n) === 'Cancelar')[0]!;
    (btnCancelar.props.onClick as () => void)();
    arvore = expandir(el);
    expect(achar(arvore, (n) => n.props?.role === 'alertdialog')).toHaveLength(0);
    expect(achar(arvore, (n) => n.props?.role === 'dialog')).toHaveLength(0);

    // Reabre e pressiona Escape sem alterar nada -> fecha direto
    const btnNovo2 = achar(arvore, (n) => n.type === 'button' && textoDe(n).includes('+ Novo'))[0]!;
    (btnNovo2.props.onClick as () => void)();
    arvore = expandir(el);
    const dialogo = achar(arvore, (n) => n.props?.role === 'dialog')[0]!;
    (dialogo.props.onKeyDown as (ev: { key: string; stopPropagation: () => void }) => void)({
      key: 'Escape',
      stopPropagation: () => {},
    });
    arvore = expandir(el);
    expect(achar(arvore, (n) => n.props?.role === 'dialog')).toHaveLength(0);
    expect(achar(arvore, (n) => n.props?.role === 'alertdialog')).toHaveLength(0);
  });

  it('com alteração digitada no Nome ou na matriz: Cancelar, Escape e ← Voltar exibem "Descartar as alterações?" antes de fechar', () => {
    const el = <ListaPerfisAcesso perfis={PERFIS} podeGerir />;
    let arvore = expandir(el);

    // 1. Abre "+ Novo"
    const btnNovo = achar(arvore, (n) => n.type === 'button' && textoDe(n).includes('+ Novo'))[0]!;
    (btnNovo.props.onClick as () => void)();
    arvore = expandir(el);

    // 2. Digita nome e altera uma permissão na matriz
    const inputNome = achar(arvore, (n) => n.type === 'input' && n.props.id === 'perfil-nome')[0]!;
    (inputNome.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: 'Faturista Regional' } });
    arvore = expandir(el);

    // 3. Clicar em Cancelar abre confirmação "Descartar as alterações?" e NÃO fecha o diálogo
    const btnCancelar = achar(arvore, (n) => n.type === 'button' && textoDe(n) === 'Cancelar')[0]!;
    (btnCancelar.props.onClick as () => void)();
    arvore = expandir(el);

    expect(achar(arvore, (n) => n.props?.role === 'dialog')).toHaveLength(1);
    const alerta = achar(arvore, (n) => n.props?.role === 'alertdialog')[0];
    expect(alerta).toBeDefined();
    expect(textoDe(alerta)).toContain(TEXTOS_DESCARTE.titulo);

    // 4. "Continuar editando" mantém o nome digitado
    const btnContinuar = achar(arvore, (n) => n.type === 'button' && n.props['data-acao-descarte'] === 'continuar')[0]!;
    (btnContinuar.props.onClick as () => void)();
    arvore = expandir(el);
    expect(achar(arvore, (n) => n.props?.role === 'alertdialog')).toHaveLength(0);
    expect(achar(arvore, (n) => n.type === 'input' && n.props.id === 'perfil-nome')[0]!.props.value).toBe('Faturista Regional');

    // 5. Pressionar Escape também pede confirmação
    const dialogo = achar(arvore, (n) => n.props?.role === 'dialog')[0]!;
    (dialogo.props.onKeyDown as (ev: { key: string; stopPropagation: () => void }) => void)({
      key: 'Escape',
      stopPropagation: () => {},
    });
    arvore = expandir(el);
    expect(textoDe(achar(arvore, (n) => n.props?.role === 'alertdialog')[0])).toContain(TEXTOS_DESCARTE.titulo);

    // 6. Confirmar "Descartar" fecha o diálogo
    const btnDescartar = achar(arvore, (n) => n.type === 'button' && n.props['data-acao-descarte'] === 'descartar')[0]!;
    (btnDescartar.props.onClick as () => void)();
    arvore = expandir(el);
    expect(achar(arvore, (n) => n.props?.role === 'dialog')).toHaveLength(0);
  });

  it('alterar apenas uma permissão na matriz de permissões aciona a guarda de descarte no ← Voltar', () => {
    const el = <ListaPerfisAcesso perfis={PERFIS} podeGerir />;
    let arvore = expandir(el);

    const btnNovo = achar(arvore, (n) => n.type === 'button' && textoDe(n).includes('+ Novo'))[0]!;
    (btnNovo.props.onClick as () => void)();
    arvore = expandir(el);

    const checkbox = achar(arvore, (n) => n.type === 'input' && n.props.type === 'checkbox')[0]!;
    (checkbox.props.onChange as (ev: { target: { checked: boolean } }) => void)({ target: { checked: true } });
    arvore = expandir(el);

    const btnVoltar = achar(arvore, (n) => n.type === 'button' && n.props.className === 'mx-janela-voltar')[0]!;
    (btnVoltar.props.onClick as () => void)();
    arvore = expandir(el);

    expect(achar(arvore, (n) => n.props?.role === 'dialog')).toHaveLength(1);
    expect(textoDe(achar(arvore, (n) => n.props?.role === 'alertdialog')[0])).toContain(TEXTOS_DESCARTE.titulo);
  });

  it('JanelaPerfil (/plataforma/perfis) conecta marcarAlterado e chama janela.pedirFechar ao clicar em Cancelar', () => {
    const perfil: PerfilPlataformaMatriz = {
      perfil: 'consulta_equipe',
      permissoes: structuredClone(MATRIZ_PADRAO_PLATAFORMA.consulta_equipe),
      travados: paresTravadosPlataforma('consulta_equipe'),
    };
    const el = <JanelaPerfil perfil={perfil} />;
    let arvore = expandir(el);
    expect(mocks.janelaPlataforma.marcarAlterado).toHaveBeenLastCalledWith(false);

    const checkboxLivre = achar(arvore, (n) => n.type === 'input' && n.props.type === 'checkbox' && !n.props.disabled)[0]!;
    (checkboxLivre.props.onChange as (ev: { target: { checked: boolean } }) => void)({
      target: { checked: !checkboxLivre.props.checked },
    });
    arvore = expandir(el);
    expect(mocks.janelaPlataforma.marcarAlterado).toHaveBeenLastCalledWith(true);

    const cancelar = achar(arvore, (n) => n.type === 'a' && textoDe(n) === 'Cancelar')[0]!;
    (cancelar.props.onClick as (ev: { preventDefault: () => void }) => void)({ preventDefault: () => {} });
    expect(mocks.janelaPlataforma.pedirFechar).toHaveBeenCalledTimes(1);
    expect(mocks.janelaPlataforma.fechar).not.toHaveBeenCalled();
  });
});
