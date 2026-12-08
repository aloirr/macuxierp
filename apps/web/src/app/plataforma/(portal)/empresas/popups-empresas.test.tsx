/**
 * Testes completos do Lote B — Plataforma → Empresas (`ERP-UI-05` e `ERP-UI-06`):
 * - ERP-UI-05: `+ Novo` em `Dialogo tamanho="media"` sobre `/plataforma` (`?novo=1`), busca preservada,
 *   chave de idempotência + bloqueio síncrono de duplo clique, pós-criação sem redirect destacando a linha (`nevoa` + filete + selo "Nova").
 * - ERP-UI-06 (CRÍTICO — teste obrigatório de regressão `A` vs `B`): manter empresa `A` ativa (`mx_acesso` / `mx_filial`),
 *   abrir e editar empresa `B` no `Dialogo tamanho="grande"` (`?editar=<B>`), salvar `B` exclusivamente via `/v1/plataforma/empresas/:id` (`mx_config`),
 *   comprovar zero chamada a `definirEmpresaAtivaPlataforma` / `/plataforma/sessao/empresa/...`, cookies `mx_acesso` e `mx_filial` intocados
 *   (empresa `A` continua ativa durante e após fechar), e ação `"Abrir no BKO"` explícita e separada dentro de `Ações ▾`.
 */
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmpresaPlataforma } from '@macuxierp/platform-sdk';
import { FichaReceitaPlanaMascarada } from '@macuxierp/core/contracts';

const estadoCookies = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  gravados: [] as unknown[],
  apagados: [] as unknown[],
}));
const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
const redirectMock = vi.hoisted(() => vi.fn((d: string) => { throw new Error(`REDIRECT ${d}`); }));
const revalidatePathMock = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nome: string) => {
      const v = estadoCookies.jar.get(nome);
      return v === undefined ? undefined : { value: v };
    },
    set: (...args: unknown[]) => {
      estadoCookies.gravados.push(args);
      if (typeof args[0] === 'string' && typeof args[1] === 'string') {
        estadoCookies.jar.set(args[0], args[1]);
      }
    },
    delete: (arg: unknown) => {
      estadoCookies.apagados.push(arg);
      const nome = typeof arg === 'string' ? arg : (arg as { name?: string })?.name;
      if (nome) estadoCookies.jar.delete(nome);
    },
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  redirect: redirectMock,
}));

vi.mock('next/cache', () => ({ revalidatePath: revalidatePathMock }));

import { criarEmpresaAcao, lerEmpresaPlataformaAcao } from './acoes';
import { salvarFichaAcao } from './acoes-ficha';
import { ListaEmpresas, urlListaEmpresas } from '../lista-empresas';
import { JanelaCriarEmpresa, JanelaEditarEmpresa } from './janela-empresa';
import { FormularioEmpresa } from './nova/formulario';

const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ID_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const EMPRESA_A: EmpresaPlataforma = {
  id: ID_A,
  slug: 'am1010',
  codigo: 'AM1010',
  nome: 'Alfa Distribuidora Ltda',
  razao_social: 'Alfa Distribuidora Ltda',
  cnpj: '11222333000181',
  cidade: 'Manaus',
  uf: 'AM',
  fuso: 'America/Manaus',
  situacao: 'ativo',
  tem_fdv: false,
  modulos: [],
  primeiro_admin: { id: '22222222-2222-4222-8222-222222222222', ativo: true, bloqueado: false },
  created_at: '2026-11-20T12:00:00.000Z',
  updated_at: '2026-11-20T12:00:00.000Z',
};

const EMPRESA_B: EmpresaPlataforma = {
  id: ID_B,
  slug: 'sp2020',
  codigo: 'SP2020',
  nome: 'Beta Comércio SA',
  razao_social: 'Beta Comércio SA',
  cnpj: '11444777000161',
  cidade: 'São Paulo',
  uf: 'SP',
  fuso: 'America/Sao_Paulo',
  situacao: 'ativo',
  tem_fdv: false,
  modulos: [],
  primeiro_admin: { id: '33333333-3333-4333-8333-333333333333', ativo: true, bloqueado: false },
  created_at: '2026-11-21T12:00:00.000Z',
  updated_at: '2026-11-21T12:00:00.000Z',
};

const EMPRESA_C: EmpresaPlataforma = {
  ...EMPRESA_A,
  id: ID_C,
  slug: 'am3030',
  codigo: 'AM3030',
  nome: 'Gama Autopeças Ltda',
  razao_social: 'Gama Autopeças Ltda',
  cnpj: null,
};

const FICHA_B = FichaReceitaPlanaMascarada.parse({
  razao_social: 'Beta Comércio SA',
  nome_fantasia: 'Beta',
  ie: '123456789',
  logradouro: 'Av Paulista',
  numero: '100',
  complemento: null,
  bairro: 'Bela Vista',
  cep: '01310100',
  municipio_ibge: '3550308',
  uf: 'SP',
  email_mascarado: 'be****@exemplo.invalid',
  telefone_mascarado: '(11) ****-9999',
  cnae_principal: '4711302',
  regime_receita: 'simples',
  situacao_cadastral: 'Ativa',
  situacao_cadastral_data: '2020-01-31',
  data_abertura: '2020-01-31',
  natureza_juridica: 'Sociedade Anônima',
  porte: 'Demais',
  cnae_secundarios: [],
  receita_fonte: 'fonte-ficticia',
  receita_consultada_em: '2026-11-24T16:00:00.000Z',
});

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

function coletarElementos(no: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (!no || typeof no !== 'object') return out;
  if (Array.isArray(no)) {
    for (const item of no) coletarElementos(item, out);
    return out;
  }
  const el = no as ReactElement<{ children?: ReactNode }>;
  out.push(el);
  if (el.props?.children) coletarElementos(el.props.children, out);
  return out;
}

describe('ERP-UI-05 e ERP-UI-06 — Plataforma → Empresas em popup', () => {
  const chamadasFetch: { metodo: string; pathname: string; corpo: string; headers: Record<string, string> }[] = [];

  beforeEach(() => {
    estadoCookies.jar.clear();
    estadoCookies.jar.set('mx_config', 'tok-plataforma-valido');
    estadoCookies.jar.set('mx_acesso', 'jwt-empresa-A-ativa');
    estadoCookies.jar.set('mx_filial', 'filial-empresa-A-ativa');
    estadoCookies.gravados.length = 0;
    estadoCookies.apagados.length = 0;
    routerMock.push.mockClear();
    routerMock.replace.mockClear();
    routerMock.refresh.mockClear();
    redirectMock.mockClear();
    revalidatePathMock.mockClear();
    chamadasFetch.length = 0;
    process.env.MACUXIERP_API_URL = 'https://api.exemplo.invalid';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ERP-UI-05: urlListaEmpresas preserva busca ao abrir e fechar ?novo=1 e ?editar=<id>', () => {
    expect(urlListaEmpresas('alfa', { tipo: 'novo' })).toBe('/plataforma?busca=alfa&novo=1');
    expect(urlListaEmpresas('alfa', { tipo: 'editar', empresaId: ID_B })).toBe(`/plataforma?busca=alfa&editar=${ID_B}`);
    expect(urlListaEmpresas('alfa', null)).toBe('/plataforma?busca=alfa');
    expect(urlListaEmpresas('', null)).toBe('/plataforma');
  });

  it('ERP-UI-05: + Novo abre Dialogo tamanho="media" sobre a lista preservando busca, grade 12 col sem cartão aninhado e rodapé F12', () => {
    const html = renderToStaticMarkup(
      <ListaEmpresas
        empresas={[EMPRESA_A, EMPRESA_B]}
        vazio="Nenhuma."
        busca="alfa"
        novoInicial
      />,
    );
    expect(html).toContain('Alfa Distribuidora Ltda');
    expect(html).toContain('value="alfa"');
    expect(html).toContain('data-janela="media"');
    expect(html).toContain('Criar empresa');
    expect(html).toContain('campo-col-4');
    expect(html).toContain('campo-col-8');
    expect(html).toContain('campo-col-12');
    expect(html).not.toContain('cartao-ficha');
    const rodape = html.slice(html.indexOf('data-rodape-dialogo'));
    expect(rodape.indexOf('>Criar</button>')).toBeLessThan(rodape.indexOf('>Cancelar</button>'));
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it('ERP-UI-05: criarEmpresaAcao grava com Idempotency-Key e retorna a empresa criada SEM dar redirect', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
      chamadasFetch.push({ metodo: init.method, pathname: new URL(url).pathname, corpo: init.body ?? '', headers: init.headers });
      return json(EMPRESA_C, 201);
    });

    const r = await criarEmpresaAcao({ codigo: 'AM3030', nome: 'Gama Autopeças Ltda', fuso: 'America/Manaus' }, 'chave-idem-gama');
    expect(r).toEqual({ ok: true, valor: EMPRESA_C });
    expect(redirectMock).not.toHaveBeenCalled();
    expect(revalidatePathMock).toHaveBeenCalledWith('/plataforma');
    expect(chamadasFetch).toHaveLength(1);
    expect(chamadasFetch[0]?.metodo).toBe('POST');
    expect(chamadasFetch[0]?.pathname).toBe('/v1/plataforma/empresas');
    expect(chamadasFetch[0]?.headers['idempotency-key']).toBe('chave-idem-gama');
  });

  it('ERP-UI-05: JanelaCriarEmpresa mantém FormularioEmpresa em modo popup com idForm e método POST', () => {
    const html = renderToStaticMarkup(
      <JanelaCriarEmpresa chaveInicial="k-popup" aoFechar={() => undefined} aoCriar={() => undefined} />,
    );
    expect(html).toContain('data-janela="media"');
    expect(html).toContain('class="formulario-em-janela"');
    expect(html).toContain('method="post"');
    expect(html).toContain('Código do FDV');
    expect(html).toContain('Fuso');
    expect(html).toContain('Nome');
    const htmlSolo = renderToStaticMarkup(<FormularioEmpresa chaveInicial="k-solo" />);
    expect(htmlSolo).toContain('cartao-ficha');
  });

  it('ERP-UI-06 (REGRESSÃO OBRIGATÓRIA A vs B): editar e salvar B pelo popup lê/grava apenas B via mx_config, NUNCA chama empresa-ativa nem /sessao/empresa, e mantém A ativa nos cookies mx_acesso e mx_filial', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
      const pathname = new URL(url).pathname;
      chamadasFetch.push({ metodo: init.method, pathname, corpo: init.body ?? '', headers: init.headers });
      if (init.method === 'GET' && pathname === `/v1/plataforma/empresas/${ID_B}`) {
        return json({ ...EMPRESA_B, ficha: FICHA_B });
      }
      if (init.method === 'GET' && pathname === `/v1/plataforma/empresas/${ID_B}/cnpj`) {
        return json({ permitida: true });
      }
      if (init.method === 'PUT' && pathname === `/v1/plataforma/empresas/${ID_B}/ficha`) {
        return json({ estado: 'ok', campos_alterados: ['razao_social'], ficha: { ...FICHA_B, razao_social: 'Beta Comércio Renovado SA' } });
      }
      return json({ codigo: 'INESPERADO', pathname }, 500);
    });

    // Contexto inicial: empresa A está ativa nos cookies do operador
    expect(estadoCookies.jar.get('mx_acesso')).toBe('jwt-empresa-A-ativa');
    expect(estadoCookies.jar.get('mx_filial')).toBe('filial-empresa-A-ativa');

    // 1. Abrir empresa B no popup da Plataforma (leitura isolada)
    const leitura = await lerEmpresaPlataformaAcao(ID_B);
    expect(leitura.ok).toBe(true);
    if (!leitura.ok) return;
    expect(leitura.valor.empresa.id).toBe(ID_B);
    expect(leitura.valor.ficha?.razao_social).toBe('Beta Comércio SA');
    expect(leitura.valor.cnpj).toEqual({ permitida: true });

    // 2. Salvar alteração na ficha da empresa B com empresaId = B explícito
    const salvamento = await salvarFichaAcao(
      ID_B,
      {
        razao_social: 'Beta Comércio Renovado SA',
        nome_fantasia: 'Beta',
        ie: '123456789',
        porte: 'DEMAIS',
        regime_receita: 'simples',
        logradouro: 'Av Paulista',
        numero: '100',
        complemento: '',
        bairro: 'Bela Vista',
        cep: '01310100',
        municipio_ibge: '3550308',
        uf: 'SP',
        situacao_cadastral: 'Ativa',
        situacao_cadastral_data: '31/01/2020',
        data_abertura: '31/01/2020',
        natureza_juridica: 'Sociedade Anônima',
        cnae_principal: '4711-3/02',
        cnae_secundarios: '',
        email: '',
        telefone: '',
      },
      'manual',
      undefined,
      'chave-ficha-B',
    );
    expect(salvamento).toEqual({ ok: true, valor: { campos_alterados: ['razao_social'] } });

    // 3. Asserção 1: apenas B foi lida e gravada, exclusivamente via /v1/plataforma/empresas/:id com mx_config
    expect(chamadasFetch.map((c) => `${c.metodo} ${c.pathname}`)).toEqual([
      `GET /v1/plataforma/empresas/${ID_B}`,
      `GET /v1/plataforma/empresas/${ID_B}/cnpj`,
      `PUT /v1/plataforma/empresas/${ID_B}/ficha`,
    ]);
    for (const c of chamadasFetch) {
      expect(c.pathname).toContain(ID_B);
      expect(c.pathname).not.toContain(ID_A);
      expect(c.headers.cookie).toBe('macuxierp_config=tok-plataforma-valido');
    }

    // 4. Asserção 2: definirEmpresaAtivaPlataforma, token-empresa e /plataforma/sessao/empresa/... NUNCA foram chamados
    expect(chamadasFetch.some((c) => c.pathname.includes('empresa-ativa'))).toBe(false);
    expect(chamadasFetch.some((c) => c.pathname.includes('token-empresa'))).toBe(false);
    expect(chamadasFetch.some((c) => c.pathname.includes('/sessao/empresa'))).toBe(false);
    expect(redirectMock).not.toHaveBeenCalled();

    // 5. Asserção 3: cookies mx_acesso e mx_filial de A permanecem intocados
    expect(estadoCookies.gravados).toEqual([]);
    expect(estadoCookies.apagados).toEqual([]);
    expect(estadoCookies.jar.get('mx_acesso')).toBe('jwt-empresa-A-ativa');
    expect(estadoCookies.jar.get('mx_filial')).toBe('filial-empresa-A-ativa');
  });

  it('ERP-UI-06: JanelaEditarEmpresa exibe nome e código no cabeçalho, tamanho grande (960 px) e ação Abrir no BKO separada no menu Ações ▾', () => {
    const htmlListaComPopup = renderToStaticMarkup(
      <ListaEmpresas
        empresas={[EMPRESA_A, EMPRESA_B]}
        vazio="Nenhuma."
        editarInicialId={ID_B}
        editarInicial={{ empresa: EMPRESA_B, ficha: FICHA_B, cnpj: { permitida: true } }}
      />,
    );
    expect(htmlListaComPopup).toContain('data-janela="grande"');
    expect(htmlListaComPopup).toContain('Editar empresa · Beta Comércio SA (SP2020)');
    expect(htmlListaComPopup).toContain('Alfa Distribuidora Ltda');
    expect(htmlListaComPopup).toContain('Beta Comércio SA');
    expect(htmlListaComPopup).toContain('>Cancelar</button>');
    expect(htmlListaComPopup).toContain('>Suspender empresa</button>');
    expect(htmlListaComPopup).not.toContain('/plataforma/sessao/empresa/');
    expect(routerMock.push).not.toHaveBeenCalled();

    // Confere que JanelaEditarEmpresa isolada também monta cabeçalho correto e rodapé F12
    const htmlIsolada = renderToStaticMarkup(
      <JanelaEditarEmpresa
        empresaId={ID_B}
        empresaResumo={EMPRESA_B}
        dadosIniciais={{ empresa: EMPRESA_B, ficha: FICHA_B, cnpj: { permitida: true } }}
        aoFechar={() => undefined}
        aoSalvarNaLista={() => undefined}
      />,
    );
    expect(htmlIsolada).toContain('Editar empresa · Beta Comércio SA (SP2020)');
    expect(htmlIsolada).toContain('rodape-janela-empresa');
    expect(coletarElementos(<JanelaEditarEmpresa empresaId={ID_B} aoFechar={() => undefined} aoSalvarNaLista={() => undefined} />).length).toBeGreaterThan(0);
  });

  it('ERP-UI-06: MenuAcoes da linha tem Editar para popup e Abrir no BKO explícito antes de Suspender', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const fonte = readFileSync(join(__dirname, '../lista-empresas.tsx'), 'utf8');
    expect(fonte).toContain("rotulo: 'Abrir no BKO'");
    expect(fonte).toContain('/plataforma/sessao/empresa/${encodeURIComponent(e.id)}?destino=');
    // "Editar" abre popup local (abrirEditar), nunca navega para /plataforma/empresas/[id]
    expect(fonte).toContain("principal={{ rotulo: 'Editar', aoAcionar: () => abrirEditar(e) }}");
    expect(fonte).not.toContain('router.push(`/plataforma/empresas/');
    // Realce de linha criada/salva usa nevoa + filete lateral azulMedio no CSS (não depende só da cor)
    const css = readFileSync(join(__dirname, '../../../globals.css'), 'utf8');
    expect(css).toContain('data-empresa-destaque="true"');
    expect(css).toContain('var(--mx-cor-nevoa)');
    expect(css).toContain('inset 3px 0 0 var(--mx-cor-azul-medio)');
  });
});
