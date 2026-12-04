/**
 * Plugin de plataforma da Integração FDV (ADR 0013; T-0056) com o repositório dublê: as regras do domain, a cifra com a
 * empresa alvo no AAD, os erros do banco e a chave que nunca sai. O banco de verdade fica em `plataforma.db.test.ts`.
 */
import { CAMINHOS_INTEGRACAO_FDV_PLATAFORMA, MENSAGEM_SEM_CREDENCIAL_FDV, ENTIDADES_ENVIO_FDV, ResumoCadastrosFdv, cifrarCampo, decifrarCampo, type ContextoPlataforma, type PluginPlataforma, type Transacao } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { MSG_SEM_LICENCA } from '../contracts';
import { criarPluginPlataformaIntegracaoFdv, type CifradoCopiavel, type EstadoPortal, type InsumosCadastrosPortal, type InsumosLigacoesPortal, type InsumosLogPortal, type InsumosLoteErrosPortal, type InsumosMonitorPortal, type RepositorioPortalIntegracaoFdv } from './plataforma';

const TENANT = '11111111-1111-4111-8111-111111111111';
const CRED = '22222222-2222-4222-8222-222222222222';
const MESTRA = Buffer.alloc(32, 5);
const CHAVE = 'chave-do-conector-0123456789abcdef-NAO-VAZAR';
const AGORA = '2026-11-23T10:00:00.000Z';

const estado = (o: Partial<EstadoPortal> = {}, comCredencial = true, habilitadas: string[] = ['filial', 'produto']): EstadoPortal => ({
  empresa_id: TENANT,
  modulo_licenciado: true,
  credencial: comCredencial ? { id: CRED, conector_id: 'erp-1', ambiente: 'teste', chave_prefixo: 'chave-do', criada_em: AGORA } : null,
  entidades_habilitadas: comCredencial ? (habilitadas as EstadoPortal['entidades_habilitadas']) : [],
  limite_registros_lote: comCredencial ? 5000 : null,
  sinal: null,
  cadastros: ENTIDADES_ENVIO_FDV.map((entidade) => ({
    entidade,
    pausada_motivo: null, pausada_em: null, lote_em_voo: false, ultimo_envio_em: null, ultimo_lote: null, erros_abertos: 0,
  })),
  ...o,
});

const monitorBruto: InsumosMonitorPortal = { credencial_ativa: true, conector_id: 'erp-1', habilitadas: 2, ultimo_sinal_aceito_em: AGORA, fila: { lotes: 1, linhas: 40 } };
const ligacoesBruto = (o: Partial<InsumosLigacoesPortal['contato']> = {}): InsumosLigacoesPortal => ({
  contato: { credencial_ativa: true, conector_id: 'erp-1', ambiente: 'teste', chave_prefixo: 'chave-do', habilitadas: 2, ultimo_contato_em: AGORA, ...o },
  contadores: { enviados: 150, aceitos: 145 },
  envios: [{ id: CRED, entidade: 'produto', estado: 'concluido_com_erros', registros: 50, aceitos: 45, com_erro: 5, enviado_em: AGORA, concluido_em: AGORA }],
  envios_cortados: false,
});
let ligacoesLido: InsumosLigacoesPortal = ligacoesBruto();
const LOTE = '44444444-4444-4444-8444-444444444444';
const cadastrosBruto = (): InsumosCadastrosPortal => ({
  lido_em: AGORA,
  cadastros: ENTIDADES_ENVIO_FDV.map((entidade) => ({ entidade, ultima_carga_em: entidade === 'produto' ? AGORA : null, lotes: entidade === 'produto' ? 3 : 0, registros: entidade === 'produto' ? 1200 : 0, aceitos: entidade === 'produto' ? 1180 : 0, com_erro: entidade === 'produto' ? 20 : 0, enviando: false })),
});
const loteErrosBruto = (): InsumosLoteErrosPortal => ({
  lote: { id: LOTE, entidade: 'cliente', em: AGORA, registros: 40, com_erro: 2 },
  total_erros: 2,
  erros: [{ registro: '***9195', codigo: 'campo_invalido', campo: 'cnpj' }, { registro: 'C000124', codigo: 'campo_invalido', campo: null }],
});
let cadastrosLido: InsumosCadastrosPortal = cadastrosBruto();
let loteErrosLido: InsumosLoteErrosPortal = loteErrosBruto();
let logBruto: InsumosLogPortal = { envios: [], erros: [], total_erros: 0, pausada_motivo: null };

let copiavel: CifradoCopiavel | Error = { credencial_id: CRED, chave_cifrada: cifrarCampo({ chave: MESTRA, tenantId: TENANT, claro: CHAVE }), chave_mestra_versao: 1 };

function dubleDoRepo(lido: EstadoPortal) {
  const chamadas: { fn: string; p: Record<string, unknown> }[] = [];
  const repo: RepositorioPortalIntegracaoFdv = {
    async ler() { chamadas.push({ fn: 'ler', p: {} }); return lido; },
    async definirCredencial(_tx, p) { chamadas.push({ fn: 'definirCredencial', p }); return estado(); },
    async configurar(_tx, p) { chamadas.push({ fn: 'configurar', p }); return estado(); },
    async testar(_tx, p) { chamadas.push({ fn: 'testar', p }); return new Date(AGORA); },
    async cargaCompleta(_tx, p) { chamadas.push({ fn: 'cargaCompleta', p }); },
    async retomar(_tx, p) { chamadas.push({ fn: 'retomar', p }); return { retomada: true }; },
    async monitor() { chamadas.push({ fn: 'monitor', p: {} }); return monitorBruto; },
    async ligacoes(_tx, tenant) { chamadas.push({ fn: 'ligacoes', p: { tenant } }); return ligacoesLido; },
    async log(_tx, p) { chamadas.push({ fn: 'log', p }); return logBruto; },
    async cadastros(_tx, tenant) { chamadas.push({ fn: 'cadastros', p: { tenant } }); return cadastrosLido; },
    async loteErros(_tx, p) { chamadas.push({ fn: 'loteErros', p }); return loteErrosLido; },
    async copiar(_tx, p) { chamadas.push({ fn: 'copiar', p }); if (copiavel instanceof Error) throw copiavel; return copiavel; },
    async renomear(_tx, p) { chamadas.push({ fn: 'renomear', p }); return { id: p.credencial_id, nome: p.nome }; },
    async revogar(_tx, p) { chamadas.push({ fn: 'revogar', p }); return { id: p.credencial_id, revogada_em: AGORA }; },
    async reprocessar(_tx, p) { chamadas.push({ fn: 'reprocessar', p }); return { falhas: 2, pendentes: 3, pedido_em: new Date(AGORA) }; },
  };
  return { repo, chamadas, escritas: () => chamadas.filter((c) => c.fn !== 'ler') };
}

const ctx = (): ContextoPlataforma => ({
  sessao: { superadmin_id: 'a', sessao_id: 'b' }, tx: { consultar: async () => [] } as Transacao, request_id: 'req-1', agora: new Date(AGORA), auditar: async () => {},
});
const chamar = (plugin: PluginPlataforma, metodo: string, modelo: string, o: { corpo?: unknown; params?: Record<string, string> } = {}) => {
  const r = plugin.rotas.find((x) => x.metodo === metodo && x.caminho === modelo);
  if (!r) throw new Error(`sem rota ${metodo} ${modelo}`);
  const corpo = r.corpo ? r.corpo.parse(o.corpo) : undefined;
  return r.executar(ctx(), { corpo, params: { id: TENANT, ...o.params } } as never);
};
const C = CAMINHOS_INTEGRACAO_FDV_PLATAFORMA;
const LIGACOES = '/empresas/:id/integracao-fdv/ligacoes';
const ENTRADA = { conector_id: 'erp-1', chave: CHAVE, ambiente: 'teste' };

describe('plugin de plataforma da Integração FDV (T-0056)', () => {
  it('ADR 0013 seção 2: declara as 15 rotas com as ações ver, configurar e operar (T-0086: monitor, log, reprocessar e ligações; T-0145a: cadastros e erros do lote; T-0143: copiar a chave; T-0166: renomear e revogar)', () => {
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: dubleDoRepo(estado()).repo });
    expect(p.rotas.map((r) => `${r.metodo} ${r.caminho} ${r.acao} ${r.idempotencia ?? '-'}`).sort()).toEqual([
      `GET ${C.ler} plataforma.integracao_fdv.ver -`,
      `PUT ${C.credencial} plataforma.integracao_fdv.configurar -`,
      `POST ${C.testar} plataforma.integracao_fdv.ver opcional`,
      `PUT ${C.configuracao} plataforma.integracao_fdv.configurar opcional`,
      `POST ${C.cargaCompleta} plataforma.integracao_fdv.operar obrigatoria`,
      `POST ${C.retomar} plataforma.integracao_fdv.operar opcional`,
      `GET ${C.monitor} plataforma.integracao_fdv.ver -`,
      `GET ${C.log} plataforma.integracao_fdv.ver -`,
      `POST ${C.reprocessar} plataforma.integracao_fdv.operar obrigatoria`,
      `GET ${LIGACOES} plataforma.integracao_fdv.ver -`,
      `GET ${C.cadastros} plataforma.integracao_fdv.ver -`,
      `GET ${C.loteErros} plataforma.integracao_fdv.ver -`,
      `POST ${C.copiar} plataforma.integracao_fdv.configurar -`,
      `PUT ${C.nome} plataforma.integracao_fdv.configurar opcional`,
      `POST ${CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.revogar} plataforma.integracao_fdv.configurar opcional`,
    ].sort());
  });

  it('a chave mestra é validada na montagem (32 bytes) e o erro não cita o valor', () => {
    expect(() => criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: Buffer.alloc(31, 9) })).toThrow('32 bytes');
    expect(() => criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: null }).rotas).not.toThrow();
  });

  it('GET: devolve o portal_ler no formato IntegracaoFdvPlataforma, com a falha pela precedência do SDK e o sinal em ultimo_sinal', async () => {
    const lido = estado({ sinal: { ultimo_envio_em: AGORA, ultimo_aceito_em: AGORA, ultimo_http: 200, parado_por_versao: false, ultimo_codigo: 'credencial_invalida' } });
    lido.cadastros[0] = { ...lido.cadastros[0]!, pausada_motivo: 'credencial', pausada_em: AGORA, ultimo_envio_em: AGORA };
    const iProduto = ENTIDADES_ENVIO_FDV.indexOf('produto');
    lido.cadastros[iProduto] = { ...lido.cadastros[iProduto]!, ultimo_lote: { estado: 'falhou', erro_codigo: 'rede', em: AGORA } };
    const r = await chamar(criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: dubleDoRepo(lido).repo }), 'GET', C.ler);
    const corpo = r.corpo as { credencial_id: string; cadastros: { entidade: string; ligada: boolean; falha: unknown; lote_em_voo: boolean }[]; ultimo_sinal: unknown };
    expect(corpo).toMatchObject({ credencial_id: CRED, conector_id: 'erp-1', chave_prefixo: 'chave-do', ultimo_sinal: { ultimo_http: 200, ultimo_codigo: 'credencial_invalida' } });
    expect(corpo.cadastros[0]).toMatchObject({ entidade: 'filial', ligada: true, proxima_tentativa_em: '2026-11-23T10:30:00.000Z', falha: { motivo: 'credencial', acao: 'corrigir_credencial' }, lote_em_voo: false });
    expect(corpo.cadastros[iProduto]).toMatchObject({ entidade: 'produto', falha: { motivo: 'lote_falhou', acao: 'aguardar_retentativa' }, proxima_tentativa_em: null });
    expect(JSON.stringify(corpo)).not.toContain('politica_versao');
  });

  it('RF-INF-05: sem a chave mestra, o PUT /credencial é 503 CHAVE_INTEGRACAO_AUSENTE e nada é chamado; o GET segue', async () => {
    const d = dubleDoRepo(estado());
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: null, repo: d.repo });
    await expect(chamar(p, 'PUT', C.credencial, { corpo: ENTRADA })).rejects.toMatchObject({ status: 503, codigo: 'CHAVE_INTEGRACAO_AUSENTE' });
    expect(d.chamadas).toHaveLength(0);
    await expect(chamar(p, 'GET', C.ler)).resolves.toBeDefined();
  });

  it('RN-CORE-02: módulo não licenciado dá 422 em toda escrita e nada é gravado', async () => {
    const d = dubleDoRepo(estado({ modulo_licenciado: false }));
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo });
    const tentativas = [
      chamar(p, 'PUT', C.credencial, { corpo: ENTRADA }),
      chamar(p, 'POST', C.testar),
      chamar(p, 'PUT', C.configuracao, { corpo: { entidades_habilitadas: ['filial'], limite_registros_lote: 10 } }),
      chamar(p, 'POST', C.cargaCompleta, { params: { entidade: 'filial' } }),
      chamar(p, 'POST', C.retomar, { params: { entidade: 'filial' } }),
    ];
    for (const t of tentativas) await expect(t).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02', message: MSG_SEM_LICENCA, detalhes: { codigo: 'modulo_desligado' } });
    expect(d.escritas()).toHaveLength(0);
  });

  it('RF-INF-05: a primeira credencial dá 201, cifra com o AAD da empresa alvo, manda só o prefixo, nasce sem cadastros ligados e sem carga inicial', async () => {
    const d = dubleDoRepo(estado({}, false));
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, chaveVersao: 3, repo: d.repo });
    const r = await chamar(p, 'PUT', C.credencial, { corpo: ENTRADA });
    expect(r.status).toBe(201);
    const [w] = d.escritas();
    const par = w!.p as { anterior_id: null; chave_cifrada: Buffer; chave_prefixo: string; chave_mestra_versao: number; zerar_espelho: boolean; evento_carga_inicial: unknown; entidades: string[] };
    expect(par).toMatchObject({ anterior_id: null, chave_prefixo: 'chave-do', chave_mestra_versao: 3, zerar_espelho: false });
    expect(par.entidades).toEqual([]);
    expect(par.evento_carga_inicial).toBeNull();
    expect(decifrarCampo({ chave: MESTRA, tenantId: TENANT, cifrado: par.chave_cifrada }).toString('utf8')).toBe(CHAVE);
    expect(() => decifrarCampo({ chave: MESTRA, tenantId: '33333333-3333-4333-8333-333333333333', cifrado: par.chave_cifrada })).toThrow();
    expect(JSON.stringify(r)).not.toContain(CHAVE);
  });

  it('RF-INF-05: trocar só a chave dá 200, sem zerar o espelho nem pedir carga; outro conector zera e pede', async () => {
    const d = dubleDoRepo(estado());
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo });
    expect((await chamar(p, 'PUT', C.credencial, { corpo: ENTRADA })).status).toBe(200);
    expect(d.escritas()[0]!.p).toMatchObject({ anterior_id: CRED, zerar_espelho: false, evento_carga_inicial: null });
    expect((await chamar(p, 'PUT', C.credencial, { corpo: { ...ENTRADA, conector_id: 'outro' } })).status).toBe(200);
    expect(d.escritas()[1]!.p).toMatchObject({ anterior_id: CRED, zerar_espelho: true });
    // a troca copia a lista da ativa (lista explícita) e o evento chega ao repo
    expect(d.escritas()[1]!.p).toMatchObject({ entidades: ['filial', 'produto'], evento_carga_inicial: expect.anything() });
  });

  it('RF-INF-05: outro conector sem nenhum cadastro ligado zera o espelho e não publica evento', async () => {
    const d = dubleDoRepo(estado({}, true, []));
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo });
    await chamar(p, 'PUT', C.credencial, { corpo: { ...ENTRADA, ambiente: 'producao' } });
    expect(d.escritas()[0]!.p).toMatchObject({ zerar_espelho: true, evento_carga_inicial: null });
  });

  it('RF-INF-05: ligar um cadastro manda o evento ao repo; sem novas ligadas, sem evento', async () => {
    const d = dubleDoRepo(estado());
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo });
    await chamar(p, 'PUT', C.configuracao, { corpo: { entidades_habilitadas: ['filial', 'produto', 'preco'], limite_registros_lote: 10 } });
    await chamar(p, 'PUT', C.configuracao, { corpo: { entidades_habilitadas: ['filial'], limite_registros_lote: 10 } });
    expect(d.escritas()[0]!.p).toMatchObject({ evento_carga_inicial: expect.anything() });
    expect(d.escritas()[1]!.p).toMatchObject({ evento_carga_inicial: null });
  });

  it('RF-INF-05: o erro de validação da chave não devolve o valor (campo e mensagem fixa)', () => {
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: dubleDoRepo(estado()).repo });
    try {
      void chamar(p, 'PUT', C.credencial, { corpo: { ...ENTRADA, chave: 'curta com espaco' } });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('curta com espaco');
    }
  });

  it('RF-INF-05: testar responde 202 com pedido_em; sem credencial é 409', async () => {
    const d = dubleDoRepo(estado());
    const r = await chamar(criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo }), 'POST', C.testar);
    expect(r).toMatchObject({ status: 202, corpo: { aceito: true, pedido_em: AGORA } });
    await expect(chamar(criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: dubleDoRepo(estado({}, false)).repo }), 'POST', C.testar)).rejects.toMatchObject({ status: 409 });
  });

  it('RN-INF-02: a configuração é validada pelo domain antes da função (repetido e limite fora são recusados, a função não é chamada)', async () => {
    const d = dubleDoRepo(estado());
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo });
    expect(() => chamar(p, 'PUT', C.configuracao, { corpo: { entidades_habilitadas: ['filial', 'filial'], limite_registros_lote: 10 } })).toThrow();
    expect(() => chamar(p, 'PUT', C.configuracao, { corpo: { entidades_habilitadas: ['filial'], limite_registros_lote: 5001 } })).toThrow();
    expect(d.chamadas).toHaveLength(0);
    const r = await chamar(p, 'PUT', C.configuracao, { corpo: { entidades_habilitadas: ['filial'], limite_registros_lote: 10 } });
    expect(r.status).toBeUndefined();
    expect(d.escritas()[0]!.p).toMatchObject({ entidades: ['filial'], limite: 10, request_id: 'req-1', antes: estado().entidades_habilitadas });
  });

  it('RN-INF-02: carga completa recusa entidade desabilitada (422 RN-INF-02), lote em voo (409), sem credencial (409) e entidade desconhecida (400)', async () => {
    const mk = (e: EstadoPortal) => {
      const d = dubleDoRepo(e);
      return { d, p: criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo }) };
    };
    const a = mk(estado());
    await expect(chamar(a.p, 'POST', C.cargaCompleta, { params: { entidade: 'cliente' } })).rejects.toMatchObject({ status: 422, codigo: 'RN-INF-02', detalhes: { codigo: 'entidade_desabilitada' } });
    const emVoo = estado();
    emVoo.cadastros[0] = { ...emVoo.cadastros[0]!, lote_em_voo: true };
    const b = mk(emVoo);
    await expect(chamar(b.p, 'POST', C.cargaCompleta, { params: { entidade: 'filial' } })).rejects.toMatchObject({ status: 409 });
    const c = mk(estado({}, false));
    await expect(chamar(c.p, 'POST', C.cargaCompleta, { params: { entidade: 'filial' } })).rejects.toMatchObject({ status: 409, message: MENSAGEM_SEM_CREDENCIAL_FDV });
    await expect(chamar(a.p, 'POST', C.cargaCompleta, { params: { entidade: 'tabela_preco' } })).rejects.toMatchObject({ status: 400 });
    for (const x of [a, b, c]) expect(x.d.escritas()).toHaveLength(0);
  });

  it('RN-INF-02: carga completa de cadastro habilitado, sem lote em voo, responde 202 e chama a função', async () => {
    const d = dubleDoRepo(estado());
    const r = await chamar(criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo }), 'POST', C.cargaCompleta, { params: { entidade: 'produto' } });
    expect(r).toMatchObject({ status: 202, corpo: { aceito: true } });
    expect(d.escritas()).toEqual([{ fn: 'cargaCompleta', p: { tenant: TENANT, entidade: 'produto', request_id: 'req-1' } }]);
  });

  it('RN-INF-04: retomar sem pausa responde 200 { retomada: false } sem chamar a função; com pausa chama portal_retomar', async () => {
    const d = dubleDoRepo(estado());
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo });
    expect(await chamar(p, 'POST', C.retomar, { params: { entidade: 'filial' } })).toEqual({ corpo: { retomada: false } });
    expect(d.escritas()).toHaveLength(0);
    const pausada = estado();
    pausada.cadastros[0] = { ...pausada.cadastros[0]!, pausada_motivo: 'envelope' };
    const d2 = dubleDoRepo(pausada);
    const r = await chamar(criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d2.repo }), 'POST', C.retomar, { params: { entidade: 'filial' } });
    expect(r).toEqual({ corpo: { retomada: true } });
    expect(d2.escritas()).toHaveLength(1);
  });

  it('erros do banco sobem crus (o mapa 404/422/409 é do erroDaPlataforma da apps/api); ligada é derivada do SDK', async () => {
    const com = (e: unknown) => {
      const d = dubleDoRepo(estado());
      d.repo.cargaCompleta = async () => { throw e; };
      return criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo });
    };
    const erroPg = (code: string, message: string) => Object.assign(new Error(message), { code });
    const args = { params: { entidade: 'filial' } };
    for (const e of [erroPg('P0002', 'empresa não encontrada'), erroPg('23514', 'empresa fora de ativo'), erroPg('MXI03', 'o estado mudou; recarregue')]) {
      await expect(chamar(com(e), 'POST', C.cargaCompleta, args)).rejects.toBe(e);
    }
    const naoLido = dubleDoRepo(estado());
    const p0002 = erroPg('P0002', 'empresa não encontrada');
    naoLido.repo.ler = async () => { throw p0002; };
    await expect(chamar(criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: naoLido.repo }), 'GET', C.ler)).rejects.toBe(p0002);
  });

  it('o :id inválido é 400', async () => {
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: dubleDoRepo(estado()).repo });
    await expect(chamar(p, 'GET', C.ler, { params: { id: 'nao-uuid' } })).rejects.toMatchObject({ status: 400 });
  });

  describe('T-0086: Monitor, Log e Reprocessar', () => {
    const plugin = (lido = estado()) => {
      const d = dubleDoRepo(lido);
      return { d, p: criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo }) };
    };

    it('licença: sem o módulo, as três rotas dão 422 RN-CORE-02 e nada é lido nem gravado', async () => {
      const { d, p } = plugin(estado({ modulo_licenciado: false }));
      for (const t of [chamar(p, 'GET', C.monitor), chamar(p, 'GET', C.log, { params: { entidade: 'produto' } }), chamar(p, 'POST', C.reprocessar, { params: { entidade: 'produto' } })]) {
        await expect(t).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02', detalhes: { codigo: 'modulo_desligado' } });
      }
      expect(d.chamadas.map((c) => c.fn)).toEqual(['ler', 'ler', 'ler']);
    });

    it('tenant: as funções do portal recebem a empresa ALVO da rota (:id), e o :id inválido é 400 sem ler nada', async () => {
      const { d, p } = plugin();
      await chamar(p, 'GET', C.log, { params: { entidade: 'produto' } });
      await chamar(p, 'POST', C.reprocessar, { params: { entidade: 'produto' } });
      expect(d.chamadas.filter((c) => c.fn === 'log' || c.fn === 'reprocessar').map((c) => c.p.tenant)).toEqual([TENANT, TENANT]);
      for (const t of [chamar(p, 'GET', C.monitor, { params: { id: 'nao-e-uuid' } }), chamar(p, 'GET', C.log, { params: { id: 'x', entidade: 'produto' } })]) {
        await expect(t).rejects.toMatchObject({ status: 400 });
      }
      await expect(chamar(p, 'GET', C.log, { params: { entidade: 'titulo' } })).rejects.toMatchObject({ status: 400 });
    });

    it('perfil: Monitor e Log pedem `ver`, o Reprocessar pede `operar` com Idempotency-Key obrigatória', () => {
      const { p } = plugin();
      const r = (c: string) => p.rotas.find((x) => x.caminho === c)!;
      expect([r(C.monitor).acao, r(C.log).acao, r(C.reprocessar).acao]).toEqual(['plataforma.integracao_fdv.ver', 'plataforma.integracao_fdv.ver', 'plataforma.integracao_fdv.operar']);
      expect(r(C.reprocessar).idempotencia).toBe('obrigatoria');
    });

    it('Monitor: monta identificador, situação, versão e fila a partir dos insumos', async () => {
      const { p } = plugin();
      const r = await chamar(p, 'GET', C.monitor);
      expect(r.corpo).toMatchObject({ identificador: 'erp-1', situacao: 'em_dia', ultimo_sinal_em: AGORA, fila: { lotes: 1, linhas: 40 }, lido_em: AGORA });
    });

    it('ADR 0013: o Log do /config FALHA se trouxer nome, documento ou external_id, mesmo que o repositório os devolva', async () => {
      logBruto = {
        envios: [{ em: AGORA, estado: 'concluido_com_erros', registros: 2, com_erro: 2, origem: 'zerar' }],
        // um repositório mal feito (ou uma função do banco com defeito) que vaza o registro: o parse descarta
        erros: [
          { codigo: 'campo_invalido', campo: 'cnpj', quantidade: 2, registro_external_id: 'C000123', nome_curto: 'Mercado Silva LTDA', payload: { cnpj: '12345678000195', cpf: '12345678909' } },
        ] as never,
        total_erros: 2,
        pausada_motivo: null,
      };
      const { p } = plugin();
      const r = await chamar(p, 'GET', C.log, { params: { entidade: 'cliente' } });
      const texto = JSON.stringify(r.corpo);
      for (const proibido of ['Mercado Silva', '12345678000195', '12345678909', 'C000123', 'registro_external_id', 'nome_curto', 'payload']) expect(texto, proibido).not.toContain(proibido);
      expect(texto).not.toMatch(/\b\d{11}\b|\b\d{14}\b|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);
      expect(r.corpo).toMatchObject({
        entidade: 'cliente', total_erros: 2, motivo: 'erros_por_linha',
        erros: [{ codigo: 'campo_invalido', campo: 'cnpj', quantidade: 2 }],
        envios: [{ origem: 'zerar', situacao: 'com_erros', registros: 2, com_erro: 2 }],
      });
      logBruto = { envios: [], erros: [], total_erros: 0, pausada_motivo: null };
    });

    it('Log: a pausa do conector e o último lote definem o motivo (precedência do SDK)', async () => {
      logBruto = { envios: [{ em: AGORA, estado: 'falhou', registros: 1, com_erro: 0, origem: 'ciclo' }], erros: [], total_erros: 0, pausada_motivo: 'versao' };
      const { p } = plugin();
      expect((await chamar(p, 'GET', C.log, { params: { entidade: 'produto' } })).corpo).toMatchObject({ motivo: 'versao', envios: [{ situacao: 'falhou' }] });
      logBruto = { envios: [], erros: [], total_erros: 0, pausada_motivo: null };
    });

    it('Reprocessar: sem lote em voo chama a função e devolve as contagens; com lote em voo é 409 e nada é gravado; sem credencial é 409', async () => {
      const { d, p } = plugin();
      const r = await chamar(p, 'POST', C.reprocessar, { params: { entidade: 'produto' } });
      expect(r.corpo).toEqual({ entidade: 'produto', falhas: 2, pendentes: 3, pedido_em: AGORA });
      expect(d.escritas().map((c) => c.fn)).toEqual(['reprocessar']);

      const emVoo = estado();
      emVoo.cadastros = emVoo.cadastros.map((k) => (k.entidade === 'produto' ? { ...k, lote_em_voo: true } : k));
      const v = plugin(emVoo);
      await expect(chamar(v.p, 'POST', C.reprocessar, { params: { entidade: 'produto' } })).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });
      expect(v.d.escritas()).toHaveLength(0);

      const sem = plugin(estado({}, false));
      await expect(chamar(sem.p, 'POST', C.reprocessar, { params: { entidade: 'produto' } })).rejects.toMatchObject({ status: 409 });
      expect(sem.d.escritas()).toHaveLength(0);
    });
  });

  describe('T-0145a: tabela por cadastro e Ver erros do lote no /config (RN-INF-14)', () => {
    const plugin = (lido = estado()) => {
      const d = dubleDoRepo(lido);
      return { d, p: criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo }) };
    };
    const erroPg = (code: string, message: string) => Object.assign(new Error(message), { code });

    it('perfil: as duas rotas pedem a ação `ver` (a apps/api confere o perfil vigente antes) e não pedem Idempotency-Key', () => {
      const { p } = plugin();
      for (const c of [C.cadastros, C.loteErros]) {
        const r = p.rotas.find((x) => x.caminho === c)!;
        expect([r.metodo, r.acao, r.idempotencia]).toEqual(['GET', 'plataforma.integracao_fdv.ver', undefined]);
      }
    });

    it('licença: sem o módulo, as duas rotas dão 422 RN-CORE-02 e nada é lido além do estado', async () => {
      const { d, p } = plugin(estado({ modulo_licenciado: false }));
      for (const t of [chamar(p, 'GET', C.cadastros), chamar(p, 'GET', C.loteErros, { params: { lote: LOTE } })]) {
        await expect(t).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02', detalhes: { codigo: 'modulo_desligado' } });
      }
      expect(d.chamadas.map((c) => c.fn)).toEqual(['ler', 'ler']);
    });

    it('tenant: as funções recebem a empresa ALVO da rota; :id ou :lote inválido é 400 sem ler nada', async () => {
      const { d, p } = plugin();
      await chamar(p, 'GET', C.cadastros);
      await chamar(p, 'GET', C.loteErros, { params: { lote: LOTE } });
      expect(d.chamadas.filter((c) => c.fn === 'cadastros' || c.fn === 'loteErros').map((c) => c.p)).toEqual([{ tenant: TENANT }, { tenant: TENANT, lote: LOTE }]);
      const n = d.chamadas.length;
      await expect(chamar(p, 'GET', C.cadastros, { params: { id: 'nao-uuid' } })).rejects.toMatchObject({ status: 400 });
      await expect(chamar(p, 'GET', C.loteErros, { params: { id: 'nao-uuid', lote: LOTE } })).rejects.toMatchObject({ status: 400 });
      await expect(chamar(p, 'GET', C.loteErros, { params: { lote: 'nao-uuid' } })).rejects.toMatchObject({ status: 400, campos: { lote: 'UUID inválido' } });
      expect(d.chamadas).toHaveLength(n);
    });

    it('Cadastros: devolve o resumo da última carga pelo Zod do SDK, sem chave a mais', async () => {
      cadastrosLido = { ...cadastrosBruto(), chave_cifrada: 'segredo', external_id: 'C1' } as never;
      const { p } = plugin();
      const r = await chamar(p, 'GET', C.cadastros);
      cadastrosLido = cadastrosBruto();
      const corpo = r.corpo as { lido_em: string; cadastros: { entidade: string }[] };
      expect(corpo.lido_em).toBe(AGORA);
      expect(corpo.cadastros).toHaveLength(ENTIDADES_ENVIO_FDV.length);
      expect(corpo.cadastros.find((c) => c.entidade === 'produto')).toEqual({ entidade: 'produto', ultima_carga_em: AGORA, lotes: 3, registros: 1200, aceitos: 1180, com_erro: 20, enviando: false });
      expect(Object.keys(corpo).sort()).toEqual(['cadastros', 'lido_em']);
      expect(JSON.stringify(corpo)).not.toMatch(/segredo|external_id|chave_cifrada/);
    });

    it('EP1: o GET Cadastros traz o motivo da mesma entidade consultada na validação de licença', async () => {
      const lido = estado();
      lido.cadastros.find(c => c.entidade === 'filial')!.envio_parado_motivo = 'versao';
      const { p, d } = plugin(lido);
      const resposta = await chamar(p, 'GET', C.cadastros);
      const resumo = ResumoCadastrosFdv.parse(resposta.corpo);
      expect(resumo.cadastros.filter(c => c.envio_parado_motivo)).toMatchObject([{ entidade: 'filial', envio_parado_motivo: 'versao', com_erro: 0 }]);
      expect(d.chamadas.map(c => c.fn)).toEqual(['ler', 'cadastros']);
    });

    it('Ver erros: lote, total e erros pelo Zod do SDK; nome, valor de campo e payload que vazarem somem', async () => {
      loteErrosLido = {
        ...loteErrosBruto(),
        erros: [{ registro: '***9195', codigo: 'campo_invalido', campo: 'cnpj', nome_curto: 'Mercado Silva LTDA', payload: { cnpj: '12345678000195' }, valor: '12345678000195' } as never],
        total_erros: 1,
      };
      const { p } = plugin();
      const r = await chamar(p, 'GET', C.loteErros, { params: { lote: LOTE } });
      loteErrosLido = loteErrosBruto();
      expect(r.corpo).toEqual({ lote_id: LOTE, entidade: 'cliente', em: AGORA, registros: 40, com_erro: 2, total_erros: 1, erros: [{ registro: '***9195', codigo: 'campo_invalido', campo: 'cnpj' }] });
      expect(JSON.stringify(r.corpo)).not.toMatch(/Mercado Silva|12345678000195|payload|nome_curto/);
    });

    it('Ver erros: P0002 do banco (lote de outra empresa, excluído ou inexistente) é 404 em português, igual nos três casos', async () => {
      const { d, p } = plugin();
      d.repo.loteErros = async () => { throw erroPg('P0002', 'lote não encontrado'); };
      const e = await chamar(p, 'GET', C.loteErros, { params: { lote: LOTE } }).then(() => null, (x: unknown) => x);
      expect(e).toMatchObject({ status: 404, codigo: 'NAO_ENCONTRADO', message: 'Lote não encontrado' });
      expect(JSON.stringify(e)).not.toContain(LOTE);
    });

    it('Ver erros: erro que não é P0002 sobe cru (sessão MXS01 e demais)', async () => {
      const { d, p } = plugin();
      const x = erroPg('MXS01', 'sessão inválida');
      d.repo.loteErros = async () => { throw x; };
      await expect(chamar(p, 'GET', C.loteErros, { params: { lote: LOTE } })).rejects.toBe(x);
    });

    it('Log: repassa o id do lote e os aceitos (RN-INF-13) para o Ver erros e a coluna Linhas', async () => {
      logBruto = { envios: [{ id: LOTE, em: AGORA, estado: 'concluido_com_erros', registros: 50, aceitos: 45, com_erro: 5, origem: 'ciclo' }, { id: CRED, em: '2026-11-23T09:00:00.000Z', estado: 'enviando', registros: 10, aceitos: null, com_erro: 0, origem: 'ciclo' }], erros: [], total_erros: 0, pausada_motivo: null };
      const { p } = plugin();
      const r = await chamar(p, 'GET', C.log, { params: { entidade: 'produto' } });
      logBruto = { envios: [], erros: [], total_erros: 0, pausada_motivo: null };
      expect((r.corpo as { envios: unknown[] }).envios).toMatchObject([{ id: LOTE, aceitos: 45, registros: 50, com_erro: 5 }, { id: CRED, aceitos: null }]);
    });
  });

  describe('T-0131: Ligação ERP → Macuxi FDV no /config', () => {
    const plugin = (lido = estado()) => {
      const d = dubleDoRepo(lido);
      return { d, p: criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo }) };
    };

    it('RN-INF-13: devolve a saída no contrato, com a situação do Contato pelo SDK (em dia, atrasada e desativada)', async () => {
      const { p } = plugin();
      ligacoesLido = ligacoesBruto();
      expect((await chamar(p, 'GET', LIGACOES)).corpo).toEqual({
        saida: {
          contato: { conector_id: 'erp-1', ambiente: 'teste', chave_prefixo: 'chave-do', situacao: 'em_dia', ultimo_contato_em: AGORA },
          contadores: { enviados: 150, aceitos: 145 },
          envios: ligacoesLido.envios,
          envios_cortados: false,
        },
      });
      ligacoesLido = ligacoesBruto({ ultimo_contato_em: null });
      expect(((await chamar(p, 'GET', LIGACOES)).corpo as { saida: { contato: { situacao: string } } }).saida.contato.situacao).toBe('atrasado');
      ligacoesLido = ligacoesBruto({ credencial_ativa: false, conector_id: null, ambiente: null, chave_prefixo: null, habilitadas: 0, ultimo_contato_em: null });
      expect(((await chamar(p, 'GET', LIGACOES)).corpo as { saida: { contato: unknown } }).saida.contato).toEqual({ conector_id: null, ambiente: null, chave_prefixo: null, situacao: 'desativado', ultimo_contato_em: null });
    });

    it('perfil, tenant e licença: pede `ver`, lê a empresa ALVO, :id inválido é 400 e sem o módulo é 422 RN-CORE-02', async () => {
      ligacoesLido = ligacoesBruto();
      const { d, p } = plugin();
      expect(p.rotas.find((x) => x.caminho === LIGACOES)!.acao).toBe('plataforma.integracao_fdv.ver');
      await chamar(p, 'GET', LIGACOES);
      expect(d.chamadas.find((c) => c.fn === 'ligacoes')!.p.tenant).toBe(TENANT);
      await expect(chamar(p, 'GET', LIGACOES, { params: { id: 'x' } })).rejects.toMatchObject({ status: 400 });
      const sem = plugin(estado({ modulo_licenciado: false }));
      await expect(chamar(sem.p, 'GET', LIGACOES)).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02' });
      expect(sem.d.chamadas.map((c) => c.fn)).toEqual(['ler']);
    });
  });
});

describe('copiar a chave do FDV (T-0143, ADR 0024, RN-CORE-42)', () => {
  const COPIAR = C.copiar;
  const plugin = (d = dubleDoRepo(estado()), mestra: Buffer | null = MESTRA) => ({ d, p: criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: mestra, repo: d.repo }) });
  const original = copiavel;

  it('RN-CORE-42: declara confirmarSenha, sem Idempotency-Key, na ação configurar (o perfil Consulta cai na apps/api)', () => {
    const r = plugin().p.rotas.find((x) => x.caminho === COPIAR)!;
    expect(r).toMatchObject({ metodo: 'POST', acao: 'plataforma.integracao_fdv.configurar', confirmarSenha: true });
    expect(r.idempotencia).toBeUndefined();
    expect(r.corpo!.safeParse({ senha: 'x' }).success).toBe(false); // a senha já saiu do corpo antes daqui
  });

  it('critério 8: decifra a chave guardada, com o AAD da empresa alvo, igual à original, e audita pela função do banco', async () => {
    copiavel = original;
    const { d, p } = plugin();
    const r = await chamar(p, 'POST', COPIAR, { corpo: {} });
    expect(r.corpo).toEqual({ chave: CHAVE });
    expect(d.chamadas.find((c) => c.fn === 'copiar')!.p).toEqual({ tenant: TENANT, request_id: 'req-1' });
  });

  it('RN-CORE-42: cifrado nulo = 422 com "Troque uma vez para poder copiar depois."', async () => {
    copiavel = { credencial_id: CRED, chave_cifrada: null, chave_mestra_versao: 1 };
    await expect(chamar(plugin().p, 'POST', COPIAR, { corpo: {} })).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-42', message: 'Troque uma vez para poder copiar depois.' });
    copiavel = original;
  });

  it('ADR 0024 §2.5: sem chave mestra = 503 e o banco nem é chamado (nada auditado)', async () => {
    const { d, p } = plugin(dubleDoRepo(estado()), null);
    await expect(chamar(p, 'POST', COPIAR, { corpo: {} })).rejects.toMatchObject({ status: 503, codigo: 'CHAVE_INTEGRACAO_AUSENTE' });
    expect(d.chamadas).toHaveLength(0);
  });

  it('RN-CORE-02: módulo não licenciado = 422 e a função que audita não é chamada', async () => {
    const { d, p } = plugin(dubleDoRepo(estado({ modulo_licenciado: false })));
    await expect(chamar(p, 'POST', COPIAR, { corpo: {} })).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02', message: MSG_SEM_LICENCA });
    expect(d.chamadas.some((c) => c.fn === 'copiar')).toBe(false);
  });

  it('sem credencial ativa = 409 (MENSAGEM_SEM_CREDENCIAL_FDV) e nada é copiado nem auditado', async () => {
    const { d, p } = plugin(dubleDoRepo(estado({}, false)));
    await expect(chamar(p, 'POST', COPIAR, { corpo: {} })).rejects.toMatchObject({ status: 409, message: MENSAGEM_SEM_CREDENCIAL_FDV });
    expect(d.chamadas.some((c) => c.fn === 'copiar')).toBe(false);
  });

  it('erro do banco sobe cru (MXS13, MXI01) para o mapa da apps/api, sem ecoar a chave', async () => {
    copiavel = Object.assign(new Error('MXI01'), { code: 'MXI01' });
    await expect(chamar(plugin().p, 'POST', COPIAR, { corpo: {} })).rejects.toMatchObject({ code: 'MXI01' });
    copiavel = original;
  });

  it('cifrado de outra empresa (AAD errado) ou versão de chave desconhecida = 422 RN-CORE-42, sem a chave na mensagem', async () => {
    copiavel = { credencial_id: CRED, chave_cifrada: cifrarCampo({ chave: MESTRA, tenantId: '33333333-3333-4333-8333-333333333333', claro: CHAVE }), chave_mestra_versao: 1 };
    const e1 = await chamar(plugin().p, 'POST', COPIAR, { corpo: {} }).catch((e: unknown) => e);
    expect(e1).toMatchObject({ status: 422, codigo: 'RN-CORE-42' });
    copiavel = { ...original as CifradoCopiavel, chave_mestra_versao: 2 };
    const e2 = await chamar(plugin().p, 'POST', COPIAR, { corpo: {} }).catch((e: unknown) => e);
    expect(e2).toMatchObject({ status: 422, codigo: 'RN-CORE-42' });
    expect(JSON.stringify([e1, e2])).not.toContain(CHAVE);
    copiavel = original;
  });
});

describe('T-0166: nome, envio parado e Revogar do FDV', () => {
  const novo = (lido = estado()) => { const d = dubleDoRepo(lido); return { d, p: criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo }) }; };

  it('RN-INF-05: o GET devolve o nome da credencial (nulo sem credencial)', async () => {
    const lido = estado();
    lido.credencial = { ...lido.credencial!, nome: 'FDV da matriz' };
    const { p } = novo(lido);
    const corpo = (await chamar(p, 'GET', C.ler)).corpo as { nome: string | null };
    expect(corpo.nome).toBe('FDV da matriz');
    const sem = (await chamar(novo(estado({}, false)).p, 'GET', C.ler)).corpo as { nome: string | null };
    expect(sem.nome).toBeNull();
  });

  it('RN-INF-05: o PUT /credencial com nome define e renomeia na mesma transação; sem nome não renomeia', async () => {
    const { d, p } = novo();
    const r = await chamar(p, 'PUT', C.credencial, { corpo: { ...ENTRADA, nome: '  FDV da matriz  ' } });
    expect((r.corpo as { nome: string | null }).nome).toBe('FDV da matriz');
    expect(d.escritas().map((e) => e.fn)).toEqual(['definirCredencial', 'renomear']);
    const sem = novo();
    await chamar(sem.p, 'PUT', C.credencial, { corpo: ENTRADA });
    expect(sem.d.escritas().map((e) => e.fn)).toEqual(['definirCredencial']);
  });

  it('RN-INF-05: renomear tira os espaços das pontas, manda a credencial lida e devolve id e nome', async () => {
    const { d, p } = novo();
    const r = await chamar(p, 'PUT', C.nome, { corpo: { credencial_id: CRED, nome: '  FDV da matriz  ' } });
    expect(r.corpo).toEqual({ id: CRED, nome: 'FDV da matriz' });
    expect(d.escritas()).toEqual([{ fn: 'renomear', p: { tenant: TENANT, credencial_id: CRED, nome: 'FDV da matriz', request_id: 'req-1' } }]);
  });

  it('RN-INF-05: nome vazio, com mais de 80 caracteres ou com caractere de controle é recusado (Zod do SDK) antes do banco', async () => {
    const { d, p } = novo();
    for (const nome of ['   ', 'x'.repeat(81), 'a\nb']) {
      expect(() => chamar(p, 'PUT', C.nome, { corpo: { credencial_id: CRED, nome } })).toThrow();
    }
    expect(d.escritas()).toHaveLength(0);
  });

  it('RN-CORE-02: renomear sem licença do módulo é 422; sem credencial ativa é 409', async () => {
    const sem = novo(estado({ modulo_licenciado: false }));
    await expect(chamar(sem.p, 'PUT', C.nome, { corpo: { credencial_id: CRED, nome: 'A' } })).rejects.toMatchObject({ status: 422 });
    const semCred = novo(estado({}, false));
    await expect(chamar(semCred.p, 'PUT', C.nome, { corpo: { credencial_id: CRED, nome: 'A' } })).rejects.toMatchObject({ status: 409 });
    expect(sem.d.escritas().concat(semCred.d.escritas())).toHaveLength(0);
  });

  it('RN-INF-05: revogar chama o banco e vale MESMO sem a licença do módulo (medida de segurança)', async () => {
    const { d, p } = novo(estado({ modulo_licenciado: false }));
    const r = await chamar(p, 'POST', CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.revogar, { corpo: { credencial_id: CRED } });
    expect(r.corpo).toEqual({ id: CRED, revogada_em: AGORA });
    expect(d.escritas()).toEqual([{ fn: 'revogar', p: { tenant: TENANT, credencial_id: CRED, request_id: 'req-1' } }]);
  });

  it('RN-INF-05: revogar sem credencial ativa é 409 e nada é chamado no banco; corpo com campo a mais é recusado', async () => {
    const { d, p } = novo(estado({}, false));
    await expect(chamar(p, 'POST', CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.revogar, { corpo: { credencial_id: CRED } })).rejects.toMatchObject({ status: 409 });
    expect(d.escritas()).toHaveLength(0);
    expect(() => chamar(p, 'POST', CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.revogar, { corpo: { credencial_id: CRED, extra: 1 } })).toThrow();
  });
});

describe('v0.3.46 (I1): múltiplas saídas por empresa', () => {
  const CRED2 = '99999999-9999-4999-8999-999999999999';
  it('PUT /credencial com anterior_id: null cria nova saída sem derrubar a primeira; configurarCredencial usa credencial_id', async () => {
    const lido = estado({
      credenciais: [
        { id: CRED, conector_id: 'erp-1', ambiente: 'teste', chave_prefixo: 'chave-do', nome: 'Saída 1', criada_em: AGORA, ultimo_uso_em: null, entidades_habilitadas: ['filial'], limite_registros_lote: 1000 },
        { id: CRED2, conector_id: 'erp-2', ambiente: 'producao', chave_prefixo: 'chave-d2', nome: null, criada_em: AGORA, ultimo_uso_em: null, entidades_habilitadas: ['produto'], limite_registros_lote: 2000 },
      ],
    });
    const d = dubleDoRepo(lido);
    d.repo.configurarCredencial = async (_tx, p) => {
      d.chamadas.push({ fn: 'configurarCredencial', p });
      return lido;
    };
    d.repo.copiarPorId = async (_tx, p) => {
      d.chamadas.push({ fn: 'copiarPorId', p });
      return copiavel as CifradoCopiavel;
    };
    const p = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, repo: d.repo });

    const rCriar = await chamar(p, 'PUT', C.credencial, { corpo: { conector_id: 'erp-3', chave: CHAVE, ambiente: 'teste', anterior_id: null } });
    expect(rCriar.status).toBe(201);
    expect(d.escritas()[0]?.p).toMatchObject({ anterior_id: null, conector_id: 'erp-3' });

    await chamar(p, 'PUT', C.credencial, { corpo: { conector_id: 'erp-2', chave: CHAVE, ambiente: 'producao', anterior_id: CRED2 } });
    expect(d.escritas()[1]?.p).toMatchObject({ anterior_id: CRED2, conector_id: 'erp-2', entidades: ['produto'] });

    await chamar(p, 'PUT', C.configuracao, { corpo: { credencial_id: CRED2, entidades_habilitadas: ['produto', 'cliente'], limite_registros_lote: 500 } });
    expect(d.escritas()[2]).toMatchObject({ fn: 'configurarCredencial', p: { credencial_id: CRED2, antes: ['produto'], entidades: ['produto', 'cliente'], limite: 500 } });

    await chamar(p, 'POST', C.copiar, { corpo: { credencial_id: CRED2 } });
    expect(d.chamadas.at(-1)).toMatchObject({ fn: 'copiarPorId', p: { credencial_id: CRED2 } });
  });
});
