/**
 * Plugin de plataforma da Integração FDV contra o PostgreSQL real com a 0038 (T-0056, ADR 0013): cada chamada roda no
 * `comoConfigTx` do SDK (papel macuxierp_config + a sessão do superadmin) e executa a rota.
 * A chave do conector nunca pode aparecer em resposta, log, auditoria, evento nem erro. Sem Postgres o teste pula
 * (`bash db/scripts/pg-local.sh`; migrações em `MACUXI_DB_MIGRACOES`).
 */
import { randomUUID } from 'node:crypto';
import { ACOES_PLATAFORMA, CAMINHOS_INTEGRACAO_FDV_PLATAFORMA as C, ENTIDADES_ENVIO_FDV, decifrarCampo, ErroApi, permiteAcaoPlataforma, permiteRotaPlataforma, ResumoCadastrosFdv, ErrosLoteFdvPlataforma, type Transacao } from '@macuxierp/platform-sdk';
import { comoConfigTx, criarBancoEfemero, criarTenant, semearSessaoSuperadmin, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { lerLigacoes } from './ligacoes';
import { criarPluginPlataformaIntegracaoFdv, repositorioPortalSql } from './plataforma';
import { MSG_SEM_LICENCA } from '../contracts';
import { admSql, criarCredencial } from './apoio-conector-teste';
import { entidadesParaCargaInicial } from '../domain';

const MESTRA = Buffer.alloc(32, 11);
const CHAVE = 'chave-do-conector-portal-0123456789abcdef-NAO-VAZAR';
const CHAVE_2 = 'segunda-chave-do-conector-0123456789abcdef-NAO-VAZAR';
const CHAVE_3 = 'terceira-chave-do-conector-0123456789abcdef-NAO-VAZAR';
const ENTRADA = { conector_id: 'erp-portal', chave: CHAVE, ambiente: 'teste' };

describe.skipIf(!PG_DISPONIVEL)('plugin de plataforma da Integração FDV no PostgreSQL real (0038)', () => {
  let b: BancoEfemero;
  let sessao: string;
  let SA: string;
  let A: string;
  let B: string;
  let SEM: string;
  let SUSPENSA: string;
  const saidasDeLog: string[] = [];
  const respostas: string[] = [];
  const plugin = criarPluginPlataformaIntegracaoFdv({ chaveIntegracao: MESTRA, chaveVersao: 1 });

  const comPlataforma = <R>(s: string, fn: (tx: Transacao) => Promise<R>): Promise<R> => comoConfigTx(b.admin, s, fn);

  const chamar = async (metodo: string, caminho: string, e: { corpo?: unknown; params?: Record<string, string>; sessao?: string; superadminId?: string } = {}) => {
    const r = plugin.rotas.find((x) => x.metodo === metodo && x.caminho === caminho);
    if (!r) throw new Error(`rota ${metodo} ${caminho}`);
    try {
      const out = await comPlataforma(e.sessao ?? sessao, (tx) =>
        // hora-fixa-ok: o instante do contexto só alimenta a rota; o teste não o compara com instantes fixos
        r.executar({ sessao: { superadmin_id: e.superadminId ?? SA, sessao_id: e.sessao ?? sessao }, tx, request_id: randomUUID(), agora: new Date(), auditar: async () => {} }, {
          corpo: r.corpo ? r.corpo.parse(e.corpo) : undefined,
          params: e.params ?? {},
        } as never));
      respostas.push(JSON.stringify(out));
      return out;
    } catch (x) {
      if (x instanceof ErroApi) respostas.push(JSON.stringify({ status: x.status, codigo: x.codigo, message: x.message }));
      throw x;
    }
  };

  const credenciais = async (t: string) =>
    (await b.admin.query('SELECT id, conector_id, chave_cifrada, chave_prefixo, chave_mestra_versao, substituida_em FROM integracao_fdv.credencial WHERE tenant_id = $1 ORDER BY created_at, id', [t])).rows;

  beforeAll(async () => {
    b = await criarBancoEfemero();
    A = await criarTenant(b.admin, 'portal-ifdv-a', ['integracao-fdv']);
    B = await criarTenant(b.admin, 'portal-ifdv-b', ['integracao-fdv']);
    SEM = await criarTenant(b.admin, 'portal-ifdv-sem', []);
    SUSPENSA = await criarTenant(b.admin, 'portal-ifdv-susp', ['integracao-fdv']);
    await b.admin.query("UPDATE plataforma.tenant SET situacao = 'suspenso' WHERE id = $1", [SUSPENSA]);
    ({ superadmin_id: SA, sessao_id: sessao } = await semearSessaoSuperadmin(b.admin));
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void saidasDeLog.push(a.map(String).join(' ')));
  }, 120_000);
  afterAll(async () => {
    vi.restoreAllMocks();
    await b?.remover();
  });

  it('GET sem credencial: 10 cadastros desligados na ordem de carga, módulo licenciado, sem chave', async () => {
    const r = await chamar('GET', C.ler, { params: { id: A } });
    expect(r.corpo).toMatchObject({ empresa_id: A, modulo_licenciado: true, credencial_id: null, conector_id: null, limite_registros_lote: null, entidades_habilitadas: [], ultimo_sinal: null });
    const cad = (r.corpo as { cadastros: { entidade: string; ligada: boolean; falha: unknown; lote_em_voo: boolean }[] }).cadastros;
    expect(cad.map((c) => c.entidade)).toHaveLength(ENTIDADES_ENVIO_FDV.length);
    expect(cad.every((c) => !c.ligada && c.falha === null && !c.lote_em_voo)).toBe(true);
  });

  it('RF-INF-05: a primeira credencial dá 201 e a seguinte 200; cifra com a empresa alvo, audita com o superadmin e nada vaza a chave', async () => {
    const primeira = await chamar('PUT', C.credencial, { params: { id: A }, corpo: ENTRADA });
    expect(primeira.status).toBe(201);
    expect(primeira.corpo).toMatchObject({ conector_id: 'erp-portal', ambiente: 'teste', chave_prefixo: CHAVE.slice(0, 8), limite_registros_lote: 5000 });
    // a primeira credencial nasce sem cadastros ligados (R-20261123-150400): o operador liga um por um
    expect((primeira.corpo as { entidades_habilitadas: string[]; cadastros: { ligada: boolean }[] }).entidades_habilitadas).toEqual([]);
    expect((primeira.corpo as { cadastros: { ligada: boolean }[] }).cadastros.some((c) => c.ligada)).toBe(false);
    const segunda = await chamar('PUT', C.credencial, { params: { id: A }, corpo: { ...ENTRADA, chave: CHAVE_2 } });
    expect(segunda.status).toBe(200);

    const linhas = await credenciais(A);
    expect(linhas).toHaveLength(2);
    expect(linhas[0]!.substituida_em).not.toBeNull();
    expect(decifrarCampo({ chave: MESTRA, tenantId: A, cifrado: linhas[1]!.chave_cifrada }).toString('utf8')).toBe(CHAVE_2);
    expect(() => decifrarCampo({ chave: MESTRA, tenantId: B, cifrado: linhas[1]!.chave_cifrada })).toThrow();
    // salvar a credencial (primeira ou troca da chave) não pede carga inicial: ela sai ao ligar o cadastro
    const ev = (await b.admin.query("SELECT nome FROM plataforma.evento WHERE tenant_id = $1 AND nome LIKE 'integracao-fdv.%'", [A])).rows;
    expect(ev).toEqual([]);
    const aud = (await b.admin.query("SELECT acao, superadmin_id, usuario_id FROM plataforma.auditoria WHERE tenant_id = $1 AND acao LIKE 'integracao-fdv.%' ORDER BY created_at, id", [A])).rows;
    expect(aud.map((x) => x.acao)).toEqual(['integracao-fdv.credencial.criar', 'integracao-fdv.credencial.trocar']);
    expect(aud.every((x) => x.superadmin_id === SA && x.usuario_id === null)).toBe(true);

    const tudo = JSON.stringify([
      respostas, saidasDeLog,
      (await b.admin.query('SELECT to_jsonb(a)::text FROM plataforma.auditoria a WHERE tenant_id = $1', [A])).rows,
      (await b.admin.query('SELECT payload::text FROM plataforma.evento WHERE tenant_id = $1', [A])).rows,
    ]);
    for (const segredo of [CHAVE, CHAVE_2, MESTRA.toString('hex'), MESTRA.toString('base64'), linhas[1]!.chave_cifrada.toString('hex')]) expect(tudo).not.toContain(segredo);
  });

  it('o GET depois da troca mostra o prefixo e o conector; outro tenant não enxerga a credencial', async () => {
    const a = await chamar('GET', C.ler, { params: { id: A } });
    expect(a.corpo).toMatchObject({ conector_id: 'erp-portal', chave_prefixo: CHAVE_2.slice(0, 8) });
    const outro = await chamar('GET', C.ler, { params: { id: B } });
    expect(outro.corpo).toMatchObject({ credencial_id: null, conector_id: null });
    expect(await credenciais(B)).toHaveLength(0);
  });

  it('RF-INF-05: ligar um cadastro grava UM integracao-fdv.carga_inicial.solicitada@1, com as dependências; religar sem mudança não grava; a troca de chave copia a lista', async () => {
    const eventos = async () =>
      (await b.admin.query("SELECT payload FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'integracao-fdv.carga_inicial.solicitada@1' ORDER BY created_at, id", [A])).rows;
    expect(await eventos()).toEqual([]);
    const lig = await chamar('PUT', C.configuracao, { params: { id: A }, corpo: { entidades_habilitadas: ['preco'], limite_registros_lote: 5000 } });
    expect((lig.corpo as { entidades_habilitadas: string[] }).entidades_habilitadas).toEqual(['preco']);
    const ev = await eventos();
    expect(ev).toHaveLength(1);
    const ents = (ev[0]!.payload as { payload: { entidades: string[] } }).payload.entidades;
    expect(ents).toEqual(entidadesParaCargaInicial([], ['preco']));
    // religar sem mudança: nenhum evento novo
    await chamar('PUT', C.configuracao, { params: { id: A }, corpo: { entidades_habilitadas: ['preco'], limite_registros_lote: 5000 } });
    expect(await eventos()).toHaveLength(1);
    // troca de chave (mesmo conector e ambiente): copia a lista ligada
    const antes = (await chamar('GET', C.ler, { params: { id: A } })).corpo as { entidades_habilitadas: string[] };
    await chamar('PUT', C.credencial, { params: { id: A }, corpo: { ...ENTRADA, chave: CHAVE_3 } });
    const depois = (await chamar('GET', C.ler, { params: { id: A } })).corpo as { entidades_habilitadas: string[] };
    expect([...depois.entidades_habilitadas].sort()).toEqual([...antes.entidades_habilitadas].sort());
    expect(depois.entidades_habilitadas.length).toBeGreaterThan(0);
    expect(await eventos()).toHaveLength(1);
  });

  it('configuração, testar, carga completa e retomar: o ciclo do portal', async () => {
    const cfg = await chamar('PUT', C.configuracao, { params: { id: A }, corpo: { entidades_habilitadas: ['filial', 'produto'], limite_registros_lote: 250 } });
    expect(cfg.corpo).toMatchObject({ entidades_habilitadas: ['filial', 'produto'], limite_registros_lote: 250 });
    const lig = (cfg.corpo as { cadastros: { entidade: string; ligada: boolean }[] }).cadastros.filter((c) => c.ligada).map((c) => c.entidade);
    expect(lig).toEqual(['filial', 'produto']);
    const t = await chamar('POST', C.testar, { params: { id: A } });
    expect(t).toMatchObject({ status: 202, corpo: { aceito: true } });
    expect(Number.isNaN(Date.parse((t.corpo as { pedido_em: string }).pedido_em))).toBe(false);
    expect(await chamar('POST', C.cargaCompleta, { params: { id: A, entidade: 'produto' } })).toMatchObject({ status: 202, corpo: { aceito: true } });
    await expect(chamar('POST', C.cargaCompleta, { params: { id: A, entidade: 'cliente' } })).rejects.toMatchObject({ status: 422, codigo: 'RN-INF-02' });
    expect(await chamar('POST', C.retomar, { params: { id: A, entidade: 'produto' } })).toEqual({ corpo: { retomada: false } });
    // hora-fixa-ok: a pausa só precisa existir; nenhum instante dela é comparado
    await b.admin.query("UPDATE integracao_fdv.cursor_entidade SET pausada_motivo = 'envelope', pausada_em = now() WHERE tenant_id = $1 AND entidade = 'produto'", [A]);
    expect(await chamar('POST', C.retomar, { params: { id: A, entidade: 'produto' } })).toEqual({ corpo: { retomada: true } });
    const acoes = (await b.admin.query("SELECT acao FROM plataforma.auditoria WHERE tenant_id = $1 AND acao LIKE 'integracao-fdv.%'", [A])).rows.map((x) => x.acao);
    expect(acoes).toEqual(expect.arrayContaining(['integracao-fdv.configuracao.alterar', 'integracao-fdv.credencial.testar', 'integracao-fdv.entidade.carga_completa', 'integracao-fdv.entidade.retomar']));
  });

  it('RF-INF-05: configurar com p_antes velho (outra mudança no meio) dá MXI02, nada é gravado e nenhum evento sai', async () => {
    const ler = async () => (await chamar('GET', C.ler, { params: { id: A } })).corpo as { entidades_habilitadas: string[]; limite_registros_lote: number };
    const eventos = async () => (await b.admin.query("SELECT 1 FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'integracao-fdv.carga_inicial.solicitada@1'", [A])).rowCount;
    const velho = (await ler()).entidades_habilitadas;
    await chamar('PUT', C.configuracao, { params: { id: A }, corpo: { entidades_habilitadas: [...velho, 'estoque'], limite_registros_lote: 300 } });
    const atual = await ler();
    const nEventos = await eventos();
    const erro = await comPlataforma(sessao, (tx) =>
      repositorioPortalSql.configurar(tx, {
        tenant: A, entidades: ['filial', 'cliente'], limite: 100, antes: velho, request_id: randomUUID(),
        evento_carga_inicial: { entidades: ['cliente'] },
      }),
      ).then(() => null, (e: unknown) => e as { code?: string });
    expect(erro?.code).toBe('MXI02');
    expect(await ler()).toEqual(atual);
    expect(await eventos()).toBe(nEventos);
  });

  it('sessão inválida: a função recusa e nada é gravado', async () => {
    const antes = await credenciais(B);
    await expect(chamar('GET', C.ler, { params: { id: A }, sessao: randomUUID() })).rejects.toThrow();
    await expect(chamar('PUT', C.credencial, { params: { id: B }, corpo: ENTRADA, sessao: randomUUID() })).rejects.toThrow();
    expect(await credenciais(B)).toEqual(antes);
  });

  it('RN-CORE-02: empresa sem o módulo licenciado dá 422 na escrita e nada é gravado; o GET mostra modulo_licenciado falso', async () => {
    expect((await chamar('GET', C.ler, { params: { id: SEM } })).corpo).toMatchObject({ modulo_licenciado: false });
    await expect(chamar('PUT', C.credencial, { params: { id: SEM }, corpo: ENTRADA })).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02', message: MSG_SEM_LICENCA });
    await expect(chamar('PUT', C.configuracao, { params: { id: SEM }, corpo: { entidades_habilitadas: ['filial'], limite_registros_lote: 1 } })).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02' });
    expect(await credenciais(SEM)).toHaveLength(0);
  });

  it('empresa suspensa: recusa com 23514 (0038) ou MXI04 empresa_inativa (0039); o erro sobe cru (a apps/api mapeia para 422)', async () => {
    const erro = await chamar('PUT', C.credencial, { params: { id: SUSPENSA }, corpo: ENTRADA }).then(
      () => null,
      (e: unknown) => e as { code?: string; detail?: string },
    );
    expect(erro).not.toBeNull();
    expect(
      erro?.code === '23514' || (erro?.code === 'MXI04' && erro?.detail === 'empresa_inativa'),
      `código inesperado: ${erro?.code} / ${erro?.detail}`,
    ).toBe(true);
    expect(await credenciais(SUSPENSA)).toHaveLength(0);
  });

  it('empresa inexistente: P0002 sobe cru, no GET e nas escritas (a apps/api mapeia para 404)', async () => {
    const nenhuma = randomUUID();
    await expect(chamar('GET', C.ler, { params: { id: nenhuma } })).rejects.toMatchObject({ code: 'P0002' });
    await expect(chamar('PUT', C.credencial, { params: { id: nenhuma }, corpo: ENTRADA })).rejects.toMatchObject({ code: 'P0002' });
    await expect(chamar('POST', C.testar, { params: { id: nenhuma } })).rejects.toMatchObject({ code: 'P0002' });
  });

  it('RN-INF-13 (T-0131): a Ligação do /config tem paridade com o GET /v1/integracao-fdv/ligacoes do BKO, sem chave nem dado pessoal; empresa sem o módulo é 422 e inexistente P0002', async () => {
    const LIG = '/empresas/:id/integracao-fdv/ligacoes';
    const adm = admSql(b);
    const T = await criarTenant(b.admin, 'portal-ifdv-lig', ['integracao-fdv']);
    // hora-fixa-ok: referência só para os lotes; a comparação é entre as duas leituras no mesmo relógio
    const agora = new Date();
    const vazio = await chamar('GET', LIG, { params: { id: T } });
    expect(vazio.corpo).toMatchObject({ saida: { contato: { situacao: 'desativado', conector_id: null }, contadores: { enviados: 0, aceitos: 0 }, envios: [], envios_cortados: false } });

    const cred = await criarCredencial(b.admin, T, { entidades: ['produto'] });
    await adm('INSERT INTO integracao_fdv.sinal (tenant_id, ultimo_envio_em, ultimo_aceito_em, ultimo_http) VALUES ($1, $2, $2, 200)', [T, agora]);
    const lotes: [string, boolean, object][] = [
      ['concluido', false, { registros: 100, hub: { recebidas: 100, com_erro: 0 } }],
      ['concluido_com_erros', false, { registros: 50, hub: { recebidas: 50, com_erro: 5 } }],
      ['enviando', false, { registros: 20 }],
      ['aceito', false, { registros: 10, hub: { recebidas: 10 } }],
      ['concluido', true, { registros: 100, hub: { recebidas: 100, com_erro: 0 } }],
      ['falhou', false, { registros: 99 }],
      ['montado', false, { registros: 7 }],
    ];
    for (const [i, [estado, repetido, contagens]] of lotes.entries()) {
      const emVoo = ['montado', 'enviando', 'aceito'].includes(estado);
      await adm(
        `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, repetido, enviado_em, contagens, created_at, corpo, hub_lote_id, concluido_em, ultimo_erro_codigo)
         VALUES ($1, $2, $3, 'delta', $4, $5, $6, $7, $8::jsonb, $9, $10::jsonb, $11, $12, $13)`,
        [
          T, ({ enviando: 'cliente', aceito: 'filial', montado: 'vendedor' } as Record<string, string>)[estado] ?? 'produto', cred, String(i).repeat(64), estado, repetido, agora,
          JSON.stringify(contagens), new Date(agora.getTime() - (10 - i) * 1000), emVoo ? '{}' : null,
          ['aceito', 'concluido', 'concluido_com_erros'].includes(estado) ? randomUUID() : null, emVoo ? null : agora, estado === 'falhou' ? 'rede' : null,
        ],
      );
    }
    const portal = await chamar('GET', LIG, { params: { id: T } });
    // hora-fixa-ok: o relógio só alimenta a situação do Contato, comparada entre as duas leituras
    const bko = await lerLigacoes({ consultar: async (sql: string, p?: readonly unknown[]) => (await b.admin.query(sql, p as unknown[])).rows } as Transacao, T, new Date());
    expect(portal.corpo).toEqual(bko);
    expect((portal.corpo as { saida: { contadores: unknown } }).saida.contadores).toEqual({ enviados: 180, aceitos: 155 });
    expect((portal.corpo as { saida: { contato: { situacao: string } } }).saida.contato.situacao).toBe('em_dia');
    expect(JSON.stringify(portal.corpo)).not.toMatch(/chave_cifrada|external_id|corpo/);
    expect((await chamar('GET', LIG, { params: { id: B } })).corpo).toMatchObject({ saida: { contadores: { enviados: 0, aceitos: 0 } } });

    await expect(chamar('GET', LIG, { params: { id: SEM } })).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02' });
    await expect(chamar('GET', LIG, { params: { id: randomUUID() } })).rejects.toMatchObject({ code: 'P0002' });
    await expect(chamar('GET', LIG, { params: { id: T }, sessao: randomUUID() })).rejects.toMatchObject({ code: 'MXS01' });
  });

  describe('T-0145a: tabela por cadastro, log com id e aceitos e Ver erros do lote (0103; RN-INF-13, RN-INF-14)', () => {
    const BASE = new Date('2026-11-30T15:00:00.000Z');
    const antes = (min: number, seg = 0) => new Date(BASE.getTime() - min * 60_000 - seg * 1000);
    const hex64 = () => randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    let T: string;
    let OUTRA: string;
    let credT: string;
    let credOutra: string;
    let loteFilial: string;
    let loteOutra: string;
    let loteApagado: string;
    let loteL1: string;

    async function lote(t: string, cred: string, entidade: string, estado: string, o: { em?: Date; repetido?: boolean; contagens?: object; apagado?: boolean } = {}): Promise<string> {
      const adm = admSql(b);
      const emVoo = ['montado', 'enviando', 'aceito'].includes(estado);
      const em = o.em ?? BASE;
      const [l] = await adm(
        `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, repetido, enviado_em, contagens, created_at, corpo, hub_lote_id, concluido_em, ultimo_erro_codigo, deleted_at)
         VALUES ($1, $2, $3, 'delta', $4, $5, $6, $7, $8::jsonb, $7, $9::jsonb, $10, $11, $12, $13) RETURNING id`,
        [
          t, entidade, cred, hex64(), estado, o.repetido ?? false, em, JSON.stringify(o.contagens ?? {}), emVoo ? '{}' : null,
          ['aceito', 'concluido', 'concluido_com_erros'].includes(estado) ? randomUUID() : null, emVoo ? null : em, estado === 'falhou' ? 'rede' : null, o.apagado ? em : null,
        ],
      );
      return l!.id as string;
    }
    const erro = (t: string, l: string, indice: number, entidade: string, registro: string | null, codigo: string, campo: string | null, apagado = false) =>
      admSql(b)(
        `INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo, deleted_at) VALUES ($1, $2, $3, 'hub', $4, $5, $6, $7, $8)`,
        [t, l, indice, entidade, registro, codigo, campo, apagado ? BASE : null],
      );

    beforeAll(async () => {
      T = await criarTenant(b.admin, 'portal-ifdv-cad', ['integracao-fdv']);
      OUTRA = await criarTenant(b.admin, 'portal-ifdv-cad-outra', ['integracao-fdv']);
      credT = await criarCredencial(b.admin, T, { entidades: ['produto', 'cliente', 'filial'] });
      credOutra = await criarCredencial(b.admin, OUTRA, { entidades: ['produto', 'filial'] });
      // produto: a carga = lotes até 10 min antes do mais recente (a borda de 10 min entra; 10 min e 1 s não)
      loteL1 = await lote(T, credT, 'produto', 'concluido', { em: BASE, contagens: { registros: 100, hub: { recebidas: 100, com_erro: 0 } } });
      await lote(T, credT, 'produto', 'concluido_com_erros', { em: antes(5), contagens: { registros: 50, hub: { recebidas: 50, com_erro: 5 } } });
      await lote(T, credT, 'produto', 'concluido', { em: antes(10), contagens: { registros: 30, hub: { recebidas: 30, com_erro: 0 } } });
      await lote(T, credT, 'produto', 'concluido', { em: antes(10, 1), contagens: { registros: 999, hub: { recebidas: 999, com_erro: 0 } } });
      await lote(T, credT, 'produto', 'concluido', { em: BASE, repetido: true, contagens: { registros: 777, hub: { recebidas: 777, com_erro: 0 } } });
      await lote(T, credT, 'produto', 'falhou', { em: BASE, contagens: { registros: 555 } });
      await lote(T, credT, 'cliente', 'enviando', { em: antes(1), contagens: { registros: 20 } });
      await lote(OUTRA, credOutra, 'produto', 'concluido', { em: BASE, contagens: { registros: 4242, hub: { recebidas: 4242, com_erro: 0 } } });
      // lote com erros por linha (filial)
      loteFilial = await lote(T, credT, 'filial', 'concluido_com_erros', { em: antes(3), contagens: { registros: 8, hub: { recebidas: 8, com_erro: 6 } } });
      await erro(T, loteFilial, 0, 'filial', '12345678000195', 'campo_invalido', 'cnpj');
      await erro(T, loteFilial, 1, 'filial', '123.456.789-09', 'campo_invalido', 'cpf');
      await erro(T, loteFilial, 2, 'filial', 'F-001', 'campo_invalido', null);
      await erro(T, loteFilial, 3, 'filial', '9999999999', 'referencia_ausente', 'filial_id');
      await erro(T, loteFilial, 4, 'filial', '98765432000100', 'campo_invalido', 'cnpj', true);
      await erro(T, loteFilial, 5, 'filial', '1234567890', 'campo_invalido', 'cpf');
      await erro(T, loteFilial, 6, 'filial', 'P-0001', 'referencia_ausente', 'produto_id');
      loteOutra = await lote(OUTRA, credOutra, 'filial', 'concluido_com_erros', { em: antes(3), contagens: { registros: 2, hub: { recebidas: 2, com_erro: 1 } } });
      await erro(OUTRA, loteOutra, 0, 'filial', '11222333000181', 'campo_invalido', 'cnpj');
      loteApagado = await lote(T, credT, 'filial', 'concluido_com_erros', { em: antes(40), apagado: true, contagens: { registros: 1, hub: { recebidas: 1, com_erro: 1 } } });
      await erro(T, loteApagado, 0, 'filial', 'APAGADO', 'campo_invalido', null);
    }, 60_000);

    it('RN-INF-14: Cadastros traz uma linha por cadastro da F2, na ordem de carga, pelo contrato do SDK', async () => {
      const r = await chamar('GET', C.cadastros, { params: { id: T } });
      const corpo = ResumoCadastrosFdv.parse(r.corpo);
      expect(Object.keys(r.corpo as object).sort()).toEqual(['cadastros', 'lido_em']);
      expect(corpo.cadastros.map((c) => c.entidade)).toEqual([...ENTIDADES_ENVIO_FDV]);
      for (const c of corpo.cadastros) {
        const chaves = ['aceitos', 'com_erro', 'entidade', 'enviando', 'lotes', 'registros', 'ultima_carga_em'];
        if (c.envio_parado_motivo) chaves.push('envio_parado_motivo');
        expect(Object.keys(c).sort()).toEqual(chaves.sort());
      }
    });

    it('RN-INF-14 e RN-INF-13: a última carga soma os lotes até 10 min antes do último (sem repetido, falhou nem o de 10 min e 1 s), com aceitos = recebidas - com_erro', async () => {
      const { cadastros } = ResumoCadastrosFdv.parse((await chamar('GET', C.cadastros, { params: { id: T } })).corpo);
      expect(cadastros.find((c) => c.entidade === 'produto')).toMatchObject({ entidade: 'produto', ultima_carga_em: BASE.toISOString(), lotes: 3, registros: 180, aceitos: 175, com_erro: 0, enviando: false }); // 0109 (EP1): com_erro = erros por linha ABERTOS (não o hub.com_erro da carga)
      expect(cadastros.find((c) => c.entidade === 'cliente')).toMatchObject({ lotes: 1, registros: 20, aceitos: 0, com_erro: 0, enviando: true, ultima_carga_em: antes(1).toISOString() });
      expect(cadastros.find((c) => c.entidade === 'preco')).toEqual({ entidade: 'preco', ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0, com_erro: 0, enviando: false });
    });

    it('RN-INF-14 (0109, EP1): com_erro do cadastro = erros por linha abertos de qualquer lote, o mesmo total_erros do Visualizar log', async () => {
      const { cadastros } = ResumoCadastrosFdv.parse((await chamar('GET', C.cadastros, { params: { id: T } })).corpo);
      const filial = cadastros.find((c) => c.entidade === 'filial')!;
      expect(filial.com_erro).toBeGreaterThan(0);
      const log = (await chamar('GET', C.log, { params: { id: T, entidade: 'filial' } })).corpo as { total_erros: number };
      expect(filial.com_erro).toBe(log.total_erros);
    });

    it('multi-tenant: Cadastros de uma empresa nunca soma lote de outra', async () => {
      const { cadastros } = ResumoCadastrosFdv.parse((await chamar('GET', C.cadastros, { params: { id: OUTRA } })).corpo);
      expect(cadastros.find((c) => c.entidade === 'produto')).toMatchObject({ lotes: 1, registros: 4242, aceitos: 4242 });
      expect(cadastros.find((c) => c.entidade === 'cliente')).toMatchObject({ lotes: 0, enviando: false });
    });

    it('RN-CORE-02, empresa e sessão: sem o módulo 422; empresa inexistente P0002; sessão inválida MXS01 (as duas rotas)', async () => {
      await expect(chamar('GET', C.cadastros, { params: { id: SEM } })).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02', message: MSG_SEM_LICENCA });
      await expect(chamar('GET', C.loteErros, { params: { id: SEM, lote: loteFilial } })).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02', message: MSG_SEM_LICENCA });
      await expect(chamar('GET', C.cadastros, { params: { id: randomUUID() } })).rejects.toMatchObject({ code: 'P0002' });
      await expect(chamar('GET', C.loteErros, { params: { id: randomUUID(), lote: loteFilial } })).rejects.toMatchObject({ code: 'P0002' });
      await expect(chamar('GET', C.cadastros, { params: { id: T }, sessao: randomUUID() })).rejects.toMatchObject({ code: 'MXS01' });
      await expect(chamar('GET', C.loteErros, { params: { id: T, lote: loteFilial }, sessao: randomUUID() })).rejects.toMatchObject({ code: 'MXS01' });
    });

    it('perfil: as duas rotas pedem `plataforma.integracao_fdv.ver`, que o Analista (consulta_equipe) agora VÊ no padrão (RN-CORE-55)', () => {
      for (const caminho of [C.cadastros, C.loteErros]) {
        const rota = plugin.rotas.find((x) => x.caminho === caminho)!;
        expect(rota.acao).toBe('plataforma.integracao_fdv.ver');
        expect(ACOES_PLATAFORMA).toContain(rota.acao);
        for (const perfil of ['superadmin', 'administrador', 'consulta_equipe'] as const) expect(permiteAcaoPlataforma(perfil, rota.acao), perfil).toBe(true);
      }
    });

    it('RN-CORE-55/IN3: o Analista vê e testa a conexão, mas não configura, opera, renomeia, revoga ou copia a chave', async () => {
      const lista = plugin.rotas;
      const ver = lista.filter((x) => x.acao === 'plataforma.integracao_fdv.ver');
      const escrita = lista.filter((x) => x.acao === 'plataforma.integracao_fdv.configurar' || x.acao === 'plataforma.integracao_fdv.operar');
      expect(ver).toContainEqual(expect.objectContaining({ metodo: 'POST', caminho: C.testar }));
      expect(escrita.map((x) => x.caminho)).toEqual(expect.arrayContaining([C.credencial, C.configuracao, C.cargaCompleta, C.retomar, C.copiar, C.nome, C.revogar, C.reprocessar]));
      for (const r of ver) expect(permiteRotaPlataforma('consulta_equipe', r), r.caminho).toBe(true);
      for (const r of escrita) expect(permiteRotaPlataforma('consulta_equipe', r), r.caminho).toBe(false);
      for (const r of [...ver, ...escrita]) {
        expect(permiteRotaPlataforma('administrador', r), r.caminho).toBe(true);
        expect(permiteRotaPlataforma('superadmin', r), r.caminho).toBe(true);
      }

      const analista = await semearSessaoSuperadmin(b.admin);
      await b.admin.query("UPDATE plataforma.superadmin SET perfil = 'consulta_equipe' WHERE id = $1", [analista.superadmin_id]);
      const identidade = { sessao: analista.sessao_id, superadminId: analista.superadmin_id };
      await expect(chamar('POST', C.testar, { ...identidade, params: { id: T } }))
        .resolves.toMatchObject({ status: 202, corpo: { aceito: true } });
      await expect(chamar('PUT', C.nome, { ...identidade, params: { id: T }, corpo: { credencial_id: credT, nome: 'Nome fictício' } }))
        .rejects.toMatchObject({ code: 'MXS13' });
    });

    it('RN-INF-14: Ver erros mostra o código do registro com o documento mascarado (9 ou mais dígitos = *** + 4 últimos; código curto legível), sem o apagado', async () => {
      const r = await chamar('GET', C.loteErros, { params: { id: T, lote: loteFilial } });
      const corpo = ErrosLoteFdvPlataforma.parse(r.corpo);
      expect(Object.keys(r.corpo as object).sort()).toEqual(['com_erro', 'em', 'entidade', 'erros', 'lote_id', 'registros', 'total_erros']);
      expect(corpo).toMatchObject({ lote_id: loteFilial, entidade: 'filial', em: antes(3).toISOString(), registros: 8, com_erro: 6, total_erros: 6 });
      expect(corpo.erros).toEqual([
        { registro: '***0195', codigo: 'campo_invalido', campo: 'cnpj' },
        { registro: '***8909', codigo: 'campo_invalido', campo: 'cpf' },
        { registro: 'F-001', codigo: 'campo_invalido', campo: null },
        { registro: '***9999', codigo: 'referencia_ausente', campo: 'filial_id' },
        { registro: '***7890', codigo: 'campo_invalido', campo: 'cpf' },
        { registro: 'P-0001', codigo: 'referencia_ausente', campo: 'produto_id' },
      ]);
      for (const erroItem of corpo.erros) expect(Object.keys(erroItem).sort()).toEqual(['campo', 'codigo', 'registro']);
      const texto = JSON.stringify(r.corpo);
      for (const proibido of ['12345678000195', '123.456.789-09', '98765432000100', '1234567890', '9999999999', 'APAGADO', 'payload', 'nome']) expect(texto, proibido).not.toContain(proibido);
    });

    it('multi-tenant: o lote de outra empresa, o apagado e o inexistente dão o mesmo 404 em português (não vaza existência)', async () => {
      const tentativas = [loteOutra, loteApagado, randomUUID()];
      const respostasErro = [];
      for (const l of tentativas) {
        const e = await chamar('GET', C.loteErros, { params: { id: T, lote: l } }).then(() => null, (x: unknown) => x as ErroApi);
        expect(e, l).toBeInstanceOf(ErroApi);
        expect(e).toMatchObject({ status: 404, codigo: 'NAO_ENCONTRADO', message: 'Lote não encontrado' });
        respostasErro.push(JSON.stringify({ status: e!.status, codigo: e!.codigo, message: e!.message }));
      }
      expect(new Set(respostasErro).size).toBe(1);
      // e a empresa dona enxerga o seu (a trava é do :id, não do lote)
      expect((await chamar('GET', C.loteErros, { params: { id: OUTRA, lote: loteOutra } })).corpo).toMatchObject({ lote_id: loteOutra, total_erros: 1, erros: [{ registro: '***0181', codigo: 'campo_invalido', campo: 'cnpj' }] });
    });

    it('RN-INF-13: o Log traz o id do lote e os aceitos (recebidas - com_erro), sem o código do registro', async () => {
      const r = await chamar('GET', C.log, { params: { id: T, entidade: 'produto' } });
      const envios = (r.corpo as { envios: { id?: string; aceitos?: number | null; registros: number; situacao: string }[] }).envios;
      const l1 = envios.find((e) => e.id === loteL1);
      expect(l1).toMatchObject({ aceitos: 100, registros: 100, situacao: 'concluido' });
      expect(envios.every((e) => typeof e.id === 'string')).toBe(true);
      const filial = await chamar('GET', C.log, { params: { id: T, entidade: 'filial' } });
      expect((filial.corpo as { envios: unknown[] }).envios).toMatchObject([{ id: loteFilial, aceitos: 2, registros: 8, com_erro: 6 }]);
      expect(JSON.stringify(filial.corpo)).not.toMatch(/registro_external_id|\*\*\*0195|12345678000195|F-001/);
    });

    it('privilégios: as três funções só têm EXECUTE para o macuxierp_config (nada para PUBLIC)', async () => {
      const r = await admSql(b)(
        `SELECT p.proname, p.proacl::text AS acl FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'integracao_fdv' AND p.proname IN ('portal_cadastros', 'portal_log', 'portal_lote_erros') ORDER BY p.proname`,
      );
      expect(r.map((x) => x.proname)).toEqual(['portal_cadastros', 'portal_log', 'portal_lote_erros']);
      for (const x of r) {
        expect(x.acl, x.proname).toContain('macuxierp_config=X');
        expect(x.acl, x.proname).not.toMatch(/[{,]=X/); // PUBLIC (grantee vazio)
      }
    });
  });
});
