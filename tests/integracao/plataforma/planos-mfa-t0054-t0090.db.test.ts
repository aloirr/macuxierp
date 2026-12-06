/**
 * T-0054 (Planos A+D + Piloto, ADR 0022) e T-0090 (MFA/TOTP + macuxierp_config, ADR 0012 §7-A):
 * integração ponta a ponta com PostgreSQL real + API Fastify de produção.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CNPJ_B, filialValida } from '../../../modules/cadastros/api/fixtures-teste';
import { CODIGOS_ERRO_PLANOS, type FichaAssinatura, type Plano } from '../../../packages/platform-sdk/src/index';
import { PG_DISPONIVEL } from '../../../packages/platform-sdk/src/pg-testes';
import { montarApiPg } from '../../apoio/api-pg';
import { atalhosPortal, comoPapel, erroComoPapel, inserirSuperadmin, PAPEL_CONFIG, sha256 } from '../../apoio/portal-pg';

const origPlanos = process.env.MACUXIERP_PLANOS;

describe.skipIf(!PG_DISPONIVEL)('T-0054 e T-0090: integração ponta a ponta (Planos + MFA/TOTP no PostgreSQL real)', () => {
  let api: Awaited<ReturnType<typeof montarApiPg<'a'>>>;
  let portal: ReturnType<typeof atalhosPortal>;
  let saId = '';
  let saToken = '';
  let filialId = '';

  beforeAll(async () => {
    api = await montarApiPg({ a: ['cadastros', 'pedido', 'faturamento', 'fiscal'] });
    portal = atalhosPortal(api.app);
    saId = await inserirSuperadmin(api.b, 'sa-planos-mfa@exemplo.invalid');
    saToken = await portal.sessao('sa-planos-mfa@exemplo.invalid');
    filialId = randomUUID();
    await api.b.admin.query(
      `INSERT INTO cadastros.filial (id, tenant_id, cnpj, razao_social, nome_fantasia, crt, logradouro, numero, bairro, municipio_ibge, uf, cep, padrao, emissora, nfe_serie, nfe_numero_inicial)
       VALUES ($1, $2, '11222333000181', 'Filial Matriz', 'Matriz', '3', 'Rua A', '1', 'Centro', '1302603', 'AM', '69000000', true, true, 1, 1)`,
      [filialId, api.t.a],
    );
  }, 180_000);

  afterEach(() => {
    if (origPlanos === undefined) delete process.env.MACUXIERP_PLANOS;
    else process.env.MACUXIERP_PLANOS = origPlanos;
  });

  afterAll(async () => {
    await api?.fechar();
  });

  it('T-0054 (RN-PLA-01, 02, 04, 05): catálogo do banco, criação com plano, travas de usuário/filial/FDV, isenção e leitura no BKO', async () => {
    // 1. Bandeira desligada: 404 nas rotas de planos
    delete process.env.MACUXIERP_PLANOS;
    const desligado = await portal.pedir('GET', '/v1/plataforma/planos', { token: saToken });
    expect(desligado.statusCode).toBe(404);

    // 2. Bandeira ligada: catálogo real do banco (5 planos do seed 0125)
    process.env.MACUXIERP_PLANOS = '1';
    const rPlanos = await portal.pedir('GET', '/v1/plataforma/planos', { token: saToken });
    expect(rPlanos.statusCode).toBe(200);
    const { planos } = rPlanos.json<{ planos: Plano[] }>();
    const codigos = planos.map((p) => p.codigo);
    expect(codigos).toEqual(expect.arrayContaining(['essencial', 'profissional', 'empresarial', 'combo_fdv', 'piloto']));
    const essencial = planos.find((p) => p.codigo === 'essencial')!;
    const empresarial = planos.find((p) => p.codigo === 'empresarial')!;

    // 3. Vincula plano Essencial (2 usuários, 1 filial emissora) à empresa a (via sa_gravar_assinatura)
    const rNova = await portal.pedir('POST', '/v1/plataforma/empresas-com-plano', {
      token: saToken,
      chave: randomUUID(),
      corpo: {
        empresa: { codigo: 'AM9101', nome: 'Empresa Planos E2E', fuso: 'America/Manaus' },
        assinatura: { plano_id: essencial.id, ciclo: 'mensal', adicionais: {}, teste: false },
        simular: false,
      },
    });
    expect(rNova.statusCode).toBe(201);
    const criada = rNova.json<{ empresa: { id: string }; assinatura: FichaAssinatura }>();
    expect(criada.assinatura.plano.codigo).toBe('essencial');

    // 4. Ligar integracao-fdv no Essencial sem adicional -> 422 ADICIONAL_NAO_CONTRATADO
    const rFdvBloq = await portal.pedir('PUT', `/v1/plataforma/empresas/${criada.empresa.id}/modulos`, {
      token: saToken,
      corpo: { modulos: [{ modulo: 'integracao-fdv', ativo: true, valido_ate: null }] },
    });
    expect(rFdvBloq.statusCode).toBe(422);
    expect(rFdvBloq.json<{ codigo: string }>().codigo).toBe(CODIGOS_ERRO_PLANOS.adicionalNaoContratado);

    // 5. Troca para Empresarial -> 200
    const rUpgrade = await portal.pedir('PUT', `/v1/plataforma/empresas/${criada.empresa.id}/assinatura`, {
      token: saToken,
      corpo: { plano_id: empresarial.id, ciclo: 'anual', adicionais: {} },
    });
    expect(rUpgrade.statusCode).toBe(200);
    expect(rUpgrade.json<{ assinatura: FichaAssinatura }>().assinatura.plano.codigo).toBe('empresarial');

    // 6. Grava Essencial na empresa `a` para testar BKO (/v1/core/assinatura + trava de 2 usuários e 1 filial emissora)
    const sessaoDb = await comoPapel(api.b, PAPEL_CONFIG, { confirmar: true }, async (c) => {
      const { rows } = await c.query(
        "SELECT plataforma.superadmin_abrir_sessao($1::uuid, $2, now() + interval '1 hour') AS id",
        [saId, sha256(randomUUID())],
      );
      return rows[0].id as string;
    });
    await comoPapel(api.b, PAPEL_CONFIG, { sessao: sessaoDb, confirmar: true }, async (c) => {
      await c.query(
        "SELECT plataforma.sa_gravar_assinatura($1::uuid, $2::uuid, 'mensal', '{}'::jsonb, false, NULL)",
        [api.t.a, essencial.id],
      );
    });

    // BKO: vendedor recebe 403; administrador recebe 200 com a ficha da assinatura
    const rAssVend = await api.chamar('a', 'GET', '/v1/core/assinatura', undefined, 'vendedor');
    expect(rAssVend.statusCode).toBe(403);
    const rAssAdm = await api.chamar('a', 'GET', '/v1/core/assinatura', undefined, 'administrador');
    expect(rAssAdm.statusCode).toBe(200);
    const { assinatura } = rAssAdm.json<{ assinatura: FichaAssinatura }>();
    expect(assinatura.plano.codigo).toBe('essencial');
    expect(assinatura.usuarios).toEqual({ contratado: 3, em_uso: 1 });
    expect(assinatura.filiais_emissoras).toEqual({ contratado: 1, em_uso: 1 });

    // BKO: 2ª filial emissora (já tem 1 de 1) -> 422 LICENCAS_ESGOTADAS
    const rFilialBloq = await api.chamar(
      'a',
      'POST',
      '/v1/cadastros/filiais',
      filialValida({ cnpj: CNPJ_B, padrao: false, emissora: true }),
    );
    expect(rFilialBloq.statusCode).toBe(422);
    expect(rFilialBloq.json<{ codigo: string }>().codigo).toBe(CODIGOS_ERRO_PLANOS.licencasEsgotadas);

    // BKO: isenção de licença no administrador via portal libera 1 vaga
    const rIsencao = await portal.pedir('PUT', `/v1/plataforma/empresas/${api.t.a}/usuarios/${api.adm.a}/isencao-licenca`, {
      token: saToken,
      corpo: { isencao_licenca: 'equipe_macuxi' },
    });
    expect(rIsencao.statusCode).toBe(200);
    const rAssDepois = await api.chamar('a', 'GET', '/v1/core/assinatura', undefined, 'administrador');
    expect(rAssDepois.json<{ assinatura: FichaAssinatura }>().assinatura.usuarios.em_uso).toBe(0);

    // 0135 (RN-PLA-05 / RN-PLA-06): catálogo v2 (+15%) + ajuste de adicionais no BKO sem mudar o plano
    expect(essencial.versao).toBe(2);
    expect(essencial.adicionais.find((a) => a.codigo === 'usuario_extra')?.preco_unitario_centavos).toBe(6900);
    expect(essencial.adicionais.find((a) => a.codigo === 'filial_extra')?.preco_unitario_centavos).toBe(12650);

    // BKO GET /v1/core/planos: 403 vendedor, 200 administrador (sem plano piloto)
    const rPlanosVend = await api.chamar('a', 'GET', '/v1/core/planos', undefined, 'vendedor');
    expect(rPlanosVend.statusCode).toBe(403);
    const rPlanosBko = await api.chamar('a', 'GET', '/v1/core/planos', undefined, 'administrador');
    expect(rPlanosBko.statusCode).toBe(200);
    const planosBko = rPlanosBko.json<{ planos: Plano[] }>().planos;
    expect(planosBko.map((p) => p.codigo)).toEqual(expect.arrayContaining(['essencial', 'profissional', 'empresarial']));
    expect(planosBko.map((p) => p.codigo)).not.toContain('piloto');

    // BKO PUT /v1/core/assinatura: aumenta +3 usuários, +1 filial e +1 integração mantendo o MESMO plano Essencial
    const rPutVend = await api.chamar(
      'a',
      'PUT',
      '/v1/core/assinatura',
      { plano_id: essencial.id, ciclo: 'mensal', adicionais: { usuario_extra: 3 } },
      'vendedor',
    );
    expect(rPutVend.statusCode).toBe(403);

    const rPutAdm = await api.chamar(
      'a',
      'PUT',
      '/v1/core/assinatura',
      {
        plano_id: essencial.id,
        ciclo: 'mensal',
        adicionais: { usuario_extra: 3, filial_extra: 1, integracao_fdv: 1 },
      },
      'administrador',
    );
    expect(rPutAdm.statusCode).toBe(200);
    const assBko = rPutAdm.json<{ assinatura: FichaAssinatura }>().assinatura;
    expect(assBko.plano.id).toBe(essencial.id);
    expect(assBko.plano.codigo).toBe('essencial');
    expect(assBko.usuarios.contratado).toBe(6);
    expect(assBko.filiais_emissoras.contratado).toBe(2);
    // 29000 + 3*6900 (20700) + 1*12650 + 14900 = 77250 centavos (R$ 772,50/mês)
    expect(assBko.valor_mensal_centavos).toBe(77250);
    expect(assBko.valor_anual_centavos).toBe(772500);
  });

  it('T-0090 (ADR 0012 §7-A): ciclo completo de TOTP e códigos de recuperação no banco real (0126)', async () => {
    const sessaoFator = await comoPapel(api.b, PAPEL_CONFIG, { confirmar: true }, async (c) => {
      const { rows } = await c.query(
        "SELECT plataforma.superadmin_abrir_sessao($1::uuid, $2, now() + interval '1 hour') AS id",
        [saId, sha256(randomUUID())],
      );
      return rows[0].id as string;
    });

    // Com totp_obrigatorio = on e sem segundo_fator_em, função fechada recusa com MXS01
    const errSemFator = await comoPapel(api.b, PAPEL_CONFIG, { sessao: sessaoFator }, async (c) => {
      await c.query("SELECT set_config('macuxierp.totp_obrigatorio', 'on', true)");
      try {
        await c.query('SELECT plataforma.empresas_listar(NULL, NULL, 10)');
        return null;
      } catch (e) {
        return (e as { code?: string }).code ?? String(e);
      }
    });
    expect(errSemFator).toBe('MXS01');

    // Cadastra e ativa TOTP (que já confirma o segundo fator da sessão); depois exigir_sessao_fator passa
    const passoAtual = Math.floor(Date.now() / 30_000);
    await comoPapel(api.b, PAPEL_CONFIG, { sessao: sessaoFator, confirmar: true }, async (c) => {
      await c.query('SELECT plataforma.superadmin_totp_cadastrar($1::bytea)', [randomBytes(48)]);
      await c.query('SELECT plataforma.superadmin_totp_ativar($1::bigint, $2::text[])', [
        passoAtual,
        Array.from({ length: 10 }, (_, i) => `$argon2id$v=19$m=65536,t=3,p=4$saltteste${i}$hashteste${i}`),
      ]);
    });

    const okComFator = await comoPapel(api.b, PAPEL_CONFIG, { sessao: sessaoFator }, async (c) => {
      await c.query("SELECT set_config('macuxierp.totp_obrigatorio', 'on', true)");
      const { rows } = await c.query('SELECT plataforma.empresas_listar(NULL, NULL, 10) AS e');
      return rows.length;
    });
    expect(okComFator).toBeGreaterThanOrEqual(1);

    // Código de recuperação: índice 1-based, consome 1 código e reduz restantes de 10 para 9
    const restantes = await comoPapel(api.b, PAPEL_CONFIG, { sessao: sessaoFator, confirmar: true }, async (c) => {
      const r1 = await c.query('SELECT plataforma.superadmin_recuperacao_usar(1) AS rest');
      return r1.rows[0].rest as number;
    });
    expect(restantes).toBe(9);

    // macuxierp_config segue sem acesso direto às tabelas de planos e superadmin
    expect(await erroComoPapel(api.b, PAPEL_CONFIG, { sessao: sessaoFator }, 'SELECT 1 FROM plataforma.plano LIMIT 1')).toBe('42501');
    expect(await erroComoPapel(api.b, PAPEL_CONFIG, { sessao: sessaoFator }, 'SELECT 1 FROM plataforma.assinatura LIMIT 1')).toBe('42501');
  });
});
