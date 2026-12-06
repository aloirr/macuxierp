import { randomBytes } from 'node:crypto';
import {
  ArmazenamentoMemoria,
  CAMINHO_CORE_ASSINATURA,
  CAMINHO_CORE_PLANOS,
  CAMINHOS_PLANOS_PLATAFORMA,
  CODIGOS_ERRO_PLANOS,
  ErroApi,
  pode,
  type ContextoRota,
  type FichaAssinatura,
  type Plano,
  type RotaPlataforma,
  type SituacaoLicencasTenant,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { lerChaveA1 } from './index';
import { MANIFESTOS_TESTE } from './manifestos-teste';
import { criarPluginPlataformaCore, type ItemUsuarioBanco, type RepositorioPlataforma } from './plataforma';
import { PfxInvalido, type LeitorPfx } from './portas';
import { RepositorioCoreMemoria } from './repositorio-memoria';
import { criarPluginCore } from './rotas';

const TENANT = '00000000-0000-4000-8000-0000000000e1';
const FILIAL = '00000000-0000-4000-8000-0000000000f1';
const ADMIN_ID = '00000000-0000-4000-8000-0000000000a1';
const USER_INATIVO = '00000000-0000-4000-8000-0000000000b1';
const PLANO_ESSENCIAL_ID = '00000000-0000-4000-8000-000000000101';
const PLANO_EMPRESARIAL_ID = '00000000-0000-4000-8000-000000000102';
const ASSINATURA_ID = '00000000-0000-4000-8000-000000000201';
const AGORA = new Date('2026-12-04T18:00:00Z');

const PLANO_ESSENCIAL: Plano = {
  id: PLANO_ESSENCIAL_ID,
  codigo: 'essencial',
  versao: 1,
  nome: 'Essencial',
  ordem: 1,
  ativo: true,
  modalidade: 'por_usuario',
  preco_mensal_centavos: 19900,
  preco_por_vendedor_centavos: 0,
  minimo_mensal_centavos: 0,
  limite_usuarios: 2,
  limite_filiais_emissoras: 1,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal'],
  adicionais: [{ codigo: 'usuario_extra', preco_unitario_centavos: 4900, incluidos: 0 }],
  meses_gratis_anual: 2,
  dias_teste: 14,
  cobranca: true,
};

const PLANO_EMPRESARIAL: Plano = {
  ...PLANO_ESSENCIAL,
  id: PLANO_EMPRESARIAL_ID,
  codigo: 'empresarial',
  nome: 'Empresarial',
  ordem: 2,
  preco_mensal_centavos: 59900,
  limite_usuarios: 15,
  limite_filiais_emissoras: 3,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
};

function fichaMock(overrides: Partial<FichaAssinatura> = {}): FichaAssinatura {
  return {
    id: ASSINATURA_ID,
    tenant_id: TENANT,
    plano: PLANO_ESSENCIAL,
    ciclo: 'mensal',
    adicionais: {},
    teste_ate: null,
    teste_vencido: false,
    paga: true,
    vendedores_fdv: null,
    vendedores_fdv_em: null,
    usuarios: { contratado: 2, em_uso: 2 },
    filiais_emissoras: { contratado: 1, em_uso: 1 },
    modulos_do_plano: PLANO_ESSENCIAL.modulos,
    valor_mensal_centavos: 19900,
    valor_anual_centavos: 199000,
    ...overrides,
  };
}

const origEnv = process.env.MACUXIERP_PLANOS;
afterEach(() => {
  if (origEnv === undefined) delete process.env.MACUXIERP_PLANOS;
  else process.env.MACUXIERP_PLANOS = origEnv;
});

function montarPlataforma(assAtual: FichaAssinatura | null = fichaMock()) {
  let assinatura = assAtual;
  const empresa = {
    id: TENANT,
    slug: 'am0001',
    codigo: 'AM0001',
    nome: 'Empresa Teste',
    fuso: 'America/Manaus',
    situacao: 'ativa' as const,
    cnpj: null,
    modulos: [
      { modulo: 'core' as const, ativo: true, valido_ate: null },
      { modulo: 'cadastros' as const, ativo: true, valido_ate: null },
      { modulo: 'pedido' as const, ativo: true, valido_ate: null },
      { modulo: 'faturamento' as const, ativo: true, valido_ate: null },
      { modulo: 'fiscal' as const, ativo: true, valido_ate: null },
    ],
    primeiro_admin: null,
    criado_em: AGORA.toISOString(),
  };
  const usuarioBanco: ItemUsuarioBanco = {
    id: ADMIN_ID,
    nome: 'Admin',
    email_mascarado: 'a***@t.com',
    perfil: 'administrador',
    situacao: 'ativo',
    ultimo_admin_ativo: true,
    ultimo_acesso_em: null,
    deve_trocar_senha: false,
    filial_ids: [FILIAL],
    isencao_licenca: null,
  };
  const repo = {
    lerEmpresa: async () => empresa,
    criarEmpresa: async () => empresa,
    alterarModulos: async () => empresa,
    listarPlanos: async () => [PLANO_ESSENCIAL, PLANO_EMPRESARIAL],
    lerAssinatura: async () => assinatura,
    gravarAssinatura: async (_tx: Transacao, p: { planoId: string; ciclo: 'mensal' | 'anual' }) => {
      const plano = p.planoId === PLANO_EMPRESARIAL_ID ? PLANO_EMPRESARIAL : PLANO_ESSENCIAL;
      assinatura = fichaMock({ plano, ciclo: p.ciclo });
      return assinatura;
    },
    trocarPlano: async (_tx: Transacao, p: { planoId: string; ciclo: 'mensal' | 'anual' }) => {
      const plano = p.planoId === PLANO_EMPRESARIAL_ID ? PLANO_EMPRESARIAL : PLANO_ESSENCIAL;
      assinatura = fichaMock({ plano, ciclo: p.ciclo });
      return assinatura;
    },
    marcarIsencaoLicenca: async (_tx: Transacao, p: { isencao: ItemUsuarioBanco['isencao_licenca'] }) => ({
      ...usuarioBanco,
      isencao_licenca: p.isencao ?? null,
    }),
  } as unknown as RepositorioPlataforma;
  const plugin = criarPluginPlataformaCore({ repo, manifestos: MANIFESTOS_TESTE, hashSenha: async (s) => s });
  const tx = {} as Transacao;
  const ctx = { sessao: { superadmin_id: 'sa-1' }, tx, request_id: 'req-1', agora: AGORA };
  const chamar = async (metodo: string, caminho: string, e: { corpo?: unknown; params?: Record<string, string> } = {}) => {
    const r = plugin.rotas.find((x) => x.metodo === metodo && x.caminho === caminho) as RotaPlataforma | undefined;
    if (!r) throw new Error(`Rota ${metodo} ${caminho} não existe`);
    const corpo = r.corpo ? r.corpo.parse(e.corpo) : undefined;
    return r.executar(ctx as never, { corpo, consulta: undefined, params: e.params ?? {} } as never);
  };
  return { chamar };
}

function montarBko(situacao: SituacaoLicencasTenant | null, ficha: FichaAssinatura | null = fichaMock()) {
  let fichaAtual = ficha;
  const repo = Object.assign(new RepositorioCoreMemoria(), {
    situacaoLicencas: async () => situacao,
    fichaAssinatura: async () => fichaAtual,
    listarPlanos: async () => [PLANO_ESSENCIAL, PLANO_EMPRESARIAL],
    alterarAssinatura: async (
      _tx: Transacao,
      p: { planoId: string; ciclo: 'mensal' | 'anual'; adicionais: Record<string, number> },
    ) => {
      const plano = p.planoId === PLANO_EMPRESARIAL_ID ? PLANO_EMPRESARIAL : PLANO_ESSENCIAL;
      fichaAtual = fichaMock({
        ...(fichaAtual ?? {}),
        plano,
        ciclo: p.ciclo,
        adicionais: p.adicionais,
        usuarios: {
          contratado: (plano.limite_usuarios ?? 0) + (p.adicionais.usuario_extra ?? 0),
          em_uso: fichaAtual?.usuarios.em_uso ?? 2,
        },
      });
      return fichaAtual;
    },
  });
  repo.filiaisVivas = new Set([FILIAL]);
  repo.usuarios.push({
    id: USER_INATIVO,
    nome: 'Inativo',
    email: 'inativo@teste.com',
    perfil: 'vendedor',
    filial_ids: [FILIAL],
    ativo: false,
    external_id: null,
    ultimo_acesso_em: null,
    updated_at: AGORA,
    acessa_sistema: true,
    senha_hash: 'hash-inicial',
  });

  const leitor: LeitorPfx = {
    abrir: async () => {
      throw new PfxInvalido('x');
    },
  };
  const plugin = criarPluginCore({
    repo,
    hashSenha: async (s) => s,
    leitorPfx: leitor,
    chaveA1: lerChaveA1(randomBytes(32).toString('hex')),
    armazenamento: new ArmazenamentoMemoria(),
    contas: () => ({
      hashDescartado: async () => 'hash-descartado',
      senhaTemporaria: async () => ({ hash: 'hash-temp' }),
      hmacEmail: () => 'hmac',
      avisarEmailAlterado: () => undefined,
    }),
  });
  const chamar = async (
    metodo: string,
    caminho: string,
    o: { perfil?: 'administrador' | 'vendedor'; corpo?: unknown; params?: Record<string, string> } = {},
  ) => {
    const rota = plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (!rota) throw new Error(`Rota ${metodo} ${caminho} não existe`);
    const perfil = o.perfil ?? 'administrador';
    if (!pode(perfil, rota.acao)) throw new ErroApi(403, 'SEM_PERMISSAO', 'Sem permissão');
    const c = {
      sessao: { usuario_id: ADMIN_ID, tenant_id: TENANT, perfil, filial_ids: [FILIAL] },
      tx: { consultar: async () => [] } as unknown as Transacao,
      request_id: 'req-1',
      agora: AGORA,
      auditar: async () => undefined,
      publicar: async () => undefined,
    } as unknown as ContextoRota;
    const corpo = rota.corpo ? rota.corpo.parse(o.corpo) : undefined;
    return rota.executar(c, { corpo, consulta: undefined, params: o.params ?? {}, cabecalhos: {}, arquivos: {} });
  };
  return { chamar };
}

describe('T-0054: rotas de planos e travas de licença no core (RN-PLA-02, 04, 05)', () => {
  it('RN-PLA-02: com MACUXIERP_PLANOS desligada, rotas de planos respondem 404 e criação de usuário não trava', async () => {
    delete process.env.MACUXIERP_PLANOS;
    const plat = montarPlataforma();
    await expect(plat.chamar('GET', CAMINHOS_PLANOS_PLATAFORMA.planos)).rejects.toMatchObject({ status: 404 });
    await expect(
      plat.chamar('GET', CAMINHOS_PLANOS_PLATAFORMA.assinatura, { params: { id: TENANT } }),
    ).rejects.toMatchObject({ status: 404 });

    const bko = montarBko({
      teste_vencido: true,
      usuarios_contratados: 1,
      usuarios_em_uso: 1,
      filiais_emissoras_contratadas: 1,
      filiais_emissoras_em_uso: 1,
    });
    await expect(bko.chamar('GET', CAMINHO_CORE_ASSINATURA)).rejects.toMatchObject({ status: 404 });
    const criado = await bko.chamar('POST', '/usuarios', {
      corpo: { nome: 'Novo', email: 'novo@teste.com', perfil: 'vendedor', filial_ids: [FILIAL] },
    });
    expect(criado.status).toBe(201);
  });

  it('RN-PLA-04: com MACUXIERP_PLANOS=1, bloqueia POST /usuarios e reativação com 422 LICENCAS_ESGOTADAS ou TESTE_VENCIDO', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const bkoEsgotado = montarBko({
      teste_vencido: false,
      usuarios_contratados: 2,
      usuarios_em_uso: 2,
      filiais_emissoras_contratadas: 1,
      filiais_emissoras_em_uso: 1,
    });
    await expect(
      bkoEsgotado.chamar('POST', '/usuarios', {
        corpo: { nome: 'Terceiro', email: 'terceiro@teste.com', perfil: 'vendedor', filial_ids: [FILIAL] },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: CODIGOS_ERRO_PLANOS.licencasEsgotadas });

    await expect(
      bkoEsgotado.chamar('POST', '/usuarios/:id/reativar', { params: { id: USER_INATIVO } }),
    ).rejects.toMatchObject({ status: 422, codigo: CODIGOS_ERRO_PLANOS.licencasEsgotadas });

    const bkoTesteVencido = montarBko({
      teste_vencido: true,
      usuarios_contratados: 10,
      usuarios_em_uso: 1,
      filiais_emissoras_contratadas: 3,
      filiais_emissoras_em_uso: 1,
    });
    await expect(
      bkoTesteVencido.chamar('POST', '/usuarios', {
        corpo: { nome: 'Bloqueado', email: 'bloq@teste.com', perfil: 'vendedor', filial_ids: [FILIAL] },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: CODIGOS_ERRO_PLANOS.testeVencido });
  });

  it('RN-PLA-04: PUT /empresas/:id/modulos bloqueia integracao-fdv sem adicional contratado (422 ADICIONAL_NAO_CONTRATADO)', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const plat = montarPlataforma(fichaMock());
    await expect(
      plat.chamar('PUT', '/empresas/:id/modulos', {
        params: { id: TENANT },
        corpo: { modulos: [{ modulo: 'integracao-fdv', ativo: true, valido_ate: null }] },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: CODIGOS_ERRO_PLANOS.adicionalNaoContratado });
  });

  it('RN-PLA-05: PUT /empresas/:id/assinatura bloqueia downgrade abaixo do uso com 422 PLANO_ABAIXO_DO_USO e aceita upgrade', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const plat = montarPlataforma(
      fichaMock({
        plano: PLANO_EMPRESARIAL,
        usuarios: { contratado: 15, em_uso: 5 },
        filiais_emissoras: { contratado: 3, em_uso: 1 },
      }),
    );
    await expect(
      plat.chamar('PUT', CAMINHOS_PLANOS_PLATAFORMA.assinatura, {
        params: { id: TENANT },
        corpo: { plano_id: PLANO_ESSENCIAL_ID, ciclo: 'mensal', adicionais: {} },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: CODIGOS_ERRO_PLANOS.planoAbaixoDoUso });

    const ok = await plat.chamar('PUT', CAMINHOS_PLANOS_PLATAFORMA.assinatura, {
      params: { id: TENANT },
      corpo: { plano_id: PLANO_EMPRESARIAL_ID, ciclo: 'anual', adicionais: {} },
    });
    expect(ok).toMatchObject({ corpo: { assinatura: { ciclo: 'anual' } } });
  });

  it('GET /planos, POST /empresas-com-plano (simular), isenção e GET /v1/core/assinatura (só administrador)', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const plat = montarPlataforma();
    const lista = await plat.chamar('GET', CAMINHOS_PLANOS_PLATAFORMA.planos);
    expect((lista.corpo as { planos: Plano[] }).planos).toHaveLength(2);

    const sim = await plat.chamar('POST', CAMINHOS_PLANOS_PLATAFORMA.criarEmpresaComPlano, {
      corpo: {
        empresa: { uf: 'AM', nome: 'Nova Loja', fuso: 'America/Manaus' },
        assinatura: { plano_id: PLANO_ESSENCIAL_ID, ciclo: 'mensal', adicionais: { usuario_extra: 1 }, teste: true },
        simular: true,
      },
    });
    expect(sim).toMatchObject({ status: 200, corpo: { simulacao: true, valor_mensal_centavos: 24800 } });

    const isencao = await plat.chamar('PUT', CAMINHOS_PLANOS_PLATAFORMA.isencaoLicenca, {
      params: { id: TENANT, usuario_id: ADMIN_ID },
      corpo: { isencao_licenca: 'equipe_macuxi' },
    });
    expect(isencao).toMatchObject({ corpo: { isencao_licenca: 'equipe_macuxi' } });

    const bko = montarBko(null, fichaMock());
    await expect(bko.chamar('GET', CAMINHO_CORE_ASSINATURA, { perfil: 'vendedor' })).rejects.toMatchObject({ status: 403 });
    const resAdm = await bko.chamar('GET', CAMINHO_CORE_ASSINATURA, { perfil: 'administrador' });
    expect(resAdm).toMatchObject({ corpo: { assinatura: { id: ASSINATURA_ID } } });
  });

  it('0135 (RN-PLA-05): BKO GET /planos e PUT /assinatura ajustam adicionais sem mudar plano e recusam abaixo do uso', async () => {
    delete process.env.MACUXIERP_PLANOS;
    const bkoOff = montarBko(null, fichaMock());
    await expect(bkoOff.chamar('GET', CAMINHO_CORE_PLANOS)).rejects.toMatchObject({ status: 404 });
    await expect(
      bkoOff.chamar('PUT', CAMINHO_CORE_ASSINATURA, {
        corpo: { plano_id: PLANO_ESSENCIAL_ID, ciclo: 'mensal', adicionais: { usuario_extra: 2 } },
      }),
    ).rejects.toMatchObject({ status: 404 });

    process.env.MACUXIERP_PLANOS = '1';
    const bko = montarBko(null, fichaMock({ usuarios: { contratado: 5, em_uso: 4 } }));
    await expect(bko.chamar('GET', CAMINHO_CORE_PLANOS, { perfil: 'vendedor' })).rejects.toMatchObject({ status: 403 });
    await expect(
      bko.chamar('PUT', CAMINHO_CORE_ASSINATURA, {
        perfil: 'vendedor',
        corpo: { plano_id: PLANO_ESSENCIAL_ID, ciclo: 'mensal', adicionais: { usuario_extra: 3 } },
      }),
    ).rejects.toMatchObject({ status: 403 });

    const rPlanos = await bko.chamar('GET', CAMINHO_CORE_PLANOS);
    expect((rPlanos.corpo as { planos: Plano[] }).planos).toHaveLength(2);

    // Reduzir adicionais abaixo do uso (limite 2 + 1 = 3 < 4 em uso) -> 422 PLANO_ABAIXO_DO_USO
    await expect(
      bko.chamar('PUT', CAMINHO_CORE_ASSINATURA, {
        corpo: { plano_id: PLANO_ESSENCIAL_ID, ciclo: 'mensal', adicionais: { usuario_extra: 1 } },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: CODIGOS_ERRO_PLANOS.planoAbaixoDoUso });

    // Aumentar adicionais mantendo o MESMO plano Essencial -> 200 sem trocar plano
    const rOk = await bko.chamar('PUT', CAMINHO_CORE_ASSINATURA, {
      corpo: { plano_id: PLANO_ESSENCIAL_ID, ciclo: 'mensal', adicionais: { usuario_extra: 3 } },
    });
    expect(rOk).toMatchObject({
      corpo: {
        assinatura: {
          plano: { id: PLANO_ESSENCIAL_ID, codigo: 'essencial' },
          adicionais: { usuario_extra: 3 },
          usuarios: { contratado: 5, em_uso: 4 },
        },
      },
    });
  });
});

