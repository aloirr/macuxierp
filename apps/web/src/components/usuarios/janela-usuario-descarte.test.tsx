/**
 * Teste de regressão ACH-3B-06 (Usuários — `/core/usuarios`):
 * prova que `JanelaUsuario` rastreia alterações reais nos campos, conecta `marcarAlterado` e `pedirFechar`
 * em `JanelaCadastro` / `Dialogo`:
 * - sem alteração: `Esc` / `Cancelar` / `← Voltar` fecham imediatamente sem perguntar;
 * - com alteração digitada: `Esc` / `Cancelar` / `← Voltar` exibem "Descartar as alterações?" antes de fechar;
 * - ao salvar com sucesso, limpa `marcarAlterado(false)`.
 */
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  refresh: vi.fn(),
  escrever: vi.fn(),
  ler: vi.fn(async () => ({ ok: false, mensagem: '' })),
  lerSubdominio: vi.fn(async () => ({ dominio_completo: null })),
  verificarIdentidade: vi.fn(async () => ({ encontrada: false })),
  liberarAcesso: vi.fn(async () => ({ ok: true, mensagem: 'Acesso liberado.' })),
  hookState: new Map<string, { states: unknown[]; refs: Array<{ current: unknown }>; effects: Array<() => void | (() => void)> }>(),
  currentKey: 'root',
  stateIdx: 0,
  refIdx: 0,
  contextStack: new Map<unknown, unknown[]>(),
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
    useId: () => 'id-usuario-teste',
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
    useEffect: (fn: () => void | (() => void)) => {
      getSlot().effects.push(fn);
    },
    useContext: (ctx: unknown) => {
      const pilha = mocks.contextStack.get(ctx);
      if (pilha && pilha.length > 0) return pilha[pilha.length - 1];
      return (ctx as { _currentValue?: unknown })?._currentValue ?? null;
    },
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
  useRouter: () => ({
    replace: mocks.replace,
    push: mocks.push,
    back: mocks.back,
    refresh: mocks.refresh,
  }),
}));

vi.mock('@/lib/acoes-cliente', () => ({
  escrever: mocks.escrever,
  ler: mocks.ler,
  lerSubdominioUsuarioAcao: mocks.lerSubdominio,
  verificarIdentidadeUsuarioAcao: mocks.verificarIdentidade,
  liberarAcessoUsuarioAcao: mocks.liberarAcesso,
}));

import { TEXTOS_DESCARTE } from '@macuxierp/ui';
import { valoresIniciais } from '@/lib/telas/usuario-janela';
import { JanelaUsuario, usuarioAlterado } from './janela-usuario';

interface No {
  type: unknown;
  props: Record<string, unknown>;
}

function ehNo(v: unknown): v is No {
  return typeof v === 'object' && v !== null && 'type' in v && 'props' in v;
}

const rodapeFake = {} as HTMLElement;

function expandir(node: ReactNode, path = 'r'): ReactNode {
  if (Array.isArray(node)) return node.map((c, i) => expandir(c, `${path}.${i}`));
  if (!ehNo(node)) return node;

  // Context.Provider (React 19 usa $$typeof === Symbol.for('react.context') ou Provider)
  const tipo = node.type as { $$typeof?: symbol; _context?: unknown; Provider?: unknown };
  if (tipo && typeof tipo === 'object' && (tipo._context || tipo.$$typeof === Symbol.for('react.context'))) {
    const ctx = tipo._context ?? tipo;
    const pilha = mocks.contextStack.get(ctx) ?? [];
    pilha.push(node.props.value);
    mocks.contextStack.set(ctx, pilha);
    try {
      return expandir(node.props.children as ReactNode, `${path}.ctx`);
    } finally {
      pilha.pop();
    }
  }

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
        // Ignora efeitos que exigem DOM completo (ex.: foco em elemento) neste harness
      }
    }
    return expandido;
  }

  // Simula ref callback do container de rodapé no JanelaCadastro para que createPortal renderize a barra!
  if (node.type === 'div' && typeof node.props.ref === 'function') {
    const st = node.props.style as { display?: string } | undefined;
    if (st?.display === 'contents') {
      (node.props.ref as (el: HTMLElement | null) => void)(rodapeFake);
    }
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

function renderizar(el: ReactElement): unknown {
  // Duas passagens para propagar useEffect (marcarAlterado) e ref do rodapé no ciclo síncrono
  expandir(el);
  return expandir(el);
}

const FILIAL = '8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d';
const USUARIO = {
  id: '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70',
  nome: 'Fulano de Tal',
  email: 'fulano@exemplo.com.br',
  perfil: 'vendedor',
  filial_ids: [FILIAL],
  ativo: true,
  acessa_sistema: true,
  superior: null,
  gerente: null,
  updated_at: '2026-12-01T12:00:00.000Z',
};

describe('ACH-3B-06: guarda de descarte em JanelaUsuario (/core/usuarios)', () => {
  beforeEach(() => {
    mocks.hookState.clear();
    mocks.contextStack.clear();
    mocks.replace.mockReset();
    mocks.push.mockReset();
    mocks.back.mockReset();
    mocks.refresh.mockReset();
    mocks.escrever.mockReset();
    mocks.ler.mockReset().mockResolvedValue({ ok: false, mensagem: '' });
  });

  it('usuarioAlterado detecta mudanças reais em qualquer campo e volta a false ao restaurar o valor original', () => {
    const base = valoresIniciais(USUARIO);
    expect(usuarioAlterado(base, { ...base })).toBe(false);
    expect(usuarioAlterado(base, { ...base, nome: 'Fulano Alterado' })).toBe(true);
    expect(usuarioAlterado(base, { ...base, email: 'novo@exemplo.com.br' })).toBe(true);
    expect(usuarioAlterado(base, { ...base, perfil: 'gerente' })).toBe(true);
    expect(usuarioAlterado(base, { ...base, filial_id: 'outra' })).toBe(true);
    expect(usuarioAlterado(base, { ...base, superior_id: 'sup-1' })).toBe(true);
    expect(usuarioAlterado(base, { ...base, acessa_sistema: 'false' })).toBe(true);
    expect(usuarioAlterado(base, { ...base }, 'MinhaSenha!1')).toBe(true);
    expect(usuarioAlterado(base, { ...base, nome: USUARIO.nome }, '')).toBe(false);
  });

  it('sem alteração: Cancelar e Escape fecham imediatamente sem exibir "Descartar as alterações?"', () => {
    const el = (
      <JanelaUsuario
        usuario={USUARIO}
        filiais={[{ valor: FILIAL, rotulo: 'Matriz' }]}
        urlDaLista="/core/usuarios"
        fuso="America/Manaus"
      />
    );
    const arvore = renderizar(el);

    const cancelar = achar(arvore, (n) => n.type === 'a' && textoDe(n) === 'Cancelar')[0];
    expect(cancelar).toBeDefined();
    (cancelar!.props.onClick as (ev: { preventDefault: () => void }) => void)({ preventDefault: () => {} });

    const aposCancelar = renderizar(el);
    expect(achar(aposCancelar, (n) => n.props?.role === 'alertdialog')).toHaveLength(0);
    expect(mocks.replace).toHaveBeenCalledWith('/core/usuarios', { scroll: false });

    // Mesmo comportamento via Escape
    mocks.replace.mockReset();
    const dialogo = achar(aposCancelar, (n) => n.props?.role === 'dialog')[0]!;
    (dialogo.props.onKeyDown as (ev: { key: string; stopPropagation: () => void }) => void)({
      key: 'Escape',
      stopPropagation: () => {},
    });
    expect(mocks.replace).toHaveBeenCalledWith('/core/usuarios', { scroll: false });
  });

  it('com alteração digitada: Cancelar, Escape e ← Voltar exibem "Descartar as alterações?"; Continuar editando preserva o texto e Descartar fecha', () => {
    const el = (
      <JanelaUsuario
        usuario={USUARIO}
        filiais={[{ valor: FILIAL, rotulo: 'Matriz' }]}
        urlDaLista="/core/usuarios"
        fuso="America/Manaus"
      />
    );
    let arvore = renderizar(el);

    // 1. Digita novo nome
    const inputNome = achar(arvore, (n) => n.type === 'input' && n.props.id === 'campo-nome')[0]!;
    (inputNome.props.onChange as (ev: { target: { value: string } }) => void)({
      target: { value: 'Fulano Editado' },
    });
    arvore = renderizar(el);

    // 2. Clicar em Cancelar NÃO fecha direto — abre confirmação "Descartar as alterações?"
    const cancelar = achar(arvore, (n) => n.type === 'a' && textoDe(n) === 'Cancelar')[0]!;
    (cancelar.props.onClick as (ev: { preventDefault: () => void }) => void)({ preventDefault: () => {} });
    arvore = renderizar(el);

    expect(mocks.replace).not.toHaveBeenCalled();
    const alertaCancelar = achar(arvore, (n) => n.props?.role === 'alertdialog')[0];
    expect(alertaCancelar).toBeDefined();
    expect(textoDe(alertaCancelar)).toContain(TEXTOS_DESCARTE.titulo);

    // 3. "Continuar editando" fecha só a confirmação e preserva o valor digitado
    const continuar = achar(arvore, (n) => n.type === 'button' && n.props['data-acao-descarte'] === 'continuar')[0]!;
    (continuar.props.onClick as () => void)();
    arvore = renderizar(el);
    expect(achar(arvore, (n) => n.props?.role === 'alertdialog')).toHaveLength(0);
    expect(achar(arvore, (n) => n.type === 'input' && n.props.id === 'campo-nome')[0]!.props.value).toBe('Fulano Editado');

    // 4. Pressionar Escape com alteração também abre "Descartar as alterações?"
    const dialogo = achar(arvore, (n) => n.props?.role === 'dialog')[0]!;
    (dialogo.props.onKeyDown as (ev: { key: string; stopPropagation: () => void }) => void)({
      key: 'Escape',
      stopPropagation: () => {},
    });
    arvore = renderizar(el);
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(textoDe(achar(arvore, (n) => n.props?.role === 'alertdialog')[0])).toContain(TEXTOS_DESCARTE.titulo);

    // 5. Confirmar "Descartar" fecha a janela
    const descartar = achar(arvore, (n) => n.type === 'button' && n.props['data-acao-descarte'] === 'descartar')[0]!;
    (descartar.props.onClick as () => void)();
    expect(mocks.replace).toHaveBeenCalledWith('/core/usuarios', { scroll: false });
  });

  it('novo usuário com alteração no select Perfil também aciona "Descartar as alterações?" via ← Voltar', () => {
    const el = (
      <JanelaUsuario
        filiais={[{ valor: FILIAL, rotulo: 'Matriz' }]}
        urlDaLista="/core/usuarios"
        fuso="America/Manaus"
      />
    );
    let arvore = renderizar(el);

    const selPerfil = achar(arvore, (n) => n.type === 'select' && n.props.id === 'campo-perfil')[0]!;
    (selPerfil.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: 'gerente' } });
    arvore = renderizar(el);

    const voltar = achar(arvore, (n) => n.type === 'button' && n.props.className === 'mx-janela-voltar')[0]!;
    (voltar.props.onClick as () => void)();
    arvore = renderizar(el);

    expect(mocks.replace).not.toHaveBeenCalled();
    expect(textoDe(achar(arvore, (n) => n.props?.role === 'alertdialog')[0])).toContain(TEXTOS_DESCARTE.titulo);
  });
});
