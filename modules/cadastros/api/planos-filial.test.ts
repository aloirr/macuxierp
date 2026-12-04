import { CODIGOS_ERRO_PLANOS, type SituacaoLicencasTenant } from '@macuxierp/platform-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { CNPJ_B, filialValida } from './fixtures-teste';
import { criarPluginCadastros } from './index';
import { dependenciasEmMemoria } from './memoria';

const adm = sessaoDe('administrador');
const origEnv = process.env.MACUXIERP_PLANOS;

afterEach(() => {
  if (origEnv === undefined) delete process.env.MACUXIERP_PLANOS;
  else process.env.MACUXIERP_PLANOS = origEnv;
});

function montarComSituacao(situacao: SituacaoLicencasTenant | null) {
  const m = dependenciasEmMemoria();
  const orig = m.deps.repositorios;
  m.deps.repositorios = (tx) => Object.assign(orig(tx), { situacaoLicencas: async () => situacao });
  const amb = criarAmbiente(criarPluginCadastros(m.deps));
  return { ...m, ...amb };
}

describe('T-0054: trava de filiais emissoras em cadastros (RN-PLA-02, RN-PLA-04)', () => {
  it('RN-PLA-02: com MACUXIERP_PLANOS desligada, criar filial emissora nunca trava', async () => {
    delete process.env.MACUXIERP_PLANOS;
    const t = montarComSituacao({
      teste_vencido: true,
      usuarios_contratados: 1,
      usuarios_em_uso: 1,
      filiais_emissoras_contratadas: 1,
      filiais_emissoras_em_uso: 1,
    });
    const r = await t.chamar('POST', '/filiais', { sessao: adm, corpo: filialValida({ emissora: true }) });
    expect(r.status).toBe(201);
  });

  it('RN-PLA-04: com MACUXIERP_PLANOS=1, bloqueia POST /filiais emissora=true quando limite esgotado ou teste vencido; aceita emissora=false', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const t = montarComSituacao({
      teste_vencido: false,
      usuarios_contratados: 5,
      usuarios_em_uso: 1,
      filiais_emissoras_contratadas: 1,
      filiais_emissoras_em_uso: 1,
    });

    const blq = await t.chamar('POST', '/filiais', { sessao: adm, corpo: filialValida({ emissora: true }) });
    expect(blq).toMatchObject({
      status: 422,
      corpo: { codigo: CODIGOS_ERRO_PLANOS.licencasEsgotadas, mensagem: expect.stringContaining('filial emissora') },
    });

    const naoEmissora = await t.chamar('POST', '/filiais', {
      sessao: adm,
      corpo: filialValida({ cnpj: CNPJ_B, padrao: false, emissora: false, nfe_serie: null, nfe_numero_inicial: null, ie: null }),
    });
    expect(naoEmissora.status).toBe(201);

    const tVencido = montarComSituacao({
      teste_vencido: true,
      usuarios_contratados: 10,
      usuarios_em_uso: 1,
      filiais_emissoras_contratadas: 3,
      filiais_emissoras_em_uso: 0,
    });
    const venc = await tVencido.chamar('POST', '/filiais', { sessao: adm, corpo: filialValida({ emissora: true }) });
    expect(venc).toMatchObject({ status: 422, corpo: { codigo: CODIGOS_ERRO_PLANOS.testeVencido } });
  });

  it('RN-PLA-04: bloqueia PATCH /filiais/:id e PUT /parametros/faturamento-e-nfe ao ligar emissora sem vaga', async () => {
    process.env.MACUXIERP_PLANOS = '1';
    const t = montarComSituacao({
      teste_vencido: false,
      usuarios_contratados: 5,
      usuarios_em_uso: 1,
      filiais_emissoras_contratadas: 1,
      filiais_emissoras_em_uso: 1,
    });
    const criada = await t.chamar('POST', '/filiais', {
      sessao: adm,
      corpo: filialValida({ cnpj: CNPJ_B, padrao: false, emissora: false, nfe_serie: null, nfe_numero_inicial: null }),
    });
    const filialId = criada.corpo.id as string;

    const patchRes = await t.chamar('PATCH', `/filiais/${filialId}`, {
      sessao: adm,
      corpo: { emissora: true, nfe_serie: 1, nfe_numero_inicial: 1 },
    });
    expect(patchRes).toMatchObject({ status: 422, corpo: { codigo: CODIGOS_ERRO_PLANOS.licencasEsgotadas } });

    const paramRes = await t.chamar('PUT', '/parametros/faturamento-e-nfe', {
      sessao: adm,
      corpo: {
        filiais: [
          {
            filial_id: filialId,
            emissora: true,
            nfe_serie: 1,
            nfe_numero_inicial: 1,
            regime_pis_cofins: null,
            estabelecimento_industrial: false,
          },
        ],
      },
    });
    expect(paramRes).toMatchObject({ status: 422, corpo: { codigo: CODIGOS_ERRO_PLANOS.licencasEsgotadas } });
  });
});
