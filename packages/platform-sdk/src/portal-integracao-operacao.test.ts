import { describe, expect, it } from 'vitest';
import { CADASTROS_ZERAR_PORTAL, ZeragemPlataformaResposta } from './portal-cargas';
import { CAMINHOS_INTEGRACAO_FDV_PLATAFORMA, ENTIDADES_ENVIO_FDV } from './portal-integracao';
import {
  ATRASO_SINAL_FDV_MS,
  CADASTRO_ZERAR_POR_ENTIDADE_FDV,
  CAMINHOS_INTEGRACAO_FDV_TENANT,
  EnvioLogFdv,
  ErroLoteFdv,
  ErrosLoteFdvPlataforma,
  InativacaoZerarFdv,
  JANELA_CARGA_MINUTOS,
  LIMITE_ERROS_LOG_FDV,
  LIMITE_RECEBIDOS_LOG_FDV,
  LogCadastroFdvPlataforma,
  LogCadastroFdvTenant,
  MonitorConectorFdv,
  REPROCESSAVEIS_FDV,
  ROTULO_ORIGEM_ENVIO_FDV,
  ROTULO_SITUACAO_ENVIO_FDV,
  RespostaReprocessarFdv,
  ResumoCadastroFdv,
  ResumoCadastrosFdv,
  SITUACOES_REGISTRO_FDV,
  situacaoConectorFdv,
} from './portal-integracao-operacao';
import * as sdk from './index';

const AGORA = new Date('2026-11-24T21:00:00.000Z');
const LIDO = AGORA.toISOString();
const antes = (ms: number) => new Date(AGORA.getTime() - ms).toISOString();

describe('situacaoConectorFdv e MonitorConectorFdv (T-0086 §2)', () => {
  const base = { credencial_ativa: true, habilitadas: 3, agora: AGORA };

  it('desativado sem credencial ou sem cadastro habilitado; atrasado sem sinal ou com sinal velho; senão em dia', () => {
    expect(situacaoConectorFdv({ ...base, credencial_ativa: false, ultimo_sinal_em: antes(0) })).toBe('desativado');
    expect(situacaoConectorFdv({ ...base, habilitadas: 0, ultimo_sinal_em: antes(0) })).toBe('desativado');
    expect(situacaoConectorFdv({ ...base, ultimo_sinal_em: null })).toBe('atrasado');
    expect(situacaoConectorFdv({ ...base, ultimo_sinal_em: antes(ATRASO_SINAL_FDV_MS + 1) })).toBe('atrasado');
    expect(situacaoConectorFdv({ ...base, ultimo_sinal_em: antes(ATRASO_SINAL_FDV_MS) })).toBe('em_dia');
  });

  const monitor = { identificador: 'erp-teste', situacao: 'em_dia', versao: '0.3.12', ultimo_sinal_em: antes(1000), fila: { lotes: 1, linhas: 40 }, lido_em: LIDO };

  it('aceita o Monitor; sem credencial só desativado; em dia exige sinal', () => {
    expect(MonitorConectorFdv.parse(monitor)).toEqual(monitor);
    expect(MonitorConectorFdv.safeParse({ ...monitor, identificador: null, versao: null }).success).toBe(false);
    expect(MonitorConectorFdv.safeParse({ ...monitor, identificador: null, versao: null, situacao: 'desativado' }).success).toBe(true);
    expect(MonitorConectorFdv.safeParse({ ...monitor, ultimo_sinal_em: null }).success).toBe(false);
    expect(MonitorConectorFdv.safeParse({ ...monitor, versao: 'v1' }).success).toBe(false);
  });
});

describe('Reprocessar (R-20261124-090216)', () => {
  it('só falhas e pendentes: nunca o integrado', () => {
    expect([...REPROCESSAVEIS_FDV].sort()).toEqual(['falha', 'pendente']);
    expect(SITUACOES_REGISTRO_FDV).toContain('integrado');
    expect(Object.isFrozen(REPROCESSAVEIS_FDV)).toBe(true);
  });

  it('resposta com as contagens e a hora do pedido', () => {
    const r = { entidade: 'preco', falhas: 2, pendentes: 0, pedido_em: LIDO };
    expect(RespostaReprocessarFdv.parse(r)).toEqual(r);
    expect(RespostaReprocessarFdv.safeParse({ ...r, falhas: -1 }).success).toBe(false);
    expect(RespostaReprocessarFdv.safeParse({ ...r, entidade: 'pedido' }).success).toBe(false);
  });
});

describe('Log por cadastro (R-20261124-085515, ADR 0013)', () => {
  const envio = { em: LIDO, origem: 'ciclo', situacao: 'com_erros', registros: 10, com_erro: 2 };
  const base = { entidade: 'vendedor', lido_em: LIDO, envios: [envio], total_erros: 2, motivo: 'erros_por_linha' };

  it('/config: só código, campo e contagem, sem dado do registro', () => {
    const l = { ...base, erros: [{ codigo: 'referencia_ausente', campo: 'filial_external_id', quantidade: 2 }] };
    expect(LogCadastroFdvPlataforma.parse(l)).toEqual(l);
    const comRegistro = { ...l, erros: [{ ...l.erros[0], registro_external_id: 'V-01' }] };
    expect(LogCadastroFdvPlataforma.parse(comRegistro).erros[0]).not.toHaveProperty('registro_external_id');
    expect(LogCadastroFdvPlataforma.safeParse({ ...l, erros: [{ ...l.erros[0], quantidade: 3 }] }).success).toBe(false);
    expect(LogCadastroFdvPlataforma.safeParse({ ...l, erros: [l.erros[0], l.erros[0]], total_erros: 4 }).success).toBe(false);
    expect(LogCadastroFdvPlataforma.safeParse({ ...l, envios: [{ ...envio, com_erro: 11 }] }).success).toBe(false);
  });

  it('BKO: o registro, o motivo, a ação e o link Corrigir (nulo quando apagado)', () => {
    const erro = { registro_external_id: 'V-01', nome_curto: 'Ana', campo: 'filial_external_id', codigo: 'referencia_ausente', motivo_texto: 'Filial não existe no FDV', acao_texto: 'Carregue Filiais antes', corrigir_href: '/cadastros/vendedores/V-01' };
    const l = { ...base, erros: [erro, { ...erro, registro_external_id: 'V-02', corrigir_href: null }], recebidos: [], total_recebidos: 0 };
    expect(LogCadastroFdvTenant.parse(l)).toEqual(l);
    expect(LogCadastroFdvTenant.safeParse({ ...l, total_erros: 1 }).success).toBe(false);
    expect(LogCadastroFdvTenant.safeParse({ ...l, erros: Array(LIMITE_ERROS_LOG_FDV + 1).fill(erro), total_erros: 500 }).success).toBe(false);
  });

  it('T-0110: recebidos do FDV só no Log de cliente, até LIMITE_RECEBIDOS_LOG_FDV e sem passar do total; sempre presentes na saída desde a v0.3.18 (5b)', () => {
    const recebido = {
      id: '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c', cliente_uuid: '1e7c7b5f-4d2a-4c9f-8e3b-6a8f9dab2c3d', codigo_fdv: '12345',
      razao_social: 'Mercadinho Ficticio Ltda', documento_mascarado: '11.444.777/****-**', vendedor_external_id: null,
      recebido_em: '2026-11-26T10:00:00-04:00', revisao: 1, situacao: 'recebido', motivo: null, erros: [], cliente_id: null, retorno: null,
    };
    const cli = { ...base, entidade: 'cliente', total_erros: 0, motivo: null, erros: [], recebidos: [], total_recebidos: 0 };
    const l = { ...cli, recebidos: [recebido], total_recebidos: 7 };
    expect(LogCadastroFdvTenant.parse(l)).toEqual(l);
    expect(LogCadastroFdvTenant.parse(cli)).toEqual(cli);
    const { recebidos: _r, total_recebidos: _t, ...semRecebidos } = cli;
    expect(LogCadastroFdvTenant.parse(semRecebidos)).toMatchObject({ recebidos: [], total_recebidos: 0 });
    expect(LogCadastroFdvTenant.safeParse({ ...l, total_recebidos: 0 }).success).toBe(false);
    expect(LogCadastroFdvTenant.safeParse({ ...l, recebidos: Array(LIMITE_RECEBIDOS_LOG_FDV + 1).fill(recebido), total_recebidos: 900 }).success).toBe(false);
    expect(LogCadastroFdvTenant.safeParse({ ...l, entidade: 'vendedor' }).success).toBe(false);
    expect(LogCadastroFdvTenant.safeParse({ ...cli, entidade: 'vendedor', recebidos: [], total_recebidos: 0 }).success).toBe(true);
    // LGPD: o documento só mascarado
    expect(LogCadastroFdvTenant.safeParse({ ...l, recebidos: [{ ...recebido, documento_mascarado: '11444777000161' }] }).success).toBe(false);
  });

  it('caminhos do /config e do BKO', () => {
    const { monitor, reprocessar, log } = CAMINHOS_INTEGRACAO_FDV_PLATAFORMA;
    for (const c of [monitor, reprocessar, log]) expect(c.startsWith('/empresas/:id/integracao-fdv/')).toBe(true);
    expect(new Set([monitor, reprocessar, log]).size).toBe(3);
    for (const c of Object.values(CAMINHOS_INTEGRACAO_FDV_TENANT)) expect(c.startsWith('/integracao-fdv/')).toBe(true);
  });
});

describe('Tela por cadastro e Ver erros por lote no /config (T-0145a, RN-INF-14, emenda da ADR 0013)', () => {
  const LOTE = '2f1e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b';
  const envioAntigo = { em: LIDO, origem: 'ciclo', situacao: 'com_erros', registros: 10, com_erro: 2 };

  it('EnvioLogFdv: o envio antigo continua válido; id e aceitos são opcionais e aceitos não passa dos registros', () => {
    expect(EnvioLogFdv.parse(envioAntigo)).toEqual(envioAntigo);
    const novo = { ...envioAntigo, id: LOTE, aceitos: 8 };
    expect(EnvioLogFdv.parse(novo)).toEqual(novo);
    expect(EnvioLogFdv.parse({ ...envioAntigo, aceitos: null }).aceitos).toBeNull();
    expect(EnvioLogFdv.safeParse({ ...novo, aceitos: 11 }).success).toBe(false);
    expect(EnvioLogFdv.safeParse({ ...novo, id: 'lote-1' }).success).toBe(false);
    expect(EnvioLogFdv.safeParse({ ...novo, aceitos: -1 }).success).toBe(false);
  });

  const resumo = { entidade: 'produto', ultima_carga_em: LIDO, lotes: 3, registros: 120, aceitos: 118, com_erro: 2, enviando: false };

  it('ResumoCadastroFdv: nunca enviou = carga nula; aceitos <= registros; sem campo extra', () => {
    expect(JANELA_CARGA_MINUTOS).toBe(10);
    expect(ResumoCadastroFdv.parse(resumo)).toEqual(resumo);
    const nunca = { ...resumo, ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0, com_erro: 0 };
    expect(ResumoCadastroFdv.parse(nunca)).toEqual(nunca);
    expect(ResumoCadastroFdv.safeParse({ ...resumo, aceitos: 121 }).success).toBe(false);
    expect(ResumoCadastroFdv.safeParse({ ...resumo, entidade: 'pedido' }).success).toBe(false);
    expect(ResumoCadastroFdv.safeParse({ ...resumo, lotes: 1.5 }).success).toBe(false);
    expect(ResumoCadastroFdv.parse({ ...resumo, nome: 'Ana' })).not.toHaveProperty('nome');
  });

  it('ResumoCadastroFdv (T-0166, EP1): envio_parado_motivo é pausa ou lote recusado/falhou, nulo ou ausente; nunca erros_por_linha', () => {
    for (const motivo of ['credencial', 'versao', 'lote_recusado', 'lote_falhou', null]) {
      expect(ResumoCadastroFdv.parse({ ...resumo, envio_parado_motivo: motivo }).envio_parado_motivo).toBe(motivo);
    }
    expect(ResumoCadastroFdv.safeParse({ ...resumo, envio_parado_motivo: 'erros_por_linha' }).success).toBe(false);
    expect(ResumoCadastroFdv.parse({ ...resumo, entidade: 'catalogo_no' }).entidade).toBe('catalogo_no');
  });

  it('ResumoCadastrosFdv: lido_em e até 20 cadastros', () => {
    const r = { lido_em: LIDO, cadastros: [resumo] };
    expect(ResumoCadastrosFdv.parse(r)).toEqual(r);
    expect(ResumoCadastrosFdv.safeParse({ ...r, cadastros: Array(21).fill(resumo) }).success).toBe(false);
    expect(ResumoCadastrosFdv.safeParse({ cadastros: [resumo] }).success).toBe(false);
  });

  const erro = { registro: '***0161', codigo: 'referencia_ausente', campo: 'filial_external_id' };
  const lote = { lote_id: LOTE, entidade: 'cliente', em: LIDO, registros: 10, com_erro: 2, total_erros: 2, erros: [erro, { ...erro, registro: null, campo: null }] };

  it('ErroLoteFdv: registro já mascarado ou nulo, código e campo; nunca nome nem valor', () => {
    expect(ErroLoteFdv.parse(erro)).toEqual(erro);
    expect(ErroLoteFdv.parse({ ...erro, registro: null }).registro).toBeNull();
    const comDado = ErroLoteFdv.parse({ ...erro, nome_curto: 'Ana', valor: '11444777000161' });
    expect(comDado).not.toHaveProperty('nome_curto');
    expect(comDado).not.toHaveProperty('valor');
    expect(ErroLoteFdv.safeParse({ ...erro, registro: '' }).success).toBe(false);
    expect(ErroLoteFdv.safeParse({ ...erro, codigo: 'Referência ausente' }).success).toBe(false);
  });

  it('ErroLoteFdv: registro com 9 ou mais dígitos só passa mascarado (RD-2800, emenda da ADR 0013)', () => {
    const registro = (r: string) => ErroLoteFdv.safeParse({ ...erro, registro: r }).success;
    expect(registro('1234567890')).toBe(false); // CPF com 10 dígitos
    expect(registro('1144477700016')).toBe(false); // CNPJ com 13 dígitos
    expect(registro('52998224725')).toBe(false); // CPF cheio
    expect(registro('CPF 12345678901')).toBe(false);
    expect(registro('529.982.247-25')).toBe(false);
    expect(registro('11.444.777/0001-61')).toBe(false);
    expect(registro('123456789')).toBe(false); // 9 dígitos
    expect(registro('***0181')).toBe(true);
    expect(registro('P-0001')).toBe(true);
    expect(registro('12345678')).toBe(true); // 8 dígitos
    expect(registro('***123456789')).toBe(false); // máscara com valor cheio
  });

  it('ErrosLoteFdvPlataforma: o lote e até LIMITE_ERROS_LOG_FDV erros, sem passar do total', () => {
    expect(ErrosLoteFdvPlataforma.parse(lote)).toEqual(lote);
    expect(ErrosLoteFdvPlataforma.parse({ ...lote, total_erros: 500 }).total_erros).toBe(500);
    expect(ErrosLoteFdvPlataforma.safeParse({ ...lote, total_erros: 1 }).success).toBe(false);
    expect(ErrosLoteFdvPlataforma.safeParse({ ...lote, erros: Array(LIMITE_ERROS_LOG_FDV + 1).fill(erro), total_erros: 900 }).success).toBe(false);
    expect(ErrosLoteFdvPlataforma.safeParse({ ...lote, lote_id: 'x' }).success).toBe(false);
    expect(ErrosLoteFdvPlataforma.parse({ ...lote, motivo_texto: 'cru do Hub' })).not.toHaveProperty('motivo_texto');
  });

  it('caminhos novos no /config: cadastros e loteErros', () => {
    const { cadastros, loteErros } = CAMINHOS_INTEGRACAO_FDV_PLATAFORMA;
    expect(cadastros).toBe('/empresas/:id/integracao-fdv/cadastros');
    expect(loteErros).toBe('/empresas/:id/integracao-fdv/lotes/:lote/erros');
    expect(sdk.ErrosLoteFdvPlataforma).toBe(ErrosLoteFdvPlataforma);
    expect(sdk.ResumoCadastrosFdv).toBe(ResumoCadastrosFdv);
    expect(sdk.JANELA_CARGA_MINUTOS).toBe(JANELA_CARGA_MINUTOS);
  });
});

describe('Zerar por cadastro inativa no FDV (R-20261124-170915-alexandre)', () => {
  it('toda entidade da F2 aponta para um cadastro do Zerar, salvo a Árvore do catálogo (T-0166: sem Zerar)', () => {
    expect(Object.keys(CADASTRO_ZERAR_POR_ENTIDADE_FDV)).toEqual([...ENTIDADES_ENVIO_FDV]);
    expect(CADASTRO_ZERAR_POR_ENTIDADE_FDV.catalogo_no).toBeNull();
    for (const [e, c] of Object.entries(CADASTRO_ZERAR_POR_ENTIDADE_FDV)) if (e !== 'catalogo_no') expect(CADASTROS_ZERAR_PORTAL).toContain(c);
  });

  it('a resposta do zerar leva a inativação pendente por entidade (opcional)', () => {
    const r = { empresa_id: '11111111-1111-4111-8111-111111111111', simulado: false, efetivos: ['cliente'], apagados: [], anulados: [], mantidos: [], bloqueios: [], sem_chave: 0 };
    expect(ZeragemPlataformaResposta.safeParse(r).success).toBe(true);
    const inativacao_fdv = [{ entidade: 'cliente', quantidade: 5 }, { entidade: 'cliente_endereco', quantidade: 7 }];
    expect(ZeragemPlataformaResposta.parse({ ...r, inativacao_fdv }).inativacao_fdv).toEqual(inativacao_fdv);
    expect(InativacaoZerarFdv.safeParse([inativacao_fdv[0], inativacao_fdv[0]]).success).toBe(false);
    expect(InativacaoZerarFdv.safeParse([{ entidade: 'cliente', quantidade: 0 }]).success).toBe(false);
  });
});

it('é reexportado pelo índice do SDK; os rótulos do Log são imutáveis', () => {
  expect(Object.isFrozen(ROTULO_ORIGEM_ENVIO_FDV) && Object.isFrozen(ROTULO_SITUACAO_ENVIO_FDV)).toBe(true);
  expect(sdk.ROTULO_SITUACAO_ENVIO_FDV).toBe(ROTULO_SITUACAO_ENVIO_FDV);
  // T-0140 (PO, v0.3.33) e MC-0219 (T-0145a): "Com erro" e tom erro nos dois; o mesmo erro tem um nome e uma cor só.
  expect(ROTULO_SITUACAO_ENVIO_FDV.com_erros).toEqual({ texto: 'Com erro', tom: 'erro' });
  expect(ROTULO_SITUACAO_ENVIO_FDV.falhou).toEqual({ texto: 'Com erro', tom: 'erro' });
  expect(sdk.MonitorConectorFdv).toBe(MonitorConectorFdv);
  expect(sdk.LogCadastroFdvTenant).toBe(LogCadastroFdvTenant);
  expect(sdk.LIMITE_RECEBIDOS_LOG_FDV).toBe(LIMITE_RECEBIDOS_LOG_FDV);
  expect(sdk.CAMINHOS_INTEGRACAO_FDV_TENANT).toBe(CAMINHOS_INTEGRACAO_FDV_TENANT);
});
