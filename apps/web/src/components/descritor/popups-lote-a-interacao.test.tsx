/**
 * Testes interativos de ciclo completo dos 4 popups do Lote A (`ERP-UI-01`..`04`):
 * - ERP-UI-01: POST do cabeçalho da Tabela de preço transiciona na mesma janela para a aba "Itens de preço" e atualiza URL para `?editar=<novoId>`.
 * - ERP-UI-02: Grade de itens com 260 produtos e preços distintos por filial — paginação, filtro de filial, busca, edição preservada ao alternar abas e PUT em lote.
 * - ERP-UI-03: Regra fiscal em abas — erro em campo de outra aba troca a aba ativa e foca o campo, PUT com If-Match e guarda de descarte.
 * - ERP-UI-04: Pedido com múltiplos itens — confirmação de descarte preservando rascunho ao continuar editando, bloqueio de envio duplo e PUT com If-Match retornando à lista filtrada.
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
  janela: {
    urlDaLista: '/lista?filtro=1',
    fechar: vi.fn(),
    pedirFechar: vi.fn(),
    marcarAlterado: vi.fn(),
    definirTitulo: vi.fn(),
    salvou: vi.fn(),
    naoEncontrado: vi.fn(),
    rodape: null as HTMLElement | null,
  },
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
    useId: () => 'id-teste',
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
    useLayoutEffect: (fn: () => void | (() => void)) => {
      getSlot().effects.push(fn);
    },
    useContext: () => mocks.janela,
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
  buscarOpcoes: vi.fn(async () => ({ ok: true, itens: [] })),
}));

import { Dialogo, TEXTOS_DESCARTE } from '@macuxierp/ui';
import { valoresDaRegra } from '@macuxierp/fiscal/web';
import { JanelaTabelaPreco } from '@/components/cadastros-outros/janela-tabela-preco';
import { GradeItensPreco } from '@/components/cadastros-outros/grade-itens-preco';
import { FormularioRegra } from '@/components/fiscal/formulario-regra';
import { FormularioPedido } from '@/components/pedido/formulario-pedido';
import type { LinhaPreco, MetadadoProdutoPreco } from '@/lib/telas/cadastros-outros/itens-preco';

type No = ReactElement<{ children?: ReactNode; [k: string]: unknown }>;

function montarArvore(el: ReactNode, key = 'root'): ReactNode {
  if (Array.isArray(el)) return el.map((c, i) => montarArvore(c, `${key}.${i}`));
  if (!el || typeof el !== 'object' || !('type' in el)) return el;
  const e = el as No;
  if (typeof e.type === 'function') {
    const fn = e.type as (p: Record<string, unknown>) => ReactNode;
    const prevKey = mocks.currentKey;
    const prevS = mocks.stateIdx;
    const prevR = mocks.refIdx;
    const prevM = mocks.memoIdx;
    const compKey = `${key}/${fn.name || 'anon'}:${String(e.key ?? '')}`;
    mocks.currentKey = compKey;
    mocks.stateIdx = 0;
    mocks.refIdx = 0;
    mocks.memoIdx = 0;
    const slot = getSlot();
    slot.effects = [];
    const out = fn(e.props);
    const efeitos = [...slot.effects];
    mocks.currentKey = prevKey;
    mocks.stateIdx = prevS;
    mocks.refIdx = prevR;
    mocks.memoIdx = prevM;
    for (const ef of efeitos) ef();
    return montarArvore(out, compKey);
  }
  if (e.props && 'children' in e.props) {
    return { ...e, props: { ...e.props, children: montarArvore(e.props.children, key) } };
  }
  return e;
}

function achar(no: ReactNode, teste: (e: No) => boolean, saida: No[] = []): No[] {
  if (Array.isArray(no)) no.forEach((n) => achar(n, teste, saida));
  else if (no && typeof no === 'object' && 'props' in no) {
    const e = no as No;
    if (teste(e)) saida.push(e);
    achar(e.props.children, teste, saida);
  }
  return saida;
}

function textoDe(no: ReactNode): string {
  if (typeof no === 'string' || typeof no === 'number') return String(no);
  if (Array.isArray(no)) return no.map(textoDe).join('');
  if (no && typeof no === 'object' && 'props' in no) return textoDe((no as No).props.children);
  return '';
}

const uid = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const TABELA_NOVA_ID = uid(555);
const FILIAL_1 = uid(901);
const FILIAL_2 = uid(902);
const CLIENTE_ID = uid(701);
const PROD_1 = uid(801);
const PROD_2 = uid(802);
const PEDIDO_ID = uid(601);
const REGRA_ID = uid(401);

beforeEach(() => {
  mocks.hookState.clear();
  mocks.currentKey = 'root';
  mocks.stateIdx = 0;
  mocks.refIdx = 0;
  mocks.memoIdx = 0;
  mocks.replace.mockReset();
  mocks.push.mockReset();
  mocks.back.mockReset();
  mocks.refresh.mockReset();
  mocks.escrever.mockReset();
  mocks.ler.mockReset().mockResolvedValue({ ok: false, mensagem: '' });
  mocks.janela.urlDaLista = '/lista?filtro=1';
  mocks.janela.fechar.mockReset();
  mocks.janela.pedirFechar.mockReset();
  mocks.janela.marcarAlterado.mockReset();
  mocks.janela.definirTitulo.mockReset();
  mocks.janela.salvou.mockReset();
  mocks.janela.naoEncontrado.mockReset();
  mocks.janela.rodape = null;
  (globalThis as unknown as { document: unknown }).document = {
    activeElement: null,
    body: { style: { overflow: '' } },
    documentElement: { clientWidth: 1366, clientHeight: 768 },
    getElementById: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
});

describe('Ciclos interativos reais do Lote A (ERP-UI-01..04)', () => {
  it('ERP-UI-01: gravar cabeçalho de nova tabela de preço abre automaticamente a aba "Itens de preço" na mesma janela e atualiza URL para ?editar=<novoId>', async () => {
    mocks.escrever.mockResolvedValueOnce({ ok: true, id: TABELA_NOVA_ID, definitivo: true });
    const props = {
      itensIniciais: [] as readonly LinhaPreco[],
      filiais: [{ valor: FILIAL_1, rotulo: 'Filial 01 · Manaus' }],
      produtos: [],
      metadadosProdutos: [] as readonly MetadadoProdutoPreco[],
      perfil: 'administrador' as const,
      rotaLista: '/cadastros/tabelas-preco',
      urlDaLista: '/cadastros/tabelas-preco?busca=atacado',
      filtrosAtivos: { busca: 'atacado' },
    };

    // 1. Render inicial: aba Itens de preço desabilitada ("Disponível depois de salvar")
    let arvore = montarArvore(<JanelaTabelaPreco {...props} />);
    expect(textoDe(arvore)).toContain('Disponível depois de salvar');

    // 2. Preenche nome e vigência inicial
    const inputNome = achar(arvore, (e) => e.type === 'input' && e.props.id === 'campo-nome')[0]!;
    (inputNome.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: 'Atacado 2026' } });
    const inputInicio = achar(arvore, (e) => e.type === 'input' && e.props.id === 'campo-vigencia_inicio')[0]!;
    (inputInicio.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: '2026-01-01' } });

    arvore = montarArvore(<JanelaTabelaPreco {...props} />);
    expect(mocks.janela.marcarAlterado).toHaveBeenCalledWith(true);

    // 3. Envia POST do cabeçalho
    const form = achar(arvore, (e) => e.type === 'form')[0]!;
    await (form.props.onSubmit as (ev: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => {} });

    expect(mocks.escrever).toHaveBeenCalledWith(
      expect.objectContaining({
        metodo: 'POST',
        caminho: '/v1/cadastros/tabelas-preco',
        corpo: expect.objectContaining({ nome: 'Atacado 2026', vigencia_inicio: '2026-01-01' }),
      }),
    );
    // Não fechou a janela (`salvou` NÃO chamado), atualizou título e URL para `?editar=<novoId>` preservando `busca=atacado`, e atualizou lista ao fundo
    expect(mocks.janela.salvou).not.toHaveBeenCalled();
    expect(mocks.janela.definirTitulo).toHaveBeenCalledWith('Editar tabela de preço · Atacado 2026');
    expect(mocks.replace).toHaveBeenCalledWith(`/cadastros/tabelas-preco?busca=atacado&editar=${TABELA_NOVA_ID}`, { scroll: false });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    // 4. Re-render na mesma janela: aba "Itens de preço" agora ativa (`aria-selected=true`) e grade pronta para incluir itens!
    arvore = montarArvore(<JanelaTabelaPreco {...props} />);
    const abaItens = achar(arvore, (e) => e.type === 'button' && e.props.role === 'tab' && textoDe(e) === 'Itens de preço')[0]!;
    expect(abaItens.props['aria-selected']).toBe(true);
    expect(textoDe(arvore)).toContain('Adicionar linha');
  });

  it('ERP-UI-02: tabela com 260 produtos e preços distintos por filial — paginação, filtro por filial, edição preservada ao alternar abas e PUT em lote', async () => {
    mocks.escrever.mockResolvedValueOnce({ ok: true, definitivo: true });
    const itens: LinhaPreco[] = [];
    const produtos = [];
    const metadados: MetadadoProdutoPreco[] = [];
    for (let i = 1; i <= 260; i++) {
      const pid = uid(1000 + i);
      const filial = i % 2 === 0 ? FILIAL_2 : FILIAL_1;
      itens.push({
        chave: `k-${i}`,
        filial_id: filial,
        produto_id: pid,
        unidade: 'UN',
        quantidade_embalagem: 1,
        preco_centavos: i % 2 === 0 ? '42,50' : '31,00',
        desconto_maximo_bp: '',
      });
      produtos.push({
        valor: pid,
        rotulo: `P${String(i).padStart(3, '0')} · Item ${i}`,
        partes: { codigo: `P${String(i).padStart(3, '0')}`, nome: `Item ${i}`, documento: '' },
      });
      metadados.push({
        id: pid,
        codigo: `P${String(i).padStart(3, '0')}`,
        descricao: `Item ${i}`,
        unidade_comercial: 'UN',
        caixa_master_unidade: null,
        caixa_master_quantidade: null,
      });
    }

    const props = {
      tabela: {
        id: TABELA_NOVA_ID,
        valores: { nome: 'Tabela 260', vigencia_inicio: '2026-01-01', vigencia_fim: '' },
        original: { id: TABELA_NOVA_ID, nome: 'Tabela 260', vigencia_inicio: '2026-01-01', vigencia_fim: null, padrao: false, external_id: null, inativo: false },
      },
      itensIniciais: itens,
      filiais: [
        { valor: FILIAL_1, rotulo: 'Filial 01 · Manaus' },
        { valor: FILIAL_2, rotulo: 'Filial 02 · Boa Vista' },
      ],
      produtos,
      metadadosProdutos: metadados,
      perfil: 'administrador' as const,
      rotaLista: '/cadastros/tabelas-preco',
      urlDaLista: '/cadastros/tabelas-preco?busca=260',
      filtrosAtivos: { busca: '260' },
    };

    // 1. Abre na aba Dados cadastrais, alterna para Itens de preço
    let arvore = montarArvore(<JanelaTabelaPreco {...props} />);
    const abaItens = achar(arvore, (e) => e.type === 'button' && e.props.role === 'tab' && textoDe(e) === 'Itens de preço')[0]!;
    (abaItens.props.onClick as () => void)();
    arvore = montarArvore(<JanelaTabelaPreco {...props} />);

    // 2. Paginação: página 1 tem 25 inputs de preço, clica em Próxima → página 2 (26–50 de 260)
    expect(achar(arvore, (e) => e.type === 'input' && typeof e.props['aria-label'] === 'string' && String(e.props['aria-label']).startsWith('Preço unitário')).length).toBe(25);
    const btnProxima = achar(arvore, (e) => e.type === 'button' && textoDe(e) === 'Próxima')[0]!;
    (btnProxima.props.onClick as () => void)();
    arvore = montarArvore(<JanelaTabelaPreco {...props} />);
    expect(textoDe(arvore)).toContain('Mostrando 26–50 de 260 itens');

    // 3. Filtra por Filial 02 (130 itens) e busca P256 (1 item com preço 42,50 da Filial 02)
    const selectFilial = achar(arvore, (e) => e.type === 'select' && e.props['aria-label'] === 'Filtrar por filial')[0]!;
    (selectFilial.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: FILIAL_2 } });
    arvore = montarArvore(<JanelaTabelaPreco {...props} />);
    expect(textoDe(arvore)).toContain('de 130 itens');

    const inputBusca = achar(arvore, (e) => e.type === 'input' && e.props['aria-label'] === 'Buscar por código ou produto')[0]!;
    (inputBusca.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: 'P256' } });
    arvore = montarArvore(<JanelaTabelaPreco {...props} />);
    const inputPreco256 = achar(arvore, (e) => e.type === 'input' && e.props['aria-label'] === 'Preço unitário, linha 256')[0]!;
    expect(inputPreco256.props.value).toBe('42,50');

    // 4. Edita preço do produto 256 para 55,90
    (inputPreco256.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: '55,90' } });
    arvore = montarArvore(<JanelaTabelaPreco {...props} />);

    // 5. Alterna para Dados cadastrais, edita o nome e volta para Itens de preço → ambas as edições preservadas!
    const abaDados = achar(arvore, (e) => e.type === 'button' && e.props.role === 'tab' && textoDe(e) === 'Dados cadastrais')[0]!;
    (abaDados.props.onClick as () => void)();
    arvore = montarArvore(<JanelaTabelaPreco {...props} />);
    const inputNome = achar(arvore, (e) => e.type === 'input' && e.props.id === 'campo-nome')[0]!;
    (inputNome.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: 'Tabela 260 Editada' } });
    arvore = montarArvore(<JanelaTabelaPreco {...props} />);

    const abaItens2 = achar(arvore, (e) => e.type === 'button' && e.props.role === 'tab' && textoDe(e) === 'Itens de preço')[0]!;
    (abaItens2.props.onClick as () => void)();
    arvore = montarArvore(<JanelaTabelaPreco {...props} />);

    // Preço editado preservado após alternar abas!
    const inputPrecoAposTroca = achar(arvore, (e) => e.type === 'input' && e.props['aria-label'] === 'Preço unitário, linha 256')[0]!;
    expect(inputPrecoAposTroca.props.value).toBe('55,90');
    const inputNomePreservado = achar(arvore, (e) => e.type === 'input' && e.props.id === 'campo-nome')[0]!;
    expect(inputNomePreservado.props.value).toBe('Tabela 260 Editada');

    // 6. Salva o lote de itens via PUT /v1/cadastros/tabelas-preco/:id/itens
    const grade = montarArvore(
      <GradeItensPreco
        tabelaId={TABELA_NOVA_ID}
        iniciais={[{ ...itens[255]!, preco_centavos: '42,50' }]}
        filiais={props.filiais}
        produtos={produtos}
        metadadosProdutos={metadados}
        perfil="administrador"
        proxima={null}
        rota="/cadastros/tabelas-preco"
      />,
      'grade-put',
    );
    const inp = achar(grade, (e) => e.type === 'input' && typeof e.props['aria-label'] === 'string' && String(e.props['aria-label']).startsWith('Preço unitário'))[0]!;
    (inp.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: '55,90' } });
    const grade2 = montarArvore(
      <GradeItensPreco
        tabelaId={TABELA_NOVA_ID}
        iniciais={[{ ...itens[255]!, preco_centavos: '42,50' }]}
        filiais={props.filiais}
        produtos={produtos}
        metadadosProdutos={metadados}
        perfil="administrador"
        proxima={null}
        rota="/cadastros/tabelas-preco"
      />,
      'grade-put',
    );
    const btnSalvarItens = achar(grade2, (e) => e.type === 'button' && textoDe(e) === 'Salvar itens')[0]!;
    await (btnSalvarItens.props.onClick as () => Promise<void>)();
    expect(mocks.escrever).toHaveBeenCalledWith(
      expect.objectContaining({
        metodo: 'PUT',
        caminho: `/v1/cadastros/tabelas-preco/${TABELA_NOVA_ID}/itens`,
      }),
    );
  });

  it('ERP-UI-03: erro em campo de outra aba na Regra fiscal troca automaticamente para a aba com erro e foca o campo; PUT envia If-Match', async () => {
    const focado = vi.fn();
    const docAnterior = globalThis.document;
    // Simula document.getElementById para confirmar foco automático no campo com erro em outra aba
    (globalThis as unknown as { document: unknown }).document = {
      getElementById: (id: string) => (id === 'campo-fonte_referencia' ? { focus: focado } : null),
    };
    try {
      const iniciais = {
        ...valoresDaRegra(),
        tributo: 'icms',
        ncm_prefixo: '2202',
        cfop: '5102',
        uf_origem: 'AM',
        uf_destino: 'SP',
        codigo: '00',
        aliquota_icms: '18',
        fonte_tipo: 'convenio',
        fonte_referencia: '', // inválido: mora na aba "dados"
        versao: '1',
        vigencia_inicio: '2026-01-01',
      };

      // 1. Renderiza na aba "dados" e navega para "Reforma tributária"
      let arvore = montarArvore(
        <FormularioRegra modo="editar" perfil="fiscal" valores={iniciais} id={REGRA_ID} versao="2026-12-01T10:00:00.000Z" filtrosAtivos={{ tributo: 'icms', uf_destino: 'SP' }} />,
      );
      const abaReforma = achar(arvore, (e) => e.type === 'button' && e.props.role === 'tab' && textoDe(e) === 'Reforma tributária')[0]!;
      (abaReforma.props.onClick as () => void)();
      arvore = montarArvore(
        <FormularioRegra modo="editar" perfil="fiscal" valores={iniciais} id={REGRA_ID} versao="2026-12-01T10:00:00.000Z" filtrosAtivos={{ tributo: 'icms', uf_destino: 'SP' }} />,
      );
      expect(achar(arvore, (e) => e.type === 'button' && e.props.role === 'tab' && textoDe(e) === 'Reforma tributária')[0]!.props['aria-selected']).toBe(true);

      // 2. Tenta salvar com erro em campo de outra aba (`fonte_referencia` na aba `dados`)
      const form = achar(arvore, (e) => e.type === 'form')[0]!;
      await (form.props.onSubmit as (ev: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => {} });
      arvore = montarArvore(
        <FormularioRegra modo="editar" perfil="fiscal" valores={iniciais} id={REGRA_ID} versao="2026-12-01T10:00:00.000Z" filtrosAtivos={{ tributo: 'icms', uf_destino: 'SP' }} />,
      );

      // Trocou automaticamente para a aba "Dados cadastrais" e focou `campo-fonte_referencia`!
      expect(achar(arvore, (e) => e.type === 'button' && e.props.role === 'tab' && textoDe(e) === 'Dados cadastrais')[0]!.props['aria-selected']).toBe(true);
      expect(focado).toHaveBeenCalled();
      expect(mocks.escrever).not.toHaveBeenCalled();

      // 3. Corrige `fonte_referencia` e altera `uf_destino` para `RJ` (saindo do filtro `uf_destino=SP`) e salva via PUT com If-Match
      mocks.escrever.mockResolvedValueOnce({ ok: true, definitivo: true });
      const inpRef = achar(arvore, (e) => e.type === 'input' && e.props.id === 'campo-fonte_referencia')[0]!;
      (inpRef.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: 'Convênio 142/2018' } });
      const selUfDest = achar(arvore, (e) => e.type === 'select' && e.props.id === 'campo-uf_destino')[0]!;
      (selUfDest.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: 'RJ' } });

      arvore = montarArvore(
        <FormularioRegra modo="editar" perfil="fiscal" valores={iniciais} id={REGRA_ID} versao="2026-12-01T10:00:00.000Z" filtrosAtivos={{ tributo: 'icms', uf_destino: 'SP' }} />,
      );
      expect(mocks.janela.marcarAlterado).toHaveBeenCalledWith(true);

      // Clicar em Cancelar aciona `pedirFechar` (guarda de descarte!)
      const btnCancelar = achar(arvore, (e) => e.type === 'button' && textoDe(e) === 'Cancelar')[0]!;
      (btnCancelar.props.onClick as () => void)();
      expect(mocks.janela.pedirFechar).toHaveBeenCalledTimes(1);

      const form2 = achar(arvore, (e) => e.type === 'form')[0]!;
      await (form2.props.onSubmit as (ev: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => {} });
      expect(mocks.escrever).toHaveBeenCalledWith(
        expect.objectContaining({
          metodo: 'PUT',
          caminho: `/v1/fiscal/regras/${REGRA_ID}`,
          versao: '2026-12-01T10:00:00.000Z',
        }),
      );
      expect(mocks.janela.salvou).toHaveBeenCalledWith('Regra fiscal salva. O registro não atende mais ao filtro atual.');
    } finally {
      (globalThis as unknown as { document: unknown }).document = docAnterior;
    }
  });

  it('ERP-UI-04: pedido com múltiplos itens — confirmação de descarte preserva rascunho ao continuar editando, bloqueia envio duplo e salva via PUT com If-Match', async () => {
    const inicial = {
      cliente: { id: CLIENTE_ID, rotulo: 'Auto Peças Rio Negro Ltda' },
      filial: FILIAL_1,
      vendedor: '',
      condicao: '',
      tabela: '',
      observacao: 'Obs inicial',
      frete: 'CIF' as const,
      itens: [
        { produto_id: PROD_1, codigo: 'FIL-01', descricao: 'Filtro de óleo', quantidade: '2', preco: '45,00', desconto: '' },
        { produto_id: PROD_2, codigo: 'PAS-02', descricao: 'Pastilha de freio', quantidade: '1', preco: '120,00', desconto: '' },
      ],
    };

    const propsPedido = {
      rota: '/pedido/pedidos/:id/editar',
      inicial,
      edicao: { id: PEDIDO_ID, versao: '2026-12-01T15:30:00.000Z' },
      filiais: [
        { valor: FILIAL_1, rotulo: 'Filial 01 · Manaus', minimoCifCents: 250_000, minimoFaturamentoCents: 50_000 },
        { valor: FILIAL_2, rotulo: 'Filial 02 · Boa Vista', minimoCifCents: 250_000, minimoFaturamentoCents: 50_000 },
      ],
      vendedores: [],
      condicoes: [],
      tabelas: [],
      fretePadrao: 'CIF' as const,
      filtrosAtivos: { filial_id: FILIAL_1 },
    };

    // 1. Edita observação e quantidade do item 2
    let arvore = montarArvore(<FormularioPedido {...propsPedido} />);
    const inpObs = achar(arvore, (e) => e.type === 'input' && e.props.id === 'pedido-observacao')[0]!;
    (inpObs.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: 'Rascunho em memória' } });
    const inpQtd2 = achar(arvore, (e) => e.type === 'input' && e.props['aria-label'] === 'Quantidade do item 2')[0]!;
    (inpQtd2.props.onChange as (ev: { target: { value: string } }) => void)({ target: { value: '4' } });

    arvore = montarArvore(<FormularioPedido {...propsPedido} />);
    expect(mocks.janela.marcarAlterado).toHaveBeenCalledWith(true);

    // 2. Simula guarda de descarte real do Dialogo: pedir fechar com alterado=true abre "Descartar as alterações?" e "Continuar editando" mantém o rascunho em memória!
    const aoFecharReal = vi.fn();
    let dialogo = montarArvore(
      <Dialogo titulo="Editar pedido · 000215" tamanho="grande" alterado aoFechar={aoFecharReal}>
        <p>conteúdo</p>
      </Dialogo>,
      'dialogo-descarte',
    );
    const btnX = achar(dialogo, (e) => e.type === 'button' && e.props['aria-label'] === 'Fechar')[0]!;
    (btnX.props.onClick as () => void)();
    dialogo = montarArvore(
      <Dialogo titulo="Editar pedido · 000215" tamanho="grande" alterado aoFechar={aoFecharReal}>
        <p>conteúdo</p>
      </Dialogo>,
      'dialogo-descarte',
    );
    expect(textoDe(dialogo)).toContain(TEXTOS_DESCARTE.titulo);
    expect(aoFecharReal).not.toHaveBeenCalled();

    // Clica em "Continuar editando" → fecha só a confirmação, NÃO chama aoFecharReal, e o rascunho do pedido permanece intacto!
    const btnContinuar = achar(dialogo, (e) => e.type === 'button' && e.props['data-acao-descarte'] === 'continuar')[0]!;
    (btnContinuar.props.onClick as () => void)();
    expect(aoFecharReal).not.toHaveBeenCalled();

    arvore = montarArvore(<FormularioPedido {...propsPedido} />);
    expect(achar(arvore, (e) => e.type === 'input' && e.props.id === 'pedido-observacao')[0]!.props.value).toBe('Rascunho em memória');
    expect(achar(arvore, (e) => e.type === 'input' && e.props['aria-label'] === 'Quantidade do item 2')[0]!.props.value).toBe('4');

    // 3. Bloqueio de envio duplo: dois submits simultâneos disparam apenas 1 chamada PUT com If-Match
    let resolverPut!: (v: unknown) => void;
    mocks.escrever.mockImplementationOnce(() => new Promise((res) => { resolverPut = res; }));

    const form = achar(arvore, (e) => e.type === 'form')[0]!;
    const p1 = (form.props.onSubmit as (ev: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => {} });
    const p2 = (form.props.onSubmit as (ev: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => {} });
    resolverPut({ ok: true, definitivo: true });
    await Promise.all([p1, p2]);

    expect(mocks.escrever).toHaveBeenCalledTimes(1);
    expect(mocks.escrever).toHaveBeenCalledWith(
      expect.objectContaining({
        metodo: 'PUT',
        caminho: `/v1/pedido/pedidos/${PEDIDO_ID}`,
        versao: '2026-12-01T15:30:00.000Z',
        recarregar: '/lista?filtro=1',
      }),
    );
    expect(mocks.janela.salvou).toHaveBeenCalledWith('Pedido salvo.');
  });
});
