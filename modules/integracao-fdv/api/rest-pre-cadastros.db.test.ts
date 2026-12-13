/**
 * Testes de integração em PostgreSQL real (`macuxierp_app`, RLS ativo, migração 0122) do recurso REST
 * `/v1/pre-cadastros` (T-0168 Fase 3D, ADR 0027 §§2–7).
 *
 * Cobre:
 * - `GET /v1/pre-cadastros`: paginação delta por cursor `(updated_at, id)`, `alterado_desde`, `incluir_inativos`,
 *   `limite`, filtro por `status`, índice `cliente_recebido_delta_idx` (0122) e isolamento RLS entre tenants;
 * - `GET /v1/pre-cadastros/:id`: UUID e `ext:<external_id>` (RN-INF-24, sem fallback silencioso), 400 e 404;
 * - `POST /v1/pre-cadastros`: criação validada (CPF, CNPJ numérico/alfanumérico, RN-CAD-01), `Idempotency-Key`
 *   obrigatória (`IdempotenciaPg`, RN-INF-17), idempotência natural por `external_id` (`201`/`200`), conflito `409`;
 * - `PATCH /v1/pre-cadastros/:id`: aprovação (`aprovado`/`vinculado` + `cliente_id`, zera `payload`), recusa
 *   (`recusado`/`rejeitado` + `motivo`/`erros`, preserva `payload`), *thin event* `cadastros.pre_cadastro.decidido@1`
 *   na outbox (RN-INF-23), transições inválidas `409`;
 * - `DELETE /v1/pre-cadastros/:id`: exclusão lógica (`deleted_at`, nunca exclusão física, RN-INF-18), `200` e `204`;
 * - Autorização RN-INF-16: `403 EMPRESA_INATIVA`, `403 MODULO_INATIVO`, `403 ESCOPO_INSUFICIENTE`, sem `/lotes`;
 * - Zero regressão na integração legada Hub FDV (`GET /clientes-recebidos` do BKO continua lendo normalmente).
 */
import {
  allowParaRecursoRest,
  auditar,
  autorizarAcessoApiRest,
  CABECALHO_IDEMPOTENCIA,
  chaveDoPedido,
  CODIGOS_IDEMPOTENCIA,
  corpoErroApi,
  criarEvento,
  ErroApi,
  erroApiRest,
  eventoDoModulo,
  executarIdempotente,
  hashDoPedido,
  METADADOS_RECURSOS_REST,
  PREFIXO_API_REST,
  type CredencialApiRestAutenticada,
  type EscopoApiRest,
  type ModuloId,
  type RespostaRota,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import { AuditoriaPg, FilaDeTrabalhosPg, IdempotenciaPg, LicencasPg, OutboxPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PreCadastroRest, RespostaListaPreCadastrosRest } from '../contracts';
import { rotasApiRest } from '../manifest';
import { admSql, TEMPO_PREPARO_MS, U } from './apoio-conector-teste';
import { listarClientesRecebidos } from './clientes-recebidos';

const AGORA_BASE = new Date('2026-12-04T12:00:00.000Z');
const CNPJ_VALIDO = '12.345.678/0001-95';
const CNPJ_ALFA_VALIDO = '12.ABC.345/01DE-35';
const CPF_VALIDO = '529.982.247-25';
const SEGREDOS_PII = ['12345678000195', '12.345.678/0001-95', '52998224725', '529.982.247-25', 'sigiloso@autopecas.test', '92999887766'];

const ESCOPOS_PRE_CADASTRO_COMPLETO: readonly EscopoApiRest[] = ['pre-cadastros:ler', 'pre-cadastros:escrever'];
const ESCOPOS_SO_LEITURA: readonly EscopoApiRest[] = ['pre-cadastros:ler'];
const ESCOPOS_SEM_PRE_CADASTRO: readonly EscopoApiRest[] = ['clientes:ler'];

describe.skipIf(!PG_DISPONIVEL)('T-0168 Fase 3D — API REST /v1/pre-cadastros no PostgreSQL real (0122 + RLS)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let adm: ReturnType<typeof admSql>;
  let tenantA: string;
  let tenantB: string;
  let tenantSemCadastros: string;
  const licencas = new LicencasPg();
  const idempotencia = new IdempotenciaPg();
  const outbox = new OutboxPg();
  const auditoria = new AuditoriaPg();
  const trabalhos = new FilaDeTrabalhosPg();

  function resolverRota(metodo: string, caminho: string): { rota: RotaApiRest; params: Record<string, string> } {
    const partes = caminho.split('/').filter(Boolean);
    const exata = rotasApiRest.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (exata) return { rota: exata, params: {} };
    const casada = rotasApiRest.find((r) => {
      if (r.metodo !== metodo) return false;
      const modelo = r.caminho.split('/').filter(Boolean);
      return modelo.length === partes.length && modelo.every((m, i) => m.startsWith(':') || m === partes[i]);
    });
    if (!casada) throw new Error(`Sem rota REST ${metodo} ${caminho}`);
    const modelo = casada.caminho.split('/').filter(Boolean);
    const params = Object.fromEntries(
      modelo.flatMap((m, i) => (m.startsWith(':') ? [[m.slice(1), decodeURIComponent(partes[i]!)]] : [])),
    );
    return { rota: casada, params };
  }

  /**
   * Executa uma rota REST com o mesmo pipeline da `apps/api/src/api-rest/montar.ts`:
   * RLS `app.tenant_id` (papel `macuxierp_app`) → empresa ativa → licença do módulo → escopo → Zod → Idempotency-Key.
   */
  async function chamarRest(
    tenantId: string,
    metodo: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    caminho: string,
    o: {
      escopos?: readonly EscopoApiRest[];
      corpo?: unknown;
      consulta?: Record<string, unknown>;
      cabecalhos?: Record<string, string>;
      agora?: Date;
      conectorId?: string;
    } = {},
  ): Promise<{ status: number; corpo: any; cabecalhos?: Record<string, string>; repetida: boolean }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const { rota, params } = resolverRota(metodo, caminho);
    const agora = o.agora ?? AGORA_BASE;
    const modulo: ModuloId = rota.recurso ? METADADOS_RECURSOS_REST[rota.recurso].modulo : (rota.modulo ?? 'integracao-fdv');
    const credencial: CredencialApiRestAutenticada = {
      tenant_id: tenantId,
      credencial_id: U(),
      conector_id: o.conectorId ?? 'simulador-rest-teste',
      escopos: o.escopos ?? ESCOPOS_PRE_CADASTRO_COMPLETO,
    };
    const cabecalhos = Object.fromEntries(Object.entries(o.cabecalhos ?? {}).map(([k, v]) => [k.toLowerCase(), v]));

    try {
      const saida = await app.comTenant(tenantId, async (tx) => {
        const [t] = await tx.consultar<{ situacao: string }>('SELECT situacao FROM plataforma.tenant WHERE id = $1', [tenantId]);
        const lics = await licencas.ler(tx, tenantId);
        const ativos = lics.filter((l) => l.ativo && (l.valido_ate === null || l.valido_ate > agora)).map((l) => l.modulo);

        if (rota.recurso && rota.acao) {
          const authz = autorizarAcessoApiRest({
            situacaoEmpresa: t?.situacao ?? 'inativo',
            modulosLicenciados: ativos,
            escopos: credencial.escopos,
            recurso: rota.recurso,
            acao: rota.acao,
          });
          if (!authz.ok) {
            if (authz.codigo === 'EMPRESA_INATIVA') throw erroApiRest(403, 'EMPRESA_INATIVA', 'Empresa inativa ou suspensa.');
            if (authz.codigo === 'MODULO_INATIVO') throw erroApiRest(403, 'MODULO_INATIVO', 'Módulo sem licença ativa.', { detalhes: { modulo: authz.modulo } });
            if (authz.codigo === 'METODO_NAO_PERMITIDO') {
              throw erroApiRest(405, 'METODO_NAO_PERMITIDO', 'Método não permitido.', {
                detalhes: { allow: allowParaRecursoRest(authz.recurso, caminho.includes(':')) },
              });
            }
            throw erroApiRest(403, 'ESCOPO_INSUFICIENTE', 'Chave sem permissão para esta operação.', {
              detalhes: { recurso: rota.recurso, escopo_requerido: authz.escopoRequerido },
            });
          }
        }

        const corpoParsed = rota.corpo ? rota.corpo.safeParse(o.corpo) : null;
        if (corpoParsed && !corpoParsed.success) {
          throw erroApiRest(
            400,
            'VALIDACAO',
            'Dados inválidos.',
            { campos: Object.fromEntries(corpoParsed.error.issues.map((i) => [i.path.join('.') || 'corpo', i.message])) },
          );
        }
        const consultaParsed = rota.consulta ? rota.consulta.safeParse(o.consulta ?? {}) : null;
        if (consultaParsed && !consultaParsed.success) {
          throw erroApiRest(
            400,
            'VALIDACAO',
            'Dados inválidos.',
            { campos: Object.fromEntries(consultaParsed.error.issues.map((i) => [i.path.join('.') || 'consulta', i.message])) },
          );
        }

        const entrada = {
          corpo: corpoParsed?.data,
          consulta: consultaParsed?.data,
          params,
          cabecalhos,
          arquivos: {},
          todosArquivos: {},
        };

        const ctx = {
          credencial,
          tx,
          request_id: 'req-rest-f3d',
          agora,
          fuso: 'America/Manaus',
          ip_origem: '10.0.0.0/24',
          publicar: async (e: { nome: string; agregado_id: string; payload: Record<string, unknown> }) => {
            if (!eventoDoModulo(modulo, e.nome)) {
              throw new Error(`${modulo} publicando evento de outro módulo: ${e.nome}`);
            }
            const ev = criarEvento({ ...e, tenant_id: tenantId, ator: credencial.credencial_id, request_id: 'req-rest-f3d' }, agora);
            return { ...ev, versao: await outbox.gravar(tx, ev) };
          },
          auditar: async (d: Parameters<typeof auditar>[3]) => {
            await auditar(auditoria, tx, { tenant_id: tenantId, usuario_id: credencial.credencial_id, request_id: 'req-rest-f3d' }, d, agora);
          },
          enfileirar: async (p: { tipo: string; payload: Record<string, unknown> }) => trabalhos.enfileirar(tx, { ...p, tenant_id: tenantId }),
        };

        const executar = (): Promise<RespostaRota> => rota.executar(ctx, entrada);

        if (rota.idempotencia) {
          const chave = chaveDoPedido(cabecalhos, rota.idempotencia);
          if (chave) {
            const rotaIdem = `${rota.metodo} ${PREFIXO_API_REST}${rota.caminho}`;
            const hashCorpo = hashDoPedido(entrada);
            return await executarIdempotente(
              idempotencia,
              tx,
              { tenant_id: tenantId, chave, rota: rotaIdem, hash_corpo: hashCorpo, agora },
              executar,
            );
          }
        }

        return { resposta: await executar(), repetida: false };
      });

      return {
        status: saida.resposta.status ?? 200,
        corpo: saida.resposta.corpo,
        cabecalhos: saida.resposta.cabecalhos,
        repetida: saida.repetida,
      };
    } catch (e) {
      if (e instanceof ErroApi) {
        return { status: e.status, corpo: corpoErroApi(e), repetida: false };
      }
      throw e;
    }
  }

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    adm = admSql(efemero);
    app = efemero.banco('macuxierp_app');
    tenantA = await criarTenant(efemero.admin, 'pre-rest-a', ['core', 'cadastros', 'integracao-fdv']);
    tenantB = await criarTenant(efemero.admin, 'pre-rest-b', ['core', 'cadastros', 'integracao-fdv']);
    tenantSemCadastros = await criarTenant(efemero.admin, 'pre-rest-sem-cad', ['core', 'integracao-fdv']);

    // PENDÊNCIA com banco-dados (migração de follow-up da Fase 3D): 0057 deu INSERT/UPDATE apenas a macuxierp_worker.
    // Para escrita via API REST (/v1/pre-cadastros), macuxierp_app precisa de INSERT + UPDATE nas colunas abaixo
    // (mantendo `payload` fora do SELECT e `payload_expurgado_em` exclusivo das funções SECURITY DEFINER de expurgo).
    await adm(`GRANT INSERT ON integracao_fdv.cliente_recebido TO macuxierp_app`);
    await adm(
      `GRANT UPDATE (tentativas_fdv, situacao, motivo, erros, cliente_id, decidido_em, ultima_recusa_em,
                     payload, vendedor_external_id, codigo_fdv, external_id, deleted_at)
          ON integracao_fdv.cliente_recebido TO macuxierp_app`,
    );
  }, TEMPO_PREPARO_MS);

  afterAll(async () => {
    await efemero?.remover();
  });

  it('0122 + LGPD: GET /v1/pre-cadastros e GET /:id funcionam em macuxierp_app sem ler payload e usam cliente_recebido_delta_idx', async () => {
    const idSeed = U();
    const uuidSeed = U();
    const ts = new Date('2026-12-04T10:00:00.000Z');
    await adm(
      `INSERT INTO integracao_fdv.cliente_recebido
         (id, tenant_id, cliente_uuid, revisao, hash, codigo_fdv, razao_social, documento_mascarado,
          vendedor_external_id, payload, recebido_em, situacao, external_id, created_at, updated_at)
       VALUES ($1, $2, $3, 1, $4, '00101', 'Oficina Legada LTDA', '12.345.678/****-**',
               'V-LEG', '{"documento":"12345678000195"}'::jsonb, $5, 'recebido', 'EXT-LEG-1', $5, $5)`,
      [idSeed, tenantA, uuidSeed, 'a'.repeat(64), ts],
    );

    const lista = await chamarRest(tenantA, 'GET', '/pre-cadastros', { escopos: ESCOPOS_SO_LEITURA });
    expect(lista.status).toBe(200);
    const parsedLista = RespostaListaPreCadastrosRest.parse(lista.corpo);
    expect(parsedLista.itens).toHaveLength(1);
    expect(parsedLista.itens[0]).toMatchObject({
      id: idSeed,
      external_id: 'EXT-LEG-1',
      status: 'pendente',
      situacao: 'recebido',
      documento_mascarado: '12.345.678/****-**',
      ativo: true,
    });
    expect(JSON.stringify(lista.corpo)).not.toContain('12345678000195');

    const porUuid = await chamarRest(tenantA, 'GET', `/pre-cadastros/${idSeed}`, { escopos: ESCOPOS_SO_LEITURA });
    expect(porUuid.status).toBe(200);
    expect(PreCadastroRest.parse(porUuid.corpo).id).toBe(idSeed);

    const porExt = await chamarRest(tenantA, 'GET', '/pre-cadastros/ext:EXT-LEG-1', { escopos: ESCOPOS_SO_LEITURA });
    expect(porExt.status).toBe(200);
    expect(porExt.corpo.id).toBe(idSeed);

    // Confirma presença do índice delta da 0122 e que `payload` segue fora do SELECT de `macuxierp_app` (LGPD)
    const idx = await adm(
      `SELECT indexname FROM pg_indexes
        WHERE schemaname = 'integracao_fdv' AND tablename = 'cliente_recebido' AND indexname = 'cliente_recebido_delta_idx'`,
    );
    expect(idx).toHaveLength(1);
    const [permPayload] = await adm(
      `SELECT has_column_privilege('macuxierp_app', 'integracao_fdv.cliente_recebido', 'payload', 'SELECT') AS pode_ler`,
    );
    expect(permPayload?.pode_ler).toBe(false);
  });

  it('RN-INF-16 / RN-INF-19: aplica EMPRESA_INATIVA, MODULO_INATIVO e ESCOPO_INSUFICIENTE', async () => {
    // Sem escopo pre-cadastros:ler -> 403 ESCOPO_INSUFICIENTE
    const rSemLer = await chamarRest(tenantA, 'GET', '/pre-cadastros', { escopos: ESCOPOS_SEM_PRE_CADASTRO });
    expect(rSemLer.status).toBe(403);
    expect(rSemLer.corpo).toMatchObject({
      codigo: 'ESCOPO_INSUFICIENTE',
      detalhes: { recurso: 'pre-cadastros', escopo_requerido: 'pre-cadastros:ler' },
    });

    // Com pre-cadastros:ler mas sem pre-cadastros:escrever -> 403 ESCOPO_INSUFICIENTE no POST
    const rSemEscrever = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      escopos: ESCOPOS_SO_LEITURA,
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-escopo-0001' },
      corpo: { razao_social: 'Teste Escopo', documento: CNPJ_VALIDO },
    });
    expect(rSemEscrever.status).toBe(403);
    expect(rSemEscrever.corpo).toMatchObject({
      codigo: 'ESCOPO_INSUFICIENTE',
      detalhes: { recurso: 'pre-cadastros', escopo_requerido: 'pre-cadastros:escrever' },
    });

    // Tenant sem módulo cadastros licenciado -> 403 MODULO_INATIVO
    const rSemLic = await chamarRest(tenantSemCadastros, 'GET', '/pre-cadastros', { escopos: ESCOPOS_PRE_CADASTRO_COMPLETO });
    expect(rSemLic.status).toBe(403);
    expect(rSemLic.corpo).toMatchObject({ codigo: 'MODULO_INATIVO', detalhes: { modulo: 'cadastros' } });

    // Empresa suspensa -> 403 EMPRESA_INATIVA
    await adm("UPDATE plataforma.tenant SET situacao = 'suspenso' WHERE id = $1", [tenantB]);
    try {
      const rSusp = await chamarRest(tenantB, 'GET', '/pre-cadastros', { escopos: ESCOPOS_PRE_CADASTRO_COMPLETO });
      expect(rSusp.status).toBe(403);
      expect(rSusp.corpo.codigo).toBe('EMPRESA_INATIVA');
    } finally {
      await adm("UPDATE plataforma.tenant SET situacao = 'ativo' WHERE id = $1", [tenantB]);
    }
  });

  it('RN-CAD-01 / RN-INF-17 / RN-INF-24: POST idempotente (201/200), conflito 409, validação CPF/CNPJ e GET por UUID e ext:', async () => {
    const extUuid = U();
    const corpoValido = {
      external_id: extUuid,
      razao_social: 'Auto Peças Manaus LTDA',
      documento: CNPJ_VALIDO,
      email: 'sigiloso@autopecas.test',
      telefone: '92999887766',
      cidade: 'Manaus',
      uf: 'AM',
      cep: '69000-000',
      vendedor_external_id: 'V-07',
      codigo_fdv: '00042',
    };

    // Sem Idempotency-Key -> 400 VALIDACAO
    const rSemIdem = await chamarRest(tenantA, 'POST', '/pre-cadastros', { corpo: corpoValido });
    expect(rSemIdem.status).toBe(400);

    // 1º POST -> 201 Created com Location e documento mascarado
    const r1 = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-post-0001' },
      corpo: corpoValido,
      agora: new Date('2026-12-04T12:10:00.000Z'),
    });
    expect(r1.status).toBe(201);
    expect(r1.repetida).toBe(false);
    expect(r1.cabecalhos?.location).toBe(`/v1/pre-cadastros/${r1.corpo.id}`);
    expect(PreCadastroRest.parse(r1.corpo)).toMatchObject({
      external_id: extUuid,
      cliente_uuid: extUuid,
      status: 'pendente',
      situacao: 'recebido',
      documento_mascarado: '12.345.678/****-**',
      vendedor_external_id: 'V-07',
      codigo_fdv: '00042',
      ativo: true,
    });
    for (const segredo of SEGREDOS_PII) expect(JSON.stringify(r1.corpo)).not.toContain(segredo);

    // Replay pela mesma Idempotency-Key -> 201 repetido
    const rReplay = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-post-0001' },
      corpo: corpoValido,
    });
    expect(rReplay.status).toBe(201);
    expect(rReplay.repetida).toBe(true);
    expect(rReplay.corpo.id).toBe(r1.corpo.id);

    // Mesma Idempotency-Key com corpo diferente -> 409 CONFLITO
    const rIdemConflito = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-post-0001' },
      corpo: { ...corpoValido, razao_social: 'Outra Empresa' },
    });
    expect(rIdemConflito.status).toBe(409);
    expect(rIdemConflito.corpo.detalhes?.codigo).toBe(CODIGOS_IDEMPOTENCIA.outroPedido);

    // Idempotência natural (nova Idempotency-Key + mesmo external_id + mesmo conteúdo em instante posterior) -> 200 OK
    const rNatural = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-post-0002' },
      corpo: corpoValido,
      agora: new Date('2026-12-04T12:25:00.000Z'),
    });
    expect(rNatural.status).toBe(200);
    expect(rNatural.corpo.id).toBe(r1.corpo.id);

    // Mesmo external_id + conteúdo divergente -> 409 CONFLITO
    const rExtConflito = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-post-0003' },
      corpo: { ...corpoValido, razao_social: 'Razão Alterada' },
    });
    expect(rExtConflito.status).toBe(409);
    expect(rExtConflito.corpo.codigo).toBe('CONFLITO');

    // RN-INF-24: GET /:id com UUID real encontra; com external_id UUID SEM prefixo ext: NÃO faz fallback (404); com ext: encontra!
    const gUuid = await chamarRest(tenantA, 'GET', `/pre-cadastros/${r1.corpo.id}`);
    expect(gUuid.status).toBe(200);
    expect(gUuid.corpo.id).toBe(r1.corpo.id);

    const gSemExt = await chamarRest(tenantA, 'GET', `/pre-cadastros/${extUuid}`);
    expect(gSemExt.status).toBe(404);
    expect(gSemExt.corpo.codigo).toBe('NAO_ENCONTRADO');

    const gComExt = await chamarRest(tenantA, 'GET', `/pre-cadastros/ext:${extUuid}`);
    expect(gComExt.status).toBe(200);
    expect(gComExt.corpo.id).toBe(r1.corpo.id);

    // Identificador inválido -> 400 VALIDACAO sem ecoar valor
    const gInvalido = await chamarRest(tenantA, 'GET', '/pre-cadastros/NAO-E-UUID-SECRETO');
    expect(gInvalido.status).toBe(400);
    expect(gInvalido.corpo.codigo).toBe('VALIDACAO');
    expect(JSON.stringify(gInvalido.corpo)).not.toContain('NAO-E-UUID-SECRETO');

    // Isolamento RLS: tenant B recebe 404 para UUID e ext: do tenant A
    expect((await chamarRest(tenantB, 'GET', `/pre-cadastros/${r1.corpo.id}`)).status).toBe(404);
    expect((await chamarRest(tenantB, 'GET', `/pre-cadastros/ext:${extUuid}`)).status).toBe(404);

    // Validação RN-CAD-01: CPF inválido -> 422 sem ecoar documento; CPF válido e CNPJ alfanumérico -> 201
    const rDocRuim = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-doc-ruim' },
      corpo: { external_id: 'DOC-RUIM-1', razao_social: 'Teste', documento: '111.111.111-11' },
    });
    expect(rDocRuim.status).toBe(422);
    expect(rDocRuim.corpo.codigo).toBe('RN-CAD-01');
    expect(JSON.stringify(rDocRuim.corpo)).not.toContain('111.111.111-11');

    const rCpf = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-cpf-0001' },
      corpo: { external_id: 'PRE-CPF-1', razao_social: 'Oficina CPF', documento: CPF_VALIDO },
    });
    expect(rCpf.status).toBe(201);
    expect(rCpf.corpo.documento_mascarado).toBe('***.982.247-**');

    const rAlfa = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-alfa-0001' },
      corpo: { external_id: 'PRE-ALFA-1', razao_social: 'Autopeças Alfa', documento: CNPJ_ALFA_VALIDO },
    });
    expect(rAlfa.status).toBe(201);
    expect(rAlfa.corpo.documento_mascarado).toBe('12.ABC.345/****-**');

    // Auditoria sem PII
    const logsAud = await adm(
      "SELECT acao, depois FROM plataforma.auditoria WHERE tenant_id = $1 AND entidade = 'cliente_recebido'",
      [tenantA],
    );
    expect(logsAud.length).toBeGreaterThanOrEqual(3);
    for (const segredo of SEGREDOS_PII) expect(JSON.stringify(logsAud)).not.toContain(segredo);
  });

  it('RN-INF-06 / RN-INF-23: PATCH aprova (zera payload + thin event), recusa (preserva payload + thin event) e bloqueia transições inválidas', async () => {
    const cliErp = U();
    const c1 = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-patch-01' },
      corpo: { external_id: 'PRE-PATCH-APROVA', razao_social: 'Cliente Para Aprovar', documento: CNPJ_VALIDO },
    });
    expect(c1.status).toBe(201);

    // Atualização só de metadado (sem evento de decisão)
    const pMeta = await chamarRest(tenantA, 'PATCH', '/pre-cadastros/ext:PRE-PATCH-APROVA', {
      corpo: { vendedor_external_id: 'V-99' },
    });
    expect(pMeta.status).toBe(200);
    expect(pMeta.corpo).toMatchObject({ vendedor_external_id: 'V-99', status: 'pendente' });

    // Aprovação com Idempotency-Key opcional -> status vinculado, situacao aceito, payload = NULL no banco, thin event na outbox
    const pAprova = await chamarRest(tenantA, 'PATCH', '/pre-cadastros/ext:PRE-PATCH-APROVA', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-patch-aprova-1' },
      corpo: { status: 'aprovado', cliente_id: cliErp },
      agora: new Date('2026-12-04T12:40:00.000Z'),
    });
    expect(pAprova.status).toBe(200);
    expect(PreCadastroRest.parse(pAprova.corpo)).toMatchObject({
      status: 'vinculado',
      situacao: 'aceito',
      cliente_id: cliErp,
      motivo: null,
      decidido_em: '2026-12-04T12:40:00.000Z',
    });

    const [rowAprovada] = await adm(
      'SELECT situacao, cliente_id, payload IS NULL AS sem_payload FROM integracao_fdv.cliente_recebido WHERE id = $1',
      [c1.corpo.id],
    );
    expect(rowAprovada).toEqual({ situacao: 'aceito', cliente_id: cliErp, sem_payload: true });

    // Evento thin event gravado na outbox sem PII
    const eventosAprov = await adm(
      "SELECT nome, payload->'payload' AS corpo FROM plataforma.evento WHERE tenant_id = $1 AND agregado_id = $2 AND nome = 'cadastros.pre_cadastro.decidido@1'",
      [tenantA, c1.corpo.id],
    );
    expect(eventosAprov).toHaveLength(1);
    expect(eventosAprov[0]!.corpo).toEqual({
      id: c1.corpo.id,
      external_id: 'PRE-PATCH-APROVA',
      status: 'vinculado',
      cliente_id: cliErp,
    });

    // Transição aceito -> recusado bloqueada com 409 CONFLITO
    const pRegressao = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${c1.corpo.id}`, {
      corpo: { status: 'recusado', motivo: 'Recusa indevida' },
    });
    expect(pRegressao.status).toBe(409);

    // Recusa de outro pré-cadastro preserva payload para retenção de 180 dias (RN-INF-06) e grava thin event com motivo_codigo
    const c2 = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-patch-02' },
      corpo: { external_id: 'PRE-PATCH-RECUSA', razao_social: 'Cliente Para Recusar', documento: CNPJ_VALIDO },
    });
    expect(c2.status).toBe(201);

    const pRecusa = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${c2.corpo.id}`, {
      corpo: {
        status: 'rejeitado',
        motivo: 'Vendedor inativo no ERP.',
        erros: [{ campo: 'vendedor_external_id', codigo: 'vendedor_fdv_inativo', mensagem: 'Vendedor inativo no ERP.' }],
      },
      agora: new Date('2026-12-04T12:45:00.000Z'),
    });
    expect(pRecusa.status).toBe(200);
    expect(PreCadastroRest.parse(pRecusa.corpo)).toMatchObject({
      status: 'recusado',
      situacao: 'recusado',
      cliente_id: null,
      motivo: 'Vendedor inativo no ERP.',
      motivo_codigo: 'vendedor_fdv_inativo',
    });

    const [rowRecusada] = await adm(
      'SELECT situacao, payload IS NOT NULL AS tem_payload, ultima_recusa_em IS NOT NULL AS tem_recusa FROM integracao_fdv.cliente_recebido WHERE id = $1',
      [c2.corpo.id],
    );
    expect(rowRecusada).toEqual({ situacao: 'recusado', tem_payload: true, tem_recusa: true });

    const eventosRec = await adm(
      "SELECT payload->'payload' AS corpo FROM plataforma.evento WHERE tenant_id = $1 AND agregado_id = $2 AND nome = 'cadastros.pre_cadastro.decidido@1'",
      [tenantA, c2.corpo.id],
    );
    expect(eventosRec).toHaveLength(1);
    expect(eventosRec[0]!.corpo).toEqual({
      id: c2.corpo.id,
      external_id: 'PRE-PATCH-RECUSA',
      status: 'recusado',
      motivo_codigo: 'vendedor_fdv_inativo',
    });

    // Repetir PATCH com a mesma recusa é idempotente e não publica evento duplicado
    const pRecusaRep = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${c2.corpo.id}`, {
      corpo: {
        status: 'recusado',
        motivo: 'Vendedor inativo no ERP.',
        erros: [{ campo: 'vendedor_external_id', codigo: 'vendedor_fdv_inativo', mensagem: 'Vendedor inativo no ERP.' }],
      },
      agora: new Date('2026-12-04T12:46:00.000Z'),
    });
    expect(pRecusaRep.status).toBe(200);
    expect(pRecusaRep.corpo.decidido_em).toBe('2026-12-04T12:45:00.000Z');
    const eventosRecAposRep = await adm(
      "SELECT id FROM plataforma.evento WHERE tenant_id = $1 AND agregado_id = $2 AND nome = 'cadastros.pre_cadastro.decidido@1'",
      [tenantA, c2.corpo.id],
    );
    expect(eventosRecAposRep).toHaveLength(1);

    // O consumidor FDV usa uma chave externa por revisão e mantém o UUID da origem.
    const uuidReenvio = U();
    const rRev1 = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-reenvio-r1' },
      corpo: { cliente_uuid: uuidReenvio, razao_social: 'Cliente Reenvio R1', documento: CNPJ_VALIDO },
    });
    expect(rRev1.status).toBe(201);
    expect(rRev1.corpo).toMatchObject({ external_id: uuidReenvio, cliente_uuid: uuidReenvio, revisao: 1, situacao: 'recebido' });

    const rRev1Rec = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${rRev1.corpo.id}`, {
      corpo: { status: 'recusado', motivo: 'Ajustar endereço.' },
    });
    expect(rRev1Rec.status).toBe(200);

    const corpoRev2 = {
      external_id: `${uuidReenvio}:r2`,
      cliente_uuid: uuidReenvio,
      revisao: 2,
      razao_social: 'Cliente Reenvio R2',
      documento: CNPJ_VALIDO,
    };
    const rRev2 = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-reenvio-r2' },
      corpo: corpoRev2,
    });
    expect(rRev2.status).toBe(201);
    expect(rRev2.corpo).toMatchObject({
      external_id: corpoRev2.external_id,
      cliente_uuid: uuidReenvio,
      revisao: 2,
      situacao: 'reenviado',
      status: 'pendente',
    });

    const rRev2Natural = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'pre-idem-reenvio-r2-dup' },
      corpo: corpoRev2,
    });
    expect(rRev2Natural.status).toBe(200);
    expect(rRev2Natural.corpo.id).toBe(rRev2.corpo.id);
    const retornoRev2 = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${rRev2.corpo.id}`, {
      corpo: { status: 'vinculado', cliente_id: U() },
    });
    expect(retornoRev2.status).toBe(200);
    expect(retornoRev2.corpo).toMatchObject({ cliente_uuid: uuidReenvio, revisao: 2, status: 'vinculado' });
    const historico = await adm(
      'SELECT id, revisao, situacao FROM integracao_fdv.cliente_recebido WHERE tenant_id = $1 AND cliente_uuid = $2 ORDER BY revisao',
      [tenantA, uuidReenvio],
    );
    expect(historico).toEqual([
      { id: rRev1.corpo.id, revisao: 1, situacao: 'recusado' },
      { id: rRev2.corpo.id, revisao: 2, situacao: 'aceito' },
    ]);

    // PATCH em registro inexistente ou de outro tenant -> 404 NAO_ENCONTRADO
    expect((await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${U()}`, { corpo: { vendedor_external_id: 'V-1' } })).status).toBe(404);
    expect((await chamarRest(tenantB, 'PATCH', `/pre-cadastros/${c2.corpo.id}`, { corpo: { vendedor_external_id: 'V-1' } })).status).toBe(404);
  });

  it('RN-INF-18 / ADR 0027 §4: DELETE lógico (nunca físico), Prefer return=minimal, paginação delta completa e filtros status/incluir_inativos', async () => {
    // Isola em tenantB para testar paginação delta exata com 5 itens ordenados por (updated_at, id)
    const idsCriados: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const r = await chamarRest(tenantB, 'POST', '/pre-cadastros', {
        cabecalhos: { [CABECALHO_IDEMPOTENCIA]: `delta-b-post-${i}` },
        corpo: { external_id: `DELTA-B-${i}`, razao_social: `Oficina Delta ${i}`, documento: CNPJ_VALIDO },
      });
      expect(r.status).toBe(201);
      idsCriados.push(r.corpo.id);
    }

    // Marca o item 2 como aprovado e o item 3 como recusado
    expect(
      (await chamarRest(tenantB, 'PATCH', `/pre-cadastros/${idsCriados[1]}`, { corpo: { status: 'aprovado', cliente_id: U() } })).status,
    ).toBe(200);
    expect(
      (await chamarRest(tenantB, 'PATCH', `/pre-cadastros/${idsCriados[2]}`, { corpo: { status: 'recusado', motivo: 'Cadastro incompleto' } })).status,
    ).toBe(200);

    // DELETE lógico no item 4 (200 com corpo) e no item 5 (204 com Prefer: return=minimal)
    const del4 = await chamarRest(tenantB, 'DELETE', `/pre-cadastros/${idsCriados[3]}`, {
      agora: new Date('2026-12-04T13:00:00.000Z'),
    });
    expect(del4.status).toBe(200);
    expect(del4.corpo).toEqual({
      id: idsCriados[3],
      external_id: 'DELTA-B-4',
      deleted_at: '2026-12-04T13:00:00.000Z',
    });

    // Repetir DELETE é idempotente e preserva deleted_at original
    const del4Rep = await chamarRest(tenantB, 'DELETE', '/pre-cadastros/ext:DELTA-B-4', {
      agora: new Date('2026-12-04T13:10:00.000Z'),
    });
    expect(del4Rep.status).toBe(200);
    expect(del4Rep.corpo.deleted_at).toBe('2026-12-04T13:00:00.000Z');

    const del5 = await chamarRest(tenantB, 'DELETE', '/pre-cadastros/ext:DELTA-B-5', {
      cabecalhos: { prefer: 'return=minimal' },
      agora: new Date('2026-12-04T13:05:00.000Z'),
    });
    expect(del5.status).toBe(204);
    expect(del5.corpo).toBeUndefined();

    // Linha continua existindo fisicamente no banco com deleted_at preenchido (RN-INF-18)
    const linhasNoBanco = await adm(
      'SELECT id, deleted_at IS NOT NULL AS inativo FROM integracao_fdv.cliente_recebido WHERE tenant_id = $1',
      [tenantB],
    );
    expect(linhasNoBanco).toHaveLength(5);
    expect(linhasNoBanco.filter((l) => l.inativo)).toHaveLength(2);

    // POST sobre external_id inativado devolve 409 CONFLITO explícito informando que está inativado
    const postInativado = await chamarRest(tenantB, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'delta-b-post-inativado' },
      corpo: { external_id: 'DELTA-B-4', razao_social: 'Oficina Delta 4', documento: CNPJ_VALIDO },
    });
    expect(postInativado.status).toBe(409);
    expect(postInativado.corpo.codigo).toBe('CONFLITO');
    expect(String(postInativado.corpo.mensagem).toLowerCase()).toContain('inativado');

    // PATCH em item inativado -> 409 CONFLITO; DELETE de outro tenant -> 404
    expect((await chamarRest(tenantB, 'PATCH', `/pre-cadastros/${idsCriados[3]}`, { corpo: { vendedor_external_id: 'V-X' } })).status).toBe(409);
    expect((await chamarRest(tenantA, 'DELETE', `/pre-cadastros/${idsCriados[0]}`)).status).toBe(404);

    // Paginação delta com incluir_inativos=true e limite=2 percorre exatamente os 5 itens sem duplicatas
    const coletados: Array<{ id: string; ativo: boolean; deleted_at: string | null }> = [];
    let cursor: string | undefined;
    for (let pag = 0; pag < 5; pag++) {
      const r = await chamarRest(tenantB, 'GET', '/pre-cadastros', {
        consulta: { incluir_inativos: 'true', limite: '2', ...(cursor ? { cursor } : {}) },
      });
      expect(r.status).toBe(200);
      const parsed = RespostaListaPreCadastrosRest.parse(r.corpo);
      coletados.push(...parsed.itens.map((i) => ({ id: i.id, ativo: i.ativo, deleted_at: i.deleted_at })));
      if (!parsed.tem_mais) {
        expect(parsed.proximo_cursor).toBeNull();
        break;
      }
      expect(parsed.proximo_cursor).not.toBeNull();
      cursor = parsed.proximo_cursor!;
    }
    expect(coletados).toHaveLength(5);
    expect(new Set(coletados.map((c) => c.id)).size).toBe(5);
    expect(coletados.filter((c) => !c.ativo && c.deleted_at !== null)).toHaveLength(2);

    // Padrão incluir_inativos=false devolve apenas os 3 ativos
    const soAtivos = await chamarRest(tenantB, 'GET', '/pre-cadastros');
    expect(soAtivos.status).toBe(200);
    expect(soAtivos.corpo.itens).toHaveLength(3);

    // Filtro por status: pendente (1), aprovado/vinculado (1), recusado (1)
    expect((await chamarRest(tenantB, 'GET', '/pre-cadastros', { consulta: { status: 'pendente' } })).corpo.itens).toHaveLength(1);
    expect((await chamarRest(tenantB, 'GET', '/pre-cadastros', { consulta: { status: 'aprovado' } })).corpo.itens).toHaveLength(1);
    expect((await chamarRest(tenantB, 'GET', '/pre-cadastros', { consulta: { status: 'vinculado' } })).corpo.itens).toHaveLength(1);
    expect((await chamarRest(tenantB, 'GET', '/pre-cadastros', { consulta: { status: 'recusado' } })).corpo.itens).toHaveLength(1);

    // alterado_desde futuro -> lista vazia
    const vazio = await chamarRest(tenantB, 'GET', '/pre-cadastros', {
      consulta: { alterado_desde: '2099-01-01T00:00:00.000Z', incluir_inativos: 'true' },
    });
    expect(vazio.status).toBe(200);
    expect(vazio.corpo.itens).toEqual([]);
    expect(vazio.corpo.tem_mais).toBe(false);

    // Zero regressão na integração legada do BKO (`listarClientesRecebidos` lê apenas os 3 ativos do tenantB)
    const legado = await app.comTenant(tenantB, (tx) => listarClientesRecebidos(tx, tenantB, { limite: 50 }));
    expect(legado.itens).toHaveLength(3);
    expect(legado.itens.every((i) => i.documento_mascarado === '12.345.678/****-**')).toBe(true);
  });

  it('Regressão 2B-04 / RN-INF-20: devolve cliente_external_id ao aprovar ou vincular pré-cadastro e null quando pendente/recusado (com RLS)', async () => {
    const filialA = U();
    const filialB = U();
    const cliAprovadoId = U();
    const cliVinculadoId = U();
    const cliSemExtId = U();
    const cliOutroTenantId = U();

    await adm(
      `INSERT INTO cadastros.filial (id, tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf, cep)
       VALUES
         ($1, $2, '45723174000110', 'Filial Matriz A', '1', 'Rua A', '10', 'Centro', '1302603', 'AM', '69000000'),
         ($3, $4, '62823257000109', 'Filial Matriz B', '1', 'Rua B', '20', 'Centro', '1302603', 'AM', '69000000')`,
      [filialA, tenantA, filialB, tenantB],
    );

    await adm(
      `INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, filial_id, external_id)
       VALUES
         ($1, $2, 'PJ', '11222333000181', '9', 'Oficina Aprovada LTDA', $3, 'CLI-2B-PRE-APROV'),
         ($4, $2, 'PJ', '19131243000197', '9', 'Oficina Vinculada LTDA', $3, 'CLI-2B-PRE-VINC'),
         ($5, $2, 'PF', '52998224725', '9', 'Cliente Sem External ID', $3, NULL),
         ($6, $7, 'PJ', '27865757000102', '9', 'Cliente Tenant B', $8, 'CLI-TENANT-B-SECRETO')`,
      [cliAprovadoId, tenantA, filialA, cliVinculadoId, cliSemExtId, cliOutroTenantId, tenantB, filialB],
    );

    // 1) Pré-cadastro criado (pendente): cliente_id e cliente_external_id devem ser null
    const corpoAprov = {
      external_id: 'PRE-2B04-APROV',
      razao_social: 'Oficina Aprovada LTDA',
      documento: CNPJ_VALIDO,
    };
    const postAprov = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-2b04-post-aprov' },
      corpo: corpoAprov,
    });
    expect(postAprov.status).toBe(201);
    expect(PreCadastroRest.parse(postAprov.corpo)).toMatchObject({
      status: 'pendente',
      cliente_id: null,
      cliente_external_id: null,
    });

    // 2) PATCH status=aprovado para cliente com external_id -> PATCH, GET /:id (UUID e ext:), GET lista,
    //    PATCH idempotente, POST idempotente e thin event devolvem cliente_external_id = 'CLI-2B-PRE-APROV'
    const patchAprov = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${postAprov.corpo.id}`, {
      corpo: { status: 'aprovado', cliente_id: cliAprovadoId },
      agora: new Date('2026-12-04T14:00:00.000Z'),
    });
    expect(patchAprov.status).toBe(200);
    expect(PreCadastroRest.parse(patchAprov.corpo)).toMatchObject({
      status: 'vinculado',
      situacao: 'aceito',
      cliente_id: cliAprovadoId,
      cliente_external_id: 'CLI-2B-PRE-APROV',
    });

    const getAprovPorId = await chamarRest(tenantA, 'GET', `/pre-cadastros/${postAprov.corpo.id}`);
    expect(getAprovPorId.status).toBe(200);
    expect(PreCadastroRest.parse(getAprovPorId.corpo)).toMatchObject({
      cliente_id: cliAprovadoId,
      cliente_external_id: 'CLI-2B-PRE-APROV',
    });

    const getAprovPorExt = await chamarRest(tenantA, 'GET', '/pre-cadastros/ext:PRE-2B04-APROV');
    expect(getAprovPorExt.status).toBe(200);
    expect(PreCadastroRest.parse(getAprovPorExt.corpo)).toMatchObject({
      cliente_id: cliAprovadoId,
      cliente_external_id: 'CLI-2B-PRE-APROV',
    });

    // Repetição idempotente de PATCH (atribuicoes.length === 0) e de POST natural preservam cliente_external_id
    const patchAprovRep = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${postAprov.corpo.id}`, {
      corpo: { status: 'aprovado', cliente_id: cliAprovadoId },
    });
    expect(patchAprovRep.status).toBe(200);
    expect(patchAprovRep.corpo.cliente_external_id).toBe('CLI-2B-PRE-APROV');

    const postAprovRep = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-2b04-post-aprov-rep' },
      corpo: corpoAprov,
    });
    expect(postAprovRep.status).toBe(200);
    expect(postAprovRep.corpo.cliente_external_id).toBe('CLI-2B-PRE-APROV');

    // Thin event publicado na outbox também carrega cliente_external_id (somente identificador, zero PII)
    const [evAprov] = await adm(
      "SELECT payload->'payload' AS corpo FROM plataforma.evento WHERE tenant_id = $1 AND agregado_id = $2 AND nome = 'cadastros.pre_cadastro.decidido@1'",
      [tenantA, postAprov.corpo.id],
    );
    expect(evAprov!.corpo).toEqual({
      id: postAprov.corpo.id,
      external_id: 'PRE-2B04-APROV',
      status: 'vinculado',
      cliente_id: cliAprovadoId,
      cliente_external_id: 'CLI-2B-PRE-APROV',
    });

    // 3) PATCH status=vinculado para cliente com external_id -> devolve 'CLI-2B-PRE-VINC'
    const postVinc = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-2b04-post-vinc' },
      corpo: { external_id: 'PRE-2B04-VINC', razao_social: 'Oficina Vinculada LTDA', documento: CNPJ_VALIDO },
    });
    expect(postVinc.status).toBe(201);

    const patchVinc = await chamarRest(tenantA, 'PATCH', '/pre-cadastros/ext:PRE-2B04-VINC', {
      corpo: { status: 'vinculado', cliente_id: cliVinculadoId },
    });
    expect(patchVinc.status).toBe(200);
    expect(PreCadastroRest.parse(patchVinc.corpo)).toMatchObject({
      status: 'vinculado',
      cliente_id: cliVinculadoId,
      cliente_external_id: 'CLI-2B-PRE-VINC',
    });

    const getVinc = await chamarRest(tenantA, 'GET', '/pre-cadastros/ext:PRE-2B04-VINC');
    expect(getVinc.status).toBe(200);
    expect(getVinc.corpo.cliente_external_id).toBe('CLI-2B-PRE-VINC');

    // 4) Cliente sem external_id no ERP -> fallback para o próprio UUID do cliente (alinhado ao GET /v1/clientes)
    const postSemExt = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-2b04-post-sem-ext' },
      corpo: { external_id: 'PRE-2B04-SEM-EXT', razao_social: 'Cliente Sem External ID', documento: CPF_VALIDO },
    });
    expect(postSemExt.status).toBe(201);

    const patchSemExt = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${postSemExt.corpo.id}`, {
      corpo: { status: 'aprovado', cliente_id: cliSemExtId },
    });
    expect(patchSemExt.status).toBe(200);
    expect(PreCadastroRest.parse(patchSemExt.corpo)).toMatchObject({
      status: 'vinculado',
      cliente_id: cliSemExtId,
      cliente_external_id: cliSemExtId,
    });

    // 5) Recusa e pendente -> cliente_external_id = null
    const postRecusa = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-2b04-post-recusa' },
      corpo: { external_id: 'PRE-2B04-RECUSA', razao_social: 'Oficina Recusada', documento: CNPJ_VALIDO },
    });
    expect(postRecusa.status).toBe(201);

    const patchRecusa = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${postRecusa.corpo.id}`, {
      corpo: { status: 'recusado', motivo: 'Cadastro duplicado.' },
    });
    expect(patchRecusa.status).toBe(200);
    expect(PreCadastroRest.parse(patchRecusa.corpo)).toMatchObject({
      status: 'recusado',
      cliente_id: null,
      cliente_external_id: null,
    });

    const postPend = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-2b04-post-pend' },
      corpo: { external_id: 'PRE-2B04-PEND', razao_social: 'Oficina Pendente', documento: CNPJ_VALIDO },
    });
    expect(postPend.status).toBe(201);

    // 6) Isolamento RLS: cliente_id de outro tenant nunca vaza external_id via cadastros.cliente_identidade_rest
    const postRls = await chamarRest(tenantA, 'POST', '/pre-cadastros', {
      cabecalhos: { [CABECALHO_IDEMPOTENCIA]: 'idem-2b04-post-rls' },
      corpo: { external_id: 'PRE-2B04-RLS', razao_social: 'Oficina RLS', documento: CNPJ_VALIDO },
    });
    expect(postRls.status).toBe(201);
    const patchRls = await chamarRest(tenantA, 'PATCH', `/pre-cadastros/${postRls.corpo.id}`, {
      corpo: { status: 'aprovado', cliente_id: cliOutroTenantId },
    });
    expect(patchRls.status).toBe(200);
    expect(patchRls.corpo.cliente_external_id).toBeNull();

    // 7) Lista delta GET /pre-cadastros inclui cliente_external_id corretamente em cada item
    const lista = await chamarRest(tenantA, 'GET', '/pre-cadastros', { consulta: { limite: '100' } });
    expect(lista.status).toBe(200);
    const porExt = new Map(RespostaListaPreCadastrosRest.parse(lista.corpo).itens.map((i) => [i.external_id, i]));
    expect(porExt.get('PRE-2B04-APROV')?.cliente_external_id).toBe('CLI-2B-PRE-APROV');
    expect(porExt.get('PRE-2B04-VINC')?.cliente_external_id).toBe('CLI-2B-PRE-VINC');
    expect(porExt.get('PRE-2B04-SEM-EXT')?.cliente_external_id).toBe(cliSemExtId);
    expect(porExt.get('PRE-2B04-RECUSA')?.cliente_external_id).toBeNull();
    expect(porExt.get('PRE-2B04-PEND')?.cliente_external_id).toBeNull();
    expect(porExt.get('PRE-2B04-RLS')?.cliente_external_id).toBeNull();
  });
});
