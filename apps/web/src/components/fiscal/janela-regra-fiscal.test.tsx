/**
 * ERP-UI-03: Regras fiscais em popup (`Dialogo tamanho="grande"`) sobre a lista filtrada (`/fiscal/regras-fiscais`),
 * 4 abas oficiais (`<Abas>`) cobrindo os 6 grupos de `GRUPOS_REGRA`, foco automático em erro de outra aba,
 * controle `If-Match` no PUT/DELETE e confirmação de descarte (`alterado`).
 */
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CAMPOS_REGRA, GRUPOS_REGRA, valoresDaRegra } from '@macuxierp/fiscal/web';
import { LISTA_REGRAS } from '@/lib/telas/fiscal';
import { ListaGenerica } from '@/components/descritor/lista-generica';
import { JanelaCadastro } from '@/components/descritor/janela-cadastro';
import { JanelaDaRegraFiscal } from '@/app/(shell)/[modulo]/[...pagina]/tela-fiscal';
import {
  ABAS_REGRA_FISCAL,
  FormularioRegra,
  abaDoCampoRegra,
  primeiroCampoComErroDaRegra,
  regraAlterada,
  regraAtendeFiltrosLista,
} from './formulario-regra';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  refresh: vi.fn(),
  escrever: vi.fn(),
  buscarRegistro: vi.fn(),
  buscarPagina: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
    back: mocks.back,
    refresh: mocks.refresh,
  }),
  redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); },
  notFound: () => { throw new Error('404'); },
}));

vi.mock('@/lib/acoes-cliente', () => ({ escrever: mocks.escrever }));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  buscarRegistro: mocks.buscarRegistro,
}));
vi.mock('@/lib/listas', () => ({ buscarPagina: mocks.buscarPagina }));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const REGRA_EXEMPLO = {
  id: ID,
  tributo: 'icms',
  ncm_prefixo: '2202',
  cfop: '5102',
  uf_origem: 'AM',
  uf_destino: 'SP',
  tipo_cliente: 'contribuinte',
  crt: 3,
  codigo: '00',
  mod_bc: 3,
  aliquota_icms: 180000,
  reducao_bc: null,
  p_fcp: null,
  p_cred_sn: null,
  p_dif: null,
  p_icms_efet: null,
  mod_bc_st: null,
  mva_original: null,
  mva_ajustada: null,
  ajustar_mva: null,
  reducao_bc_st: null,
  aliquota_interna_destino: null,
  p_fcp_st: null,
  cst_ipi: null,
  aliquota_ipi: null,
  valor_unidade_ipi: null,
  c_enq: null,
  cst_pis: null,
  aliquota_pis: null,
  cst_cofins: null,
  aliquota_cofins: null,
  cst_ibs_cbs: null,
  c_class_trib: null,
  versao_nt_rtc: null,
  p_ibs_uf: null,
  p_ibs_mun: null,
  p_cbs: null,
  p_red_ibs: null,
  p_red_cbs: null,
  cst_is: null,
  c_class_trib_is: null,
  p_is: null,
  valor_unidade_is: null,
  fonte: { tipo: 'convenio', referencia: 'Convênio ICMS 142/2018' },
  versao: '1',
  vigencia_inicio: '2026-01-01',
  vigencia_fim: null,
  situacao: 'vigente',
  updated_at: '2026-12-01T10:00:00.000Z',
};

beforeEach(() => {
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.back.mockReset();
  mocks.refresh.mockReset();
  mocks.escrever.mockReset();
  mocks.buscarRegistro.mockReset();
  mocks.buscarPagina.mockReset();
});

describe('ERP-UI-03: Regras fiscais em popup sobre lista filtrada', () => {
  it('lista preserva busca (NCM/CFOP) e filtros de tributo, UFs, CRT e situação no + Novo', async () => {
    mocks.buscarPagina.mockResolvedValue({ itens: [REGRA_EXEMPLO], proximo_cursor: null });
    const html = renderToStaticMarkup(
      await ListaGenerica({
        tela: LISTA_REGRAS,
        rota: '/fiscal/regras-fiscais',
        rotaDaPagina: '/fiscal/regras-fiscais',
        busca: new URLSearchParams('busca=2202&tributo=icms&uf_origem=AM&uf_destino=SP&crt=3&situacao=vigente'),
        perfil: 'fiscal',
        acesso: 'tok',
        fuso: 'America/Manaus',
      }),
    );
    expect(html).toContain('>+ Novo</a>');
    expect(html).toContain('busca=2202');
    expect(html).toContain('tributo=icms');
    expect(html).toContain('uf_origem=AM');
    expect(html).toContain('uf_destino=SP');
    expect(html).toContain('crt=3');
    expect(html).toContain('situacao=vigente');
    expect(html).toContain('novo=1');
  });

  it('?novo=1, ?editar=<id> e ?novo=1&de=<id> abrem em Dialogo tamanho="grande" com as 4 abas cobrindo os 6 grupos de GRUPOS_REGRA', async () => {
    // 1. Novo
    const elNovo = await JanelaDaRegraFiscal({
      tela: LISTA_REGRAS,
      rota: '/fiscal/regras-fiscais',
      busca: new URLSearchParams('tributo=icms&novo=1'),
      perfil: 'fiscal',
      acesso: 'tok',
    });
    const htmlNovo = renderToStaticMarkup(elNovo as ReactElement);
    expect(htmlNovo).toContain('data-janela="grande"');
    expect(htmlNovo).toContain('>Nova regra fiscal</h2>');
    expect(htmlNovo).toContain('role="tablist"');
    for (const aba of ABAS_REGRA_FISCAL) {
      expect(htmlNovo, aba.rotulo).toContain(`>${aba.rotulo}</button>`);
    }
    // Todos os 6 grupos e todos os campos estão presentes (nenhum grupo perdido)
    expect(ABAS_REGRA_FISCAL.flatMap((a) => a.grupos).sort()).toEqual(GRUPOS_REGRA.map((g) => g.id).sort());
    for (const c of CAMPOS_REGRA) {
      expect(htmlNovo, c.nome).toContain(`id="campo-${c.nome}"`);
    }

    // 2. Editar
    mocks.buscarRegistro.mockResolvedValueOnce(REGRA_EXEMPLO);
    const elEditar = await JanelaDaRegraFiscal({
      tela: LISTA_REGRAS,
      rota: '/fiscal/regras-fiscais',
      busca: new URLSearchParams(`tributo=icms&editar=${ID}`),
      perfil: 'fiscal',
      acesso: 'tok',
    });
    const htmlEditar = renderToStaticMarkup(elEditar as ReactElement);
    expect(htmlEditar).toContain('data-janela="grande"');
    expect(htmlEditar).toContain('Editar regra fiscal · ICMS 2202');
    expect(htmlEditar).toContain('value="Convênio ICMS 142/2018"');
    expect(htmlEditar).toContain('Salvar alterações');
    expect(htmlEditar).toContain('Excluir regra');
    expect(htmlEditar).toContain('>Cancelar</button>');

    // 3. Duplicar (?novo=1&de=<id>): preserva NCM/CFOP/alíquota e limpa vigência e fonte
    mocks.buscarRegistro.mockResolvedValueOnce(REGRA_EXEMPLO);
    const elDup = await JanelaDaRegraFiscal({
      tela: LISTA_REGRAS,
      rota: '/fiscal/regras-fiscais',
      busca: new URLSearchParams(`tributo=icms&novo=1&de=${ID}`),
      perfil: 'fiscal',
      acesso: 'tok',
    });
    const htmlDup = renderToStaticMarkup(elDup as ReactElement);
    expect(htmlDup).toContain('>Nova regra fiscal</h2>');
    expect(htmlDup).toContain('value="2202"');
    expect(htmlDup).toContain('value="5102"');
    expect(htmlDup).not.toContain('value="Convênio ICMS 142/2018"');
    expect(htmlDup).not.toContain('value="2026-01-01"');
  });

  it('perfil somente leitura (gerente) não abre ?novo=1, mas visualiza ?editar=<id> somente leitura com botão Fechar', async () => {
    const elNovo = await JanelaDaRegraFiscal({
      tela: LISTA_REGRAS,
      rota: '/fiscal/regras-fiscais',
      busca: new URLSearchParams('novo=1'),
      perfil: 'gerente',
      acesso: 'tok',
    });
    expect(elNovo).toBeNull();

    mocks.buscarRegistro.mockResolvedValueOnce(REGRA_EXEMPLO);
    const elVer = await JanelaDaRegraFiscal({
      tela: LISTA_REGRAS,
      rota: '/fiscal/regras-fiscais',
      busca: new URLSearchParams(`editar=${ID}`),
      perfil: 'gerente',
      acesso: 'tok',
    });
    const htmlVer = renderToStaticMarkup(elVer as ReactElement);
    expect(htmlVer).toContain('Regra fiscal · ICMS 2202');
    expect(htmlVer).toContain('>Fechar</button>');
    expect(htmlVer).not.toContain('Salvar alterações');
  });

  it('regra inexistente em ?editar= fecha com RegistroNaoEncontrado sem quebrar a lista', async () => {
    mocks.buscarRegistro.mockResolvedValueOnce(null);
    const el = await JanelaDaRegraFiscal({
      tela: LISTA_REGRAS,
      rota: '/fiscal/regras-fiscais',
      busca: new URLSearchParams(`tributo=icms&editar=${ID}`),
      perfil: 'fiscal',
      acesso: 'tok',
    });
    const html = renderToStaticMarkup(el as ReactElement);
    expect(html).toContain('Registro não encontrado.');
    expect(html).toContain('href="/fiscal/regras-fiscais?tributo=icms"');
  });

  it('foco automático em erro de outra aba: mapeia qualquer campo de qualquer aba e prioriza erro na aba atual ou troca para a aba do erro', () => {
    expect(abaDoCampoRegra('ncm_prefixo')).toBe('dados');
    expect(abaDoCampoRegra('fonte_referencia')).toBe('dados');
    expect(abaDoCampoRegra('aliquota_icms')).toBe('icms-st');
    expect(abaDoCampoRegra('mva_original')).toBe('icms-st');
    expect(abaDoCampoRegra('aliquota_ipi')).toBe('ipi-pis-cofins');
    expect(abaDoCampoRegra('p_ibs_uf')).toBe('reforma');

    // Usuário na aba "reforma", mas erro está em "fonte_referencia" (aba "dados") -> troca para "dados" e foca "fonte_referencia"
    expect(primeiroCampoComErroDaRegra({ fonte_referencia: 'Informe a referência.' }, 'reforma')).toEqual({
      aba: 'dados',
      campo: 'fonte_referencia',
    });

    // Usuário na aba "dados", mas erro está em "mva_original" (aba "icms-st") -> troca para "icms-st" e foca "mva_original"
    expect(primeiroCampoComErroDaRegra({ mva_original: 'MVA inválida.' }, 'dados')).toEqual({
      aba: 'icms-st',
      campo: 'mva_original',
    });

    // Usuário na aba "ipi-pis-cofins" com erro nela e em outra aba -> foca primeiro o erro da aba atual
    expect(
      primeiroCampoComErroDaRegra({ fonte_referencia: 'Obrigatório', aliquota_pis: 'Inválida' }, 'ipi-pis-cofins'),
    ).toEqual({
      aba: 'ipi-pis-cofins',
      campo: 'aliquota_pis',
    });
  });

  it('detecção de alteração (alterado) e verificação de saída dos filtros ativos da lista', () => {
    const base = valoresDaRegra();
    expect(regraAlterada(base, { ...base })).toBe(false);
    expect(regraAlterada(base, { ...base, ncm_prefixo: '22021000' })).toBe(true);

    const v = { ...base, tributo: 'icms', uf_origem: 'AM', uf_destino: 'SP', crt: '3', ncm_prefixo: '2202', cfop: '5102' };
    expect(regraAtendeFiltrosLista(v, { tributo: 'icms', uf_origem: 'AM', uf_destino: 'SP', crt: '3', busca: '2202' })).toBe(true);
    expect(regraAtendeFiltrosLista({ ...v, uf_destino: 'RJ' }, { uf_destino: 'SP' })).toBe(false);
    expect(regraAtendeFiltrosLista({ ...v, ncm_prefixo: '8421', cfop: '6102' }, { busca: '2202' })).toBe(false);
  });

  it('dentro de JanelaCadastro não desenha cartão duplicado (fieldset.cartao-ficha) e preserva todas as abas', () => {
    const html = renderToStaticMarkup(
      <JanelaCadastro titulo="Nova regra fiscal" tamanho="grande" urlDaLista="/fiscal/regras-fiscais" salvo="Regra fiscal salva.">
        <FormularioRegra modo="criar" perfil="fiscal" valores={valoresDaRegra()} />
      </JanelaCadastro>,
    );
    expect(html).toContain('data-janela="grande"');
    expect(html).not.toContain('cartao-ficha');
    expect(html).toContain('janela-titulo-bloco');
  });
});
