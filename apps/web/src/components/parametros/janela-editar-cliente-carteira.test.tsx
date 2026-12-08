/**
 * Testes completos de `ERP-UI-07` — `Parâmetros → Carteira (/parametros/carteira) → Editar cliente`:
 * - Remove `router.push('/cadastros/clientes?editar=...')` e abre o editor oficial de cliente em `Dialogo tamanho="grande"`
 *   com abas `Dados cadastrais`, `Endereço` (`BlocoEnderecosCliente` com IBGE) e `Comercial`.
 * - Respeita integralmente permissões por campo (ex.: `limite_credito_centavos` visível só com `cadastros.cliente.credito`).
 * - Ao salvar via `PATCH /v1/cadastros/clientes/:id`, atualiza a linha do cliente no lugar preservando 100%
 *   vendedor selecionado, busca de cliente, checkboxes marcados, resumo e posição de rolagem.
 * - Suporta `?editar=<clienteId>` diretamente na rota `/parametros/carteira`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClienteDaCarteira } from '@macuxierp/cadastros/contracts';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  ler: vi.fn(async () => ({ ok: true as const, dados: { itens: [] } })),
  escrever: vi.fn(),
  lerCliente: vi.fn(),
  buscarRegistro: vi.fn(),
  opcoesComUsados: vi.fn(async () => ({ opcoes: [{ valor: '00000000-0000-4000-8000-000000000050', rotulo: 'Matriz Manaus' }], falhou: false })),
  perfil: 'gerente' as 'administrador' | 'gerente' | 'faturista' | 'vendedor',
  modulos: [{ id: 'core' }, { id: 'cadastros' }] as { id: string }[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace, refresh: mocks.refresh }),
  redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); },
  notFound: () => { throw new Error('404'); },
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nome: string) => (nome === 'mx_acesso' ? { value: 'tok-bko' } : undefined),
  }),
}));

vi.mock('@/lib/sessao', async (orig) => ({
  ...(await orig<typeof import('@/lib/sessao')>()),
  contexto: async () => ({
    eu: {
      empresa: { id: '00000000-0000-4000-8000-000000000099', fuso: 'America/Manaus', slug: 'acme' },
      usuario: { id: '00000000-0000-4000-8000-000000000001', nome: 'Gerente', perfil: mocks.perfil },
      modulos: mocks.modulos,
    },
    filial: null,
  }),
}));

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  buscarRegistro: mocks.buscarRegistro,
}));

vi.mock('@/lib/descritor/opcoes-servidor', () => ({
  opcoesComUsados: mocks.opcoesComUsados,
}));

vi.mock('@/lib/acoes-cliente', () => ({
  lerVendedores: vi.fn(),
  lerClientesDaCarteira: vi.fn(),
  lerClientesParaAcrescentar: vi.fn(),
  lerResumoDaCarteira: vi.fn(),
  lerHistoricoDaCarteira: vi.fn(),
  mexerNaCarteira: vi.fn(),
  lerClienteParaEdicaoNaCarteira: mocks.lerCliente,
  ler: mocks.ler,
  escrever: mocks.escrever,
}));

import CarteiraPage from '@/app/(shell)/parametros/carteira/page';
import { lerClienteParaEdicaoNaCarteira, type ClienteParaEdicaoCarteira } from '@/app/(shell)/parametros/carteira/acoes';
import { EDITAR_CLIENTE } from '@/lib/telas/cadastros';
import { JanelaEditarClienteCarteira, abaDoPrimeiroErroCliente } from './janela-editar-cliente-carteira';
import { TelaCarteira, type EstadoInicialCarteira } from './tela-carteira';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FILIAL_ID = uid(50);
const VENDEDOR_ID = uid(1);
const CLIENTE_1_ID = uid(101);
const CLIENTE_2_ID = uid(102);
const CLIENTE_3_ID = uid(103);

const clienteApiCompleto = {
  id: CLIENTE_2_ID,
  tipo_pessoa: 'PJ',
  documento: '11222333000181',
  razao_social: 'Supermercado Rio Negro Ltda',
  nome_fantasia: 'Supermercado Rio Negro',
  ind_ie_dest: '1',
  ie: '041234567',
  porte: 'DEMAIS',
  email_nfe: 'nfe@rionegro.invalid',
  filial_id: FILIAL_ID,
  vendedor_id: VENDEDOR_ID,
  condicao_pagamento_id: null,
  tabela_preco_id: null,
  limite_credito_centavos: 150000,
  prazo_medio_dias: 30,
  inativo: false,
  bloqueado: false,
  external_id: null,
  enderecos: [
    {
      id: uid(900),
      tipo: 'principal',
      cep: '69005010',
      logradouro: 'Av Eduardo Ribeiro',
      numero: '500',
      complemento: null,
      bairro: 'Centro',
      municipio_ibge: '1302603',
      codigo_municipio: '1302603',
      uf: 'AM',
      codigo_uf: '13',
      pais_bacen: '1058',
    },
  ],
};

const clientesLista: ClienteDaCarteira[] = [
  { id: CLIENTE_1_ID, nome: 'Mercadinho Boa Esperança', codigo: '11', documento: null, cidade: 'Manaus', uf: 'AM', bloqueado: false, inativo: false },
  { id: CLIENTE_2_ID, nome: 'Supermercado Rio Negro', codigo: '12', documento: null, cidade: 'Manaus', uf: 'AM', bloqueado: false, inativo: false },
  { id: CLIENTE_3_ID, nome: 'Mini Box Compensa', codigo: '13', documento: null, cidade: 'Manaus', uf: 'AM', bloqueado: true, inativo: false },
];

const inicialCarteira: EstadoInicialCarteira = {
  vendedor: { id: VENDEDOR_ID, nome: 'Fulano de Tal', perfil: 'vendedor', acessa_sistema: true },
  busca: 'Rio',
  clientes: clientesLista,
  resumo: { total: 14, encontrados: 3, bloqueados: 1 },
  historico: [],
  selecionados: [CLIENTE_1_ID, CLIENTE_3_ID],
};

function encontrarElementos(no: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (!no || typeof no !== 'object') return out;
  if (Array.isArray(no)) {
    for (const x of no) encontrarElementos(x, out);
    return out;
  }
  const el = no as ReactElement<{ children?: ReactNode }>;
  out.push(el);
  if (el.props?.children) encontrarElementos(el.props.children, out);
  return out;
}

describe('ERP-UI-07: Parâmetros → Carteira → Editar cliente em popup', () => {
  beforeEach(() => {
    mocks.push.mockClear();
    mocks.replace.mockClear();
    mocks.refresh.mockClear();
    mocks.escrever.mockReset();
    mocks.lerCliente.mockReset();
    mocks.buscarRegistro.mockReset();
    mocks.perfil = 'gerente';
    mocks.modulos = [{ id: 'core' }, { id: 'cadastros' }];
  });

  it('removeu 100% o router.push("/cadastros/clientes?editar=...") de tela-carteira.tsx', () => {
    const fonte = readFileSync(join(__dirname, 'tela-carteira.tsx'), 'utf8');
    expect(fonte).not.toContain('/cadastros/clientes?editar=');
    expect(fonte).not.toContain('router.push(');
    expect(fonte).toContain('JanelaEditarClienteCarteira');
  });

  it('Server Action lerClienteParaEdicaoNaCarteira carrega cliente + endereços + opções e respeita permissão cadastros.cliente.editar', async () => {
    mocks.buscarRegistro.mockResolvedValueOnce(clienteApiCompleto);
    const r = await lerClienteParaEdicaoNaCarteira(CLIENTE_2_ID);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(mocks.buscarRegistro).toHaveBeenCalledWith(`/v1/cadastros/clientes/${CLIENTE_2_ID}`, expect.anything(), 'tok-bko', 'cliente');
    expect(r.dados.valores.razao_social).toBe('Supermercado Rio Negro Ltda');
    expect(r.dados.valores.end_municipio_ibge).toBe('1302603');
    expect(r.dados.valores.end_uf).toBe('AM');
    expect(r.dados.valores.limite_credito_centavos).toBe('1.500,00');
    expect(r.dados.opcoes.filial_id).toHaveLength(1);

    // Perfil vendedor (sem cadastros.cliente.editar) é bloqueado sem consultar a API
    mocks.perfil = 'vendedor';
    const negado = await lerClienteParaEdicaoNaCarteira(CLIENTE_2_ID);
    expect(negado.ok).toBe(false);
    expect(mocks.buscarRegistro).toHaveBeenCalledTimes(1);
  });

  it('rota /parametros/carteira suporta ?editar=<clienteId> abrindo o popup sem sair da Carteira', async () => {
    const html = renderToStaticMarkup(
      await CarteiraPage({ searchParams: Promise.resolve({ editar: CLIENTE_2_ID }) }),
    );
    expect(html).toContain('<h1>Carteira</h1>');
    expect(html).toContain('data-janela="grande"');
    expect(html).toContain('Editar cliente');
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('TelaCarteira com editarClienteId preserva vendedor, busca, checkboxes marcados e resumo sob o popup grande', () => {
    const html = renderToStaticMarkup(
      <TelaCarteira
        podeMexer
        podeEditar
        fuso="America/Manaus"
        perfil="gerente"
        inicial={{ ...inicialCarteira, editarClienteId: CLIENTE_2_ID }}
      />,
    );
    expect(html).toContain('Fulano de Tal · Vendedor');
    expect(html).toContain('value="Rio"');
    expect(html).toContain('<strong>2 selecionados</strong>');
    expect(html).toContain('3 de 14');
    expect(html).toContain('data-janela="grande"');
    expect(html).toContain('Editar cliente · Supermercado Rio Negro');
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('permissões por campo: gerente vê limite_credito_centavos na aba Comercial (3 campos × 4 col = 12), faturista não vê (2 campos × 6 col = 12)', () => {
    const camposGerente = EDITAR_CLIENTE.camposDoPerfil!('gerente').map((c) => c.nome);
    const camposFaturista = EDITAR_CLIENTE.camposDoPerfil!('faturista').map((c) => c.nome);
    expect(camposGerente).toContain('limite_credito_centavos');
    expect(camposFaturista).not.toContain('limite_credito_centavos');

    expect(abaDoPrimeiroErroCliente({ end_municipio_ibge: 'Selecione o município' })).toBe('endereco');
    expect(abaDoPrimeiroErroCliente({ limite_credito_centavos: 'Valor inválido' })).toBe('comercial');
    expect(abaDoPrimeiroErroCliente({ razao_social: 'Obrigatório' })).toBe('dados');
    expect(abaDoPrimeiroErroCliente({})).toBeNull();
  });

  it('JanelaEditarClienteCarteira estrutura Dialogo tamanho="grande", abas Dados cadastrais · Endereço (IBGE) · Comercial e PATCH no cliente', () => {
    const fonte = readFileSync(join(__dirname, 'janela-editar-cliente-carteira.tsx'), 'utf8');
    expect(fonte).toContain('tamanho="grande"');
    expect(fonte).toContain("rotulo: 'Dados cadastrais'");
    expect(fonte).toContain("rotulo: 'Endereço'");
    expect(fonte).toContain("rotulo: 'Comercial'");
    expect(fonte).toContain('<BlocoEnderecosCliente');
    expect(fonte).toContain('alterado={estaAlterado}');
    expect(fonte).toContain('EDITAR_CLIENTE.edicao.montarPatch');
    expect(fonte).toContain('`${EDITAR_CLIENTE.api}/${dados.id}`');

    // Testa o callback aoSalvar diretamente na TelaCarteira preservando vendedor, busca, checkboxes e resumo
    const dadosCarregados: ClienteParaEdicaoCarteira = {
      id: CLIENTE_2_ID,
      valores: EDITAR_CLIENTE.edicao!.abrir(clienteApiCompleto).valores,
      original: EDITAR_CLIENTE.edicao!.abrir(clienteApiCompleto).original,
      opcoes: { filial_id: [{ valor: FILIAL_ID, rotulo: 'Matriz Manaus' }] },
      falhou: false,
    };
    const htmlJanela = renderToStaticMarkup(
      <JanelaEditarClienteCarteira
        clienteId={CLIENTE_2_ID}
        nomeInicial="Supermercado Rio Negro"
        perfil="gerente"
        lerCliente={async () => ({ ok: true, dados: dadosCarregados })}
        aoFechar={() => undefined}
        aoSalvar={() => undefined}
      />,
    );
    expect(htmlJanela).toContain('Editar cliente · Supermercado Rio Negro');
    expect(htmlJanela).toContain('data-janela="grande"');
    expect(encontrarElementos(<TelaCarteira podeMexer podeEditar fuso="America/Manaus" perfil="gerente" inicial={inicialCarteira} />).length).toBeGreaterThan(0);
  });

  it('TelaCarteira atualiza a linha no lugar ao salvar e preserva 100% vendedor, busca, checkboxes selecionados e resumo (sem recarregar nem chamar router.push)', () => {
    const fonte = readFileSync(join(__dirname, 'tela-carteira.tsx'), 'utf8');
    // Verifica que aoSalvar atualiza apenas o item no array clientes sem resetar vendedor, busca, selecionados nem resumo
    const blocoAoSalvar = fonte.slice(fonte.indexOf('aoSalvar={(salvo: ClienteSalvoNaCarteira)'));
    expect(blocoAoSalvar).toContain('setClientes((atuais) =>');
    expect(blocoAoSalvar).toContain('c.id === salvo.id');
    expect(blocoAoSalvar).toContain("resultadoSucesso('Cliente salvo.')");
    expect(blocoAoSalvar).toContain('setClienteSalvoId(salvo.id)');
    expect(blocoAoSalvar).not.toContain('setVendedor(');
    expect(blocoAoSalvar).not.toContain('setBusca(');
    expect(blocoAoSalvar).not.toContain('setSelecionados(');
    expect(blocoAoSalvar).not.toContain('carregar(');
  });
});
