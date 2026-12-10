/**
 * T-0240 (Lote 5 · Testes de integração no PostgreSQL 16 real, sem Docker):
 * - POST /v1/plataforma/receita/consultar-cnpj (Receita mockada, 200 / 400 / 404);
 * - POST /v1/plataforma/empresas-com-plano atômico sem código manual (geração pela UF):
 *   tenant + cadastro fiscal + filial matriz emissora + subdomínio + plano/licenças + 1º admin;
 * - Cobertura dos 4 planos (Essencial, Profissional, Empresarial, Combo FDV) + piloto + teste 14 dias + admin opcional;
 * - Unicidade de CNPJ e de subdomínio (409 com rollback atômico sem tenant órfão);
 * - Proteção contra duplo envio (Idempotency-Key);
 * - Preservação da empresa ativa e isolamento RLS do operador.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CAMINHO_CONSULTAR_CNPJ_PLATAFORMA,
  CAMINHOS_PLANOS_PLATAFORMA,
  type EmpresaPlataforma,
  type FichaAssinatura,
  type Plano,
} from '../../../packages/platform-sdk/src/index';
import { PG_DISPONIVEL } from '../../../packages/platform-sdk/src/pg-testes';
import { montarApiPg } from '../../apoio/api-pg';
import { atalhosPortal, inserirSuperadmin } from '../../apoio/portal-pg';

const origPlanos = process.env.MACUXIERP_PLANOS;

function cnpjSintetico(base12: string): string {
  const dig = (nums: number[], pesos: number[]) => {
    const r = nums.reduce((s, n, i) => s + n * pesos[i]!, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d = base12.split('').map(Number);
  const d1 = dig(d, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = dig([...d, d1], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base12}${d1}${d2}`;
}

// CNPJs sintéticos matematicamente válidos e exclusivos desta suíte (nunca PII real)
const CNPJ_1 = cnpjSintetico('710240010001');
const CNPJ_2 = cnpjSintetico('710240020001');
const CNPJ_3 = cnpjSintetico('710240030001');
const CNPJ_4 = cnpjSintetico('710240040001');
const CNPJ_5 = cnpjSintetico('710240050001');

interface RespostaEmpresaComPlano {
  empresa: EmpresaPlataforma;
  assinatura: FichaAssinatura;
  filial_matriz_id?: string | null;
  admin_id?: string | null;
  email_corporativo_ativado?: boolean;
}

describe.skipIf(!PG_DISPONIVEL)('T-0240: integração Nova empresa completa no PostgreSQL 16 real', () => {
  let api: Awaited<ReturnType<typeof montarApiPg<'a'>>>;
  let portal: ReturnType<typeof atalhosPortal>;
  let saToken = '';
  let planos: Plano[] = [];

  const rota = (p: string) => `/v1/plataforma${p}`;

  beforeAll(async () => {
    process.env.MACUXIERP_PLANOS = '1';
    vi.stubGlobal('fetch', async (url: string) => {
      const s = String(url);
      if (s.includes(CNPJ_1)) {
        return new Response(
          JSON.stringify({
            cnpj: CNPJ_1,
            razao_social: 'AUTOPECAS AMAZONIA TESTE LTDA',
            nome_fantasia: 'AMAZONIA PECAS',
            descricao_situacao_cadastral: 'ATIVA',
            data_situacao_cadastral: '2020-01-15',
            data_inicio_atividade: '2020-01-15',
            porte: 'EMPRESA DE PEQUENO PORTE',
            natureza_juridica: 'Sociedade Empresária Limitada',
            cnae_fiscal: 4530701,
            cnaes_secundarios: [],
            opcao_pelo_simples: true,
            opcao_pelo_mei: false,
            email: 'fiscal@amazonia-teste.invalid',
            ddd_telefone_1: '9232345678',
            logradouro: 'AV CONSTANTINO NERY',
            numero: '1500',
            complemento: 'GALPAO 1',
            bairro: 'CHAPADA',
            municipio: 'MANAUS',
            codigo_municipio_ibge: 1302603,
            uf: 'AM',
            cep: '69050001',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    });

    api = await montarApiPg({ a: ['cadastros', 'pedido', 'faturamento', 'fiscal'] });
    portal = atalhosPortal(api.app);
    await inserirSuperadmin(api.b, 'sa-t0240@exemplo.invalid');
    saToken = await portal.sessao('sa-t0240@exemplo.invalid');

    const rPlanos = await portal.pedir('GET', rota(CAMINHOS_PLANOS_PLATAFORMA.planos), { token: saToken });
    expect(rPlanos.statusCode).toBe(200);
    planos = rPlanos.json<{ planos: Plano[] }>().planos;
  }, 180_000);

  afterEach(() => {
    if (origPlanos === undefined) delete process.env.MACUXIERP_PLANOS;
    else process.env.MACUXIERP_PLANOS = origPlanos;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await api?.fechar();
  });

  const planoPorCodigo = (codigo: string): Plano => {
    const p = planos.find((x) => x.codigo === codigo);
    if (!p) throw new Error(`Plano ausente no seed: ${codigo}`);
    return p;
  };

  it('consulta CNPJ avulso na Receita mockada (200), rejeita CNPJ inválido (400) e mapeia 404 sem alterar empresa ativa', async () => {
    process.env.MACUXIERP_PLANOS = '1';

    const ok = await portal.pedir('POST', rota(CAMINHO_CONSULTAR_CNPJ_PLATAFORMA), {
      token: saToken,
      corpo: { cnpj: CNPJ_1 },
    });
    expect(ok.statusCode).toBe(200);
    const dados = ok.json<Record<string, unknown>>();
    expect(dados.cnpj).toBe(CNPJ_1);
    expect(dados.razao_social).toBe('AUTOPECAS AMAZONIA TESTE LTDA');
    expect(dados.uf).toBe('AM');
    expect(dados.fuso_sugerido).toBe('America/Manaus');

    const invalido = await portal.pedir('POST', rota(CAMINHO_CONSULTAR_CNPJ_PLATAFORMA), {
      token: saToken,
      corpo: { cnpj: '11.222.333/0001-99' },
    });
    expect(invalido.statusCode).toBe(400);

    const naoAchou = await portal.pedir('POST', rota(CAMINHO_CONSULTAR_CNPJ_PLATAFORMA), {
      token: saToken,
      corpo: { cnpj: CNPJ_5 },
    });
    expect(naoAchou.statusCode).toBe(404);
  });

  it('cria empresa completa atomicamente sem código manual nos 4 planos (Essencial, Profissional, Empresarial piloto e Combo FDV) preservando empresa ativa', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const essencial = planoPorCodigo('essencial');
    const profissional = planoPorCodigo('profissional');
    const empresarial = planoPorCodigo('empresarial');
    const comboFdv = planoPorCodigo('combo_fdv');

    // 1. Essencial completo: cadastro + filial matriz + subdomínio + adicionais + 1º admin
    const chaveEssencial = randomUUID();
    const corpoEssencial = {
      empresa: { nome: 'DISTRIBUIDORA NORTE T0240 LTDA', uf: 'AM', fuso: 'America/Manaus', slug: null },
      cadastro: {
        cnpj: CNPJ_1,
        razao_social: 'DISTRIBUIDORA NORTE T0240 LTDA',
        nome_fantasia: 'Norte Pecas',
        ie: 'ISENTO',
        inscricao_municipal: '123456',
        logradouro: 'AV CONSTANTINO NERY',
        numero: '1500',
        complemento: 'GALPAO 2',
        bairro: 'CHAPADA',
        cep: '69050001',
        municipio_ibge: '1302603',
        uf: 'AM',
        email: 'fiscal@norte-t0240.invalid',
        telefone: '9232345678',
        cnae_principal: '4530701',
        regime_receita: 'simples',
        crt: '1',
        porte: 'EPP',
        slug_subdominio: 'norte-t0240',
        fonte: 'brasilapi',
        criar_filial_matriz: true,
      },
      assinatura: {
        plano_id: essencial.id,
        ciclo: 'mensal',
        modo_inicio: 'ativa',
        adicionais: { usuario_extra: 1, integracao_fdv: 1 },
        vendedores_fdv: 0,
      },
      admin: {
        nome: 'Gestor Norte',
        email: 'gestor@norte-t0240.macuxifdv.com.br',
        senha: 'Senha#2026',
        deve_trocar_senha: true,
        ativar_email_corporativo: true,
      },
    };
    const rEss = await portal.pedir('POST', rota(CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano), {
      token: saToken,
      chave: chaveEssencial,
      corpo: corpoEssencial,
    });
    expect(rEss.statusCode).toBe(201);
    const ess = rEss.json<RespostaEmpresaComPlano>();
    expect(ess.empresa.codigo).toMatch(/^AM[0-9]{4}$/);
    expect(ess.filial_matriz_id).toBeTruthy();
    expect(ess.admin_id).toBeTruthy();
    expect(ess.assinatura.plano.codigo).toBe('essencial');

    // Confirma persistência real no PG 16 (plataforma.tenant + core.empresa + cadastros.filial + plataforma.usuario)
    const { rows: tRows } = await api.b.admin.query(
      `SELECT slug_subdominio FROM plataforma.tenant WHERE id = $1`,
      [ess.empresa.id],
    );
    expect(tRows[0]).toMatchObject({ slug_subdominio: 'norte-t0240' });

    const { rows: eRows } = await api.b.admin.query(
      `SELECT cnpj, razao_social, nome_fantasia, ie, inscricao_municipal, uf
       FROM core.empresa WHERE tenant_id = $1`,
      [ess.empresa.id],
    );
    expect(eRows[0]).toMatchObject({
      cnpj: CNPJ_1,
      razao_social: 'DISTRIBUIDORA NORTE T0240 LTDA',
      nome_fantasia: 'Norte Pecas',
      ie: 'ISENTO',
      inscricao_municipal: '123456',
      uf: 'AM',
    });

    const { rows: fRows } = await api.b.admin.query(
      `SELECT id, cnpj, municipio_ibge, uf, padrao, emissora FROM cadastros.filial WHERE tenant_id = $1`,
      [ess.empresa.id],
    );
    expect(fRows).toHaveLength(1);
    expect(fRows[0]).toMatchObject({
      id: ess.filial_matriz_id,
      cnpj: CNPJ_1,
      municipio_ibge: '1302603',
      uf: 'AM',
      padrao: true,
      emissora: true,
    });

    const { rows: uRows } = await api.b.admin.query(
      `SELECT id, email, deve_trocar_senha FROM plataforma.usuario WHERE tenant_id = $1 AND id = $2`,
      [ess.empresa.id, ess.admin_id],
    );
    expect(uRows[0]).toMatchObject({
      email: 'gestor@norte-t0240.macuxifdv.com.br',
      deve_trocar_senha: true,
    });

    // 2. Proteção contra duplo envio (Idempotency-Key): devolve exatamente o mesmo tenant sem duplicar
    const rDuplo = await portal.pedir('POST', rota(CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano), {
      token: saToken,
      chave: chaveEssencial,
      corpo: corpoEssencial,
    });
    expect([200, 201]).toContain(rDuplo.statusCode);
    expect(rDuplo.json<RespostaEmpresaComPlano>().empresa.id).toBe(ess.empresa.id);

    // 3. Profissional (anual, teste 14 dias, admin opcional omitido)
    const rProf = await portal.pedir('POST', rota(CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano), {
      token: saToken,
      chave: randomUUID(),
      corpo: {
        empresa: { nome: 'ATACADO SUL T0240 LTDA', uf: 'SP', fuso: 'America/Sao_Paulo', slug: null },
        cadastro: {
          cnpj: CNPJ_2,
          razao_social: 'ATACADO SUL T0240 LTDA',
          uf: 'SP',
          slug_subdominio: 'sul-t0240',
          criar_filial_matriz: true,
        },
        assinatura: {
          plano_id: profissional.id,
          ciclo: 'anual',
          modo_inicio: 'teste_14_dias',
          adicionais: {},
        },
      },
    });
    expect(rProf.statusCode).toBe(201);
    const prof = rProf.json<RespostaEmpresaComPlano>();
    expect(prof.empresa.codigo).toMatch(/^SP[0-9]{4}$/);
    expect(prof.assinatura.plano.codigo).toBe('profissional');
    expect(prof.assinatura.teste_ate).toBeTruthy();
    expect(prof.admin_id ?? null).toBeNull();

    // 4. Empresarial em modo piloto interno (Superadmin)
    const rEmp = await portal.pedir('POST', rota(CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano), {
      token: saToken,
      chave: randomUUID(),
      corpo: {
        empresa: { nome: 'PILOTO INTERNO T0240 LTDA', uf: 'RR', fuso: 'America/Boa_Vista', slug: null },
        cadastro: {
          cnpj: CNPJ_3,
          razao_social: 'PILOTO INTERNO T0240 LTDA',
          uf: 'RR',
          slug_subdominio: 'piloto-t0240',
          criar_filial_matriz: true,
        },
        assinatura: {
          plano_id: empresarial.id,
          ciclo: 'mensal',
          modo_inicio: 'piloto',
          adicionais: {},
        },
      },
    });
    expect(rEmp.statusCode).toBe(201);
    expect(rEmp.json<RespostaEmpresaComPlano>().empresa.codigo).toMatch(/^RR[0-9]{4}$/);

    // 5. Combo FDV com 20 vendedores móveis
    const rCombo = await portal.pedir('POST', rota(CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano), {
      token: saToken,
      chave: randomUUID(),
      corpo: {
        empresa: { nome: 'COMBO FDV T0240 LTDA', uf: 'PA', fuso: 'America/Belem', slug: null },
        cadastro: {
          cnpj: CNPJ_4,
          razao_social: 'COMBO FDV T0240 LTDA',
          uf: 'PA',
          slug_subdominio: 'combo-t0240',
          criar_filial_matriz: true,
        },
        assinatura: {
          plano_id: comboFdv.id,
          ciclo: 'anual',
          modo_inicio: 'ativa',
          adicionais: {},
          vendedores_fdv: 20,
        },
      },
    });
    expect(rCombo.statusCode).toBe(201);
    const combo = rCombo.json<RespostaEmpresaComPlano>();
    expect(combo.assinatura.plano.codigo).toBe('combo_fdv');
    expect(combo.assinatura.vendedores_fdv).toBe(20);
    expect(combo.assinatura.valor_mensal_centavos).toBe(50000);

    // 6. Preservação da empresa ativa e isolamento RLS: sessão da empresa `a` segue intacta e isolada
    const rFiliaisA = await api.chamar('a', 'GET', '/v1/cadastros/filiais');
    expect(rFiliaisA.statusCode).toBe(200);
    const idsFiliaisA = (rFiliaisA.json<{ itens?: { id: string }[] }>().itens ?? []).map((x) => x.id);
    expect(idsFiliaisA).not.toContain(ess.filial_matriz_id);
  });

  it('rejeita CNPJ duplicado e subdomínio duplicado com 409 sem deixar tenant órfão (rollback atômico)', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const essencial = planoPorCodigo('essencial');
    const { rows: antesRows } = await api.b.admin.query<{ n: string }>('SELECT count(*)::text AS n FROM plataforma.tenant');
    const totalAntes = Number(antesRows[0]!.n);

    // CNPJ já cadastrado (CNPJ_1) com subdomínio novo -> 409
    const rDupCnpj = await portal.pedir('POST', rota(CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano), {
      token: saToken,
      chave: randomUUID(),
      corpo: {
        empresa: { nome: 'EMPRESA CNPJ DUPLICADO LTDA', uf: 'AM', fuso: 'America/Manaus', slug: null },
        cadastro: {
          cnpj: CNPJ_1,
          razao_social: 'EMPRESA CNPJ DUPLICADO LTDA',
          uf: 'AM',
          slug_subdominio: 'novo-sub-unico-t0240',
        },
        assinatura: { plano_id: essencial.id, ciclo: 'mensal', modo_inicio: 'ativa', adicionais: {} },
      },
    });
    expect(rDupCnpj.statusCode).toBe(409);

    // Subdomínio já cadastrado ('norte-t0240') com CNPJ novo -> 409
    const rDupSub = await portal.pedir('POST', rota(CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano), {
      token: saToken,
      chave: randomUUID(),
      corpo: {
        empresa: { nome: 'EMPRESA SUBDUPLICADO LTDA', uf: 'AM', fuso: 'America/Manaus', slug: null },
        cadastro: {
          cnpj: CNPJ_5,
          razao_social: 'EMPRESA SUBDUPLICADO LTDA',
          uf: 'AM',
          slug_subdominio: 'norte-t0240',
        },
        assinatura: { plano_id: essencial.id, ciclo: 'mensal', modo_inicio: 'ativa', adicionais: {} },
      },
    });
    expect(rDupSub.statusCode).toBe(409);

    // Zero tenant órfão gravado
    const { rows: depoisRows } = await api.b.admin.query<{ n: string }>('SELECT count(*)::text AS n FROM plataforma.tenant');
    expect(Number(depoisRows[0]!.n)).toBe(totalAntes);
  });
});
