import {
  CAMINHOS_PLANOS_PLATAFORMA,
  CriarEmpresaComPlanoEntrada,
  type FichaAssinatura,
  type Plano,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { MANIFESTOS_TESTE } from './manifestos-teste';
import { criarPluginPlataformaCore, type RepositorioPlataforma } from './plataforma';

const TENANT = '00000000-0000-4000-8000-0000000000e9';
const FILIAL = '00000000-0000-4000-8000-0000000000f9';
const ADMIN_ID = '00000000-0000-4000-8000-0000000000a9';
const PLANO_COMBO_ID = '00000000-0000-4000-8000-000000000104';
const ASSINATURA_ID = '00000000-0000-4000-8000-000000000209';
const AGORA = new Date('2026-12-10T17:00:00Z');

const PLANO_COMBO: Plano = {
  id: PLANO_COMBO_ID,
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
  limite_filiais_emissoras: 1,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
  adicionais: [],
  meses_gratis_anual: 2,
  dias_teste: 14,
  cobranca: true,
};

const fichaMock = (vendedoresFdv: number | null = null): FichaAssinatura => ({
  id: ASSINATURA_ID,
  tenant_id: TENANT,
  plano: PLANO_COMBO,
  ciclo: 'anual',
  adicionais: {},
  teste_ate: '2026-12-24',
  teste_vencido: false,
  paga: false,
  vendedores_fdv: vendedoresFdv,
  vendedores_fdv_em: vendedoresFdv !== null ? AGORA.toISOString() : null,
  usuarios: { contratado: 10, em_uso: 1 },
  filiais_emissoras: { contratado: 1, em_uso: 1 },
  modulos_do_plano: PLANO_COMBO.modulos,
  valor_mensal_centavos: Math.max(29000, (vendedoresFdv ?? 0) * 2500),
  valor_anual_centavos: Math.max(29000, (vendedoresFdv ?? 0) * 2500) * 10,
});

const origEnv = process.env.MACUXIERP_PLANOS;
afterEach(() => {
  if (origEnv === undefined) delete process.env.MACUXIERP_PLANOS;
  else process.env.MACUXIERP_PLANOS = origEnv;
});

function montar(op: { adminDuplicado?: boolean } = {}) {
  const chamadas: string[] = [];
  let adminFiliais: readonly string[] = [];
  let adminTrocar: boolean | null = null;
  let emailAtivado: string | null = null;
  let ufRecebida: string | null = null;

  const empresaBase: import('@macuxierp/platform-sdk').EmpresaPlataforma = {
    id: TENANT,
    slug: 'am4201',
    codigo: 'AM4201',
    nome: 'DISTRIBUIDORA NORTE LTDA',
    razao_social: 'DISTRIBUIDORA NORTE LTDA',
    fuso: 'America/Manaus',
    situacao: 'ativo',
    cnpj: '11222333000181',
    cidade: 'Manaus',
    uf: 'AM',
    tem_fdv: false,
    modulos: [],
    primeiro_admin: null,
    created_at: AGORA.toISOString(),
    updated_at: AGORA.toISOString(),
  };

  const repoParcial: Partial<RepositorioPlataforma> = {
    listarEmpresas: async () => [],
    lerEmpresa: async () => empresaBase,
    criarEmpresa: async (_tx, p) => {
      chamadas.push('criarEmpresa');
      ufRecebida = p.uf;
      return empresaBase;
    },
    inicializarCadastro: async () => {
      chamadas.push('inicializarCadastro');
      return { empresa: empresaBase, filial_matriz_id: FILIAL };
    },
    listarPlanos: async () => [PLANO_COMBO],
    gravarAssinatura: async () => {
      chamadas.push('gravarAssinatura');
      return fichaMock(0);
    },
    trocarPlano: async (_tx, p) => {
      chamadas.push(`trocarPlano:${p.vendedoresFdv}`);
      return fichaMock(p.vendedoresFdv);
    },
    criarPrimeiroAdmin: async () => ({ usuario_id: ADMIN_ID }),
    criarPrimeiroAdminCompleto: async (_tx, p) => {
      chamadas.push('criarPrimeiroAdminCompleto');
      adminFiliais = p.filial_ids;
      adminTrocar = p.deve_trocar_senha;
      return op.adminDuplicado ? null : { usuario_id: ADMIN_ID };
    },
    ativarEmailCorporativo: async (_tx, p) => {
      chamadas.push('ativarEmailCorporativo');
      emailAtivado = p.email;
      return true;
    },
  };
  const repo = repoParcial as RepositorioPlataforma;

  const plugin = criarPluginPlataformaCore({
    repo,
    manifestos: MANIFESTOS_TESTE,
    hashSenha: async (s) => `hash:${s}`,
  });

  const rota = plugin.rotas.find(
    (r) => r.metodo === 'POST' && r.caminho === CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano,
  )!;

  return {
    rota,
    chamadas,
    estado: () => ({ adminFiliais, adminTrocar, emailAtivado, ufRecebida }),
  };
}

describe('T-0240: POST /v1/plataforma/empresas-com-plano completo', () => {
  it('cria empresa, cadastro+filial matriz, assinatura com vendedores_fdv, 1º admin e ativa e-mail corporativo', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const { rota, chamadas, estado } = montar();
    const corpo = CriarEmpresaComPlanoEntrada.parse({
      empresa: { nome: 'DISTRIBUIDORA NORTE LTDA', uf: 'AM', fuso: 'America/Manaus' },
      cadastro: {
        cnpj: '11.222.333/0001-81',
        razao_social: 'DISTRIBUIDORA NORTE LTDA',
        nome_fantasia: 'Distribuidora Norte',
        ie: 'ISENTO',
        inscricao_municipal: '123456',
        logradouro: 'AV CONSTANTINO NERY',
        numero: '1500',
        bairro: 'CHAPADA',
        cep: '69050001',
        municipio_ibge: '1302603',
        uf: 'AM',
        slug_subdominio: 'norte-pecas',
        fonte: 'brasilapi',
      },
      assinatura: {
        plano_id: PLANO_COMBO_ID,
        ciclo: 'anual',
        adicionais: {},
        modo_inicio: 'teste_14_dias',
        vendedores_fdv: 20,
      },
      admin: {
        nome: 'Gestor Norte',
        email: 'gestor@norte-pecas.macuxifdv.com.br',
        senha: 'Senha#2026',
        deve_trocar_senha: false,
        ativar_email_corporativo: true,
      },
    });

    const res = await (rota as { executar: (c: unknown, e: unknown) => Promise<{ status: number; corpo: Record<string, unknown> }> }).executar(
      { tx: {} as Transacao, request_id: 'req-t0240-1', agora: AGORA },
      { corpo, params: {}, query: {} },
    );

    expect(res.status).toBe(201);
    expect(chamadas).toEqual([
      'criarEmpresa',
      'inicializarCadastro',
      'gravarAssinatura',
      'trocarPlano:20',
      'criarPrimeiroAdminCompleto',
      'ativarEmailCorporativo',
    ]);
    expect(estado().ufRecebida).toBe('AM');
    expect(estado().adminFiliais).toEqual([FILIAL]);
    expect(estado().adminTrocar).toBe(false);
    expect(estado().emailAtivado).toBe('gestor@norte-pecas.macuxifdv.com.br');
    expect(res.corpo.filial_matriz_id).toBe(FILIAL);
    expect(res.corpo.admin_id).toBe(ADMIN_ID);
    expect(res.corpo.email_corporativo_ativado).toBe(true);
  });

  it('simula Combo FDV aplicando vendedores_fdv e mínimo mensal', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const { rota, chamadas } = montar();
    const corpo = CriarEmpresaComPlanoEntrada.parse({
      empresa: { nome: 'DISTRIBUIDORA NORTE LTDA', uf: 'AM', fuso: 'America/Manaus' },
      assinatura: {
        plano_id: PLANO_COMBO_ID,
        ciclo: 'anual',
        adicionais: {},
        modo_inicio: 'ativa',
        vendedores_fdv: 20,
      },
      simular: true,
    });

    const res = await (rota as { executar: (c: unknown, e: unknown) => Promise<{ status: number; corpo: Record<string, unknown> }> }).executar(
      { tx: {} as Transacao, request_id: 'req-t0240-sim', agora: AGORA },
      { corpo, params: {}, query: {} },
    );

    expect(res.status).toBe(200);
    expect(chamadas).toEqual([]);
    expect(res.corpo.valor_mensal_centavos).toBe(50000);
    expect(res.corpo.valor_anual_centavos).toBe(500000);
  });

  it('rejeita com 409 quando o e-mail do 1º admin já existe em outro tenant', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const { rota } = montar({ adminDuplicado: true });
    const corpo = CriarEmpresaComPlanoEntrada.parse({
      empresa: { nome: 'DISTRIBUIDORA NORTE LTDA', fuso: 'America/Manaus', uf: 'AM' },
      assinatura: { plano_id: PLANO_COMBO_ID, ciclo: 'mensal', adicionais: {} },
      admin: {
        nome: 'Gestor Norte',
        email: 'duplicado@norte-pecas.macuxifdv.com.br',
        senha: 'Senha#2026',
      },
    });

    await expect(
      (rota as { executar: (c: unknown, e: unknown) => Promise<unknown> }).executar(
        { tx: {} as Transacao, request_id: 'req-t0240-dup', agora: AGORA },
        { corpo, params: {}, query: {} },
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
});
