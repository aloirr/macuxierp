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

import {
  consultarCnpjPlataformaAcao,
  criarEmpresaAcao,
  criarEmpresaComPlanoAcao,
  lerEmpresaPlataformaAcao,
} from './acoes';
import { salvarFichaAcao } from './acoes-ficha';
import { ListaEmpresas, urlListaEmpresas } from '../lista-empresas';
import { JanelaCriarEmpresa, JanelaEditarEmpresa } from './janela-empresa';
import { FormularioEmpresa } from './nova/formulario';
import type { Plano } from '@macuxierp/platform-sdk';

const PLANOS_CATALOGO: Plano[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    codigo: 'essencial',
    versao: 1,
    nome: 'Essencial',
    ordem: 1,
    ativo: true,
    modalidade: 'por_usuario',
    preco_mensal_centavos: 29000,
    preco_por_vendedor_centavos: 0,
    minimo_mensal_centavos: 0,
    limite_usuarios: 3,
    limite_filiais_emissoras: 1,
    modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal'],
    adicionais: [
      { codigo: 'usuario_extra', preco_unitario_centavos: 4900, incluidos: 0 },
      { codigo: 'filial_extra', preco_unitario_centavos: 9900, incluidos: 0 },
      { codigo: 'integracao_fdv', preco_unitario_centavos: 12000, incluidos: 0 },
    ],
    meses_gratis_anual: 2,
    dias_teste: 14,
    cobranca: true,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    codigo: 'profissional',
    versao: 1,
    nome: 'Profissional',
    ordem: 2,
    ativo: true,
    modalidade: 'por_usuario',
    preco_mensal_centavos: 59000,
    preco_por_vendedor_centavos: 0,
    minimo_mensal_centavos: 0,
    limite_usuarios: 10,
    limite_filiais_emissoras: 3,
    modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
    adicionais: [
      { codigo: 'usuario_extra', preco_unitario_centavos: 4900, incluidos: 0 },
      { codigo: 'filial_extra', preco_unitario_centavos: 9900, incluidos: 0 },
    ],
    meses_gratis_anual: 2,
    dias_teste: 14,
    cobranca: true,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    codigo: 'empresarial',
    versao: 1,
    nome: 'Empresarial',
    ordem: 3,
    ativo: true,
    modalidade: 'por_usuario',
    preco_mensal_centavos: 99000,
    preco_por_vendedor_centavos: 0,
    minimo_mensal_centavos: 0,
    limite_usuarios: 25,
    limite_filiais_emissoras: 10,
    modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
    adicionais: [
      { codigo: 'usuario_extra', preco_unitario_centavos: 3900, incluidos: 0 },
      { codigo: 'filial_extra', preco_unitario_centavos: 7900, incluidos: 0 },
    ],
    meses_gratis_anual: 2,
    dias_teste: 14,
    cobranca: true,
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    codigo: 'combo_fdv',
    versao: 1,
    nome: 'Combo FDV',
    ordem: 4,
    ativo: true,
    modalidade: 'combo_fdv',
    preco_mensal_centavos: 0,
    preco_por_vendedor_centavos: 2500,
    minimo_mensal_centavos: 29000,
    limite_usuarios: 10,
    limite_filiais_emissoras: 2,
    modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
    adicionais: [{ codigo: 'filial_extra', preco_unitario_centavos: 9900, incluidos: 0 }],
    meses_gratis_anual: 2,
    dias_teste: 14,
    cobranca: true,
  },
];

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

  it('ERP-UI-05 (T-0240): + Novo abre Dialogo tamanho="grande" (960 px) sobre a lista preservando busca, sem Código do FDV e com rodapé único', () => {
    const html = renderToStaticMarkup(
      <ListaEmpresas
        empresas={[EMPRESA_A, EMPRESA_B]}
        planos={PLANOS_CATALOGO}
        vazio="Nenhuma."
        busca="alfa"
        novoInicial
      />,
    );
    expect(html).toContain('Alfa Distribuidora Ltda');
    expect(html).toContain('value="alfa"');
    expect(html).toContain('data-janela="grande"');
    expect(html).toContain('Nova empresa');
    expect(html).toContain('Dados e Endereço');
    expect(html).toContain('Plano e Licenças');
    expect(html).toContain('Administrador');
    expect(html).toContain('Consultar Receita');
    expect(html).toContain('Buscar CEP');
    expect(html).toContain('Subdomínio da empresa');
    expect(html).not.toContain('Código do FDV');
    expect(html).not.toContain('wizard-rodape-inline');
    const rodape = html.slice(html.indexOf('data-rodape-dialogo'));
    expect(rodape.indexOf('>Continuar</button>')).toBeLessThan(rodape.indexOf('>Cancelar</button>'));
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

  it('ERP-UI-05 (T-0240): criarEmpresaComPlanoAcao envia Idempotency-Key, normaliza erros aninhados e preserva empresa ativa nos cookies', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
      chamadasFetch.push({ metodo: init.method, pathname: new URL(url).pathname, corpo: init.body ?? '', headers: init.headers });
      if (chamadasFetch.length === 1) {
        return json({ empresa: EMPRESA_C, filial_matriz_id: null, admin_id: null }, 201);
      }
      return json(
        {
          codigo: 'DADOS_INVALIDOS',
          mensagem: 'Confira os dados enviados.',
          campos: { 'cadastro.slug_subdominio': 'Subdomínio já está em uso.', 'admin.email': 'E-mail já cadastrado.' },
        },
        409,
      );
    });

    const payload = {
      empresa: { nome: 'Gama Autopeças Ltda', uf: 'AM' as const, fuso: 'America/Manaus', slug: null },
      assinatura: {
        plano_id: PLANOS_CATALOGO[0]!.id,
        ciclo: 'mensal' as const,
        modo_inicio: 'ativa' as const,
        adicionais: {},
        vendedores_fdv: 0,
        pedido_id: '99999999-9999-4999-8999-999999999999',
      },
    };
    const ok = await criarEmpresaComPlanoAcao(payload, 'chave-plano-1');
    expect(ok).toEqual({ ok: true, valor: { empresa: EMPRESA_C, filial_matriz_id: null, admin_id: null } });
    expect(chamadasFetch[0]?.pathname).toBe('/v1/plataforma/empresas-com-plano');
    expect(chamadasFetch[0]?.headers['idempotency-key']).toBe('chave-plano-1');
    expect(revalidatePathMock).toHaveBeenCalledWith('/plataforma');
    expect(estadoCookies.gravados).toEqual([]);
    expect(estadoCookies.apagados).toEqual([]);
    expect(estadoCookies.jar.get('mx_acesso')).toBe('jwt-empresa-A-ativa');
    expect(estadoCookies.jar.get('mx_filial')).toBe('filial-empresa-A-ativa');

    const conflito = await criarEmpresaComPlanoAcao(payload, 'chave-plano-2');
    expect(conflito.ok).toBe(false);
    if (!conflito.ok) {
      expect(conflito.campos?.slug_subdominio).toBe('Subdomínio já está em uso.');
      expect(conflito.campos?.admin_usuario).toBe('E-mail já cadastrado.');
    }
  });

  it('ERP-UI-05 (T-0240): consultarCnpjPlataformaAcao chama /v1/plataforma/receita/consultar-cnpj e mapeia 404 amigável', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
      chamadasFetch.push({ metodo: init.method, pathname: new URL(url).pathname, corpo: init.body ?? '', headers: init.headers });
      if (chamadasFetch.length === 1) {
        return json(
          {
            cnpj: '11222333000181',
            razao_social: 'Gama Autopeças Ltda',
            nome_fantasia: 'Gama',
            situacao_cadastral: 'Ativa',
            data_situacao_cadastral: '2020-01-31',
            data_abertura: '2020-01-31',
            porte: 'EPP',
            natureza_juridica: 'Sociedade Empresária Limitada',
            cnae_principal: '4530701',
            cnae_secundarios: [],
            regime_receita: 'simples',
            email: 'fiscal@gama.example',
            telefone: '9232345678',
            logradouro: 'Av. Djalma Batista',
            numero: '100',
            complemento: null,
            bairro: 'Chapada',
            municipio: 'Manaus',
            municipio_ibge: '1302603',
            uf: 'AM',
            cep: '69050010',
            fuso_sugerido: 'America/Manaus',
            fonte: 'brasilapi',
            consultado_em: '2026-12-10T17:00:00.000Z',
          },
          200,
        );
      }
      return json({ codigo: 'NAO_ENCONTRADO', mensagem: 'CNPJ não localizado.' }, 404);
    });

    const ok = await consultarCnpjPlataformaAcao('11.222.333/0001-81');
    expect(ok.ok).toBe(true);
    expect(chamadasFetch[0]?.pathname).toBe('/v1/plataforma/receita/consultar-cnpj');

    const naoAchou = await consultarCnpjPlataformaAcao('11.444.777/0001-61');
    expect(naoAchou.ok).toBe(false);
    if (!naoAchou.ok) {
      expect(naoAchou.erro).toContain('CNPJ');
    }
  });

  it('ERP-UI-05 (T-0240): Etapa 2 exibe 4 planos sem jargão BKO, controla Piloto interno por podeUsarPiloto e Etapa 3 exibe sufixo e regras de senha', () => {
    const htmlPopup = renderToStaticMarkup(
      <JanelaCriarEmpresa
        chaveInicial="k-popup"
        planos={PLANOS_CATALOGO}
        podeUsarPiloto
        aoFechar={() => undefined}
        aoCriar={() => undefined}
      />,
    );
    expect(htmlPopup).toContain('data-janela="grande"');
    expect(htmlPopup).toContain('nova-empresa-wizard');
    expect(htmlPopup).toContain('Inscrição estadual');
    expect(htmlPopup).toContain('Inscrição municipal');
    expect(htmlPopup).toContain('.macuxifdv.com.br');
    expect(htmlPopup).not.toContain('Código do FDV');
    expect(htmlPopup).not.toContain('BKO');
    expect(htmlPopup).not.toContain('wizard-rodape-inline');

    const htmlEtapa2Super = renderToStaticMarkup(
      <FormularioEmpresa
        chaveInicial="k-e2-super"
        planos={PLANOS_CATALOGO}
        podeUsarPiloto
        estadoInicial={{ etapa: 2, plano_id: PLANOS_CATALOGO[0]!.id }}
      />,
    );
    expect(htmlEtapa2Super).toContain('Essencial');
    expect(htmlEtapa2Super).toContain('Profissional');
    expect(htmlEtapa2Super).toContain('Empresarial');
    expect(htmlEtapa2Super).toContain('Combo FDV');
    expect(htmlEtapa2Super).toContain('Piloto interno — sem cobrança');
    expect(htmlEtapa2Super).toContain('Integração FDV');
    expect(htmlEtapa2Super).toContain('Etapa anterior');
    expect(htmlEtapa2Super).not.toContain('BKO');

    const htmlEtapa2SemPiloto = renderToStaticMarkup(
      <FormularioEmpresa
        chaveInicial="k-e2-normal"
        planos={PLANOS_CATALOGO}
        podeUsarPiloto={false}
        estadoInicial={{ etapa: 2, plano_id: PLANOS_CATALOGO[3]!.id }}
      />,
    );
    expect(htmlEtapa2SemPiloto).not.toContain('Piloto interno — sem cobrança');
    expect(htmlEtapa2SemPiloto).toContain('Vendedores móveis');
    expect(htmlEtapa2SemPiloto).not.toContain('BKO');

    const htmlEtapa3 = renderToStaticMarkup(
      <FormularioEmpresa
        chaveInicial="k-solo"
        planos={PLANOS_CATALOGO}
        estadoInicial={{ etapa: 3, slug_subdominio: 'norte-pecas' }}
      />,
    );
    expect(htmlEtapa3).toContain('@norte-pecas.macuxifdv.com.br');
    expect(htmlEtapa3).toContain('Mínimo de 8 caracteres');
    expect(htmlEtapa3).toContain('Ativar caixa postal em Plataforma › E-mail');
    expect(htmlEtapa3).toContain('Etapa anterior');
    expect(htmlEtapa3).toContain('Criar empresa');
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
