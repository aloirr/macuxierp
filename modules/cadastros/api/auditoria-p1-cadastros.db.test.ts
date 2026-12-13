/**
 * Regressão em PostgreSQL 16 real (+ RLS) para os achados P1 da auditoria de `modulo-cadastros`:
 * - 2B-02: `PUT/PATCH /v1/prazos-pagamento` e BKO (`POST/PATCH /v1/cadastros/condicoes-pagamento`) preservam/preenchem
 *          `forma_external_id`, `forma_codigo`, `forma_nome` e `forma_tpag` (nunca `forma_external_id = NULL`);
 * - 1D-03: 2ª `forma_pagamento` ativa com mesmo `codigo` enum e `external_id` distinto é rejeitada (lote e REST unitário),
 *          preservando atualização idempotente da mesma `forma_pagamento` (`external_id` igual) e reativação após inativar;
 * - 1D-04: carga em lote grande de clientes usa fast-path por bloco (SAVEPOINT de bloco + fallback linha a linha) preservando
 *          isolamento de erro por linha (erro de domínio e erro de banco real), performance rápida e `concluido_em >= processado_em`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  ErroApi,
  LoteAceitoRest,
  RECURSOS_CADASTROS_REST,
  RespostaLoteRest,
  TRABALHO_ENTRADA_LOTE,
  auditar,
  criarEvento,
  type ContextoApiRest,
  type EscopoApiRest,
  type PedidoTrabalho,
  type RotaApiRest,
  type Trabalho,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { AuditoriaPg, FilaDeTrabalhosPg, OutboxPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarAmbiente, sessaoDe, transacaoDe } from './apoio-teste';
import { criarRotasApiRest } from './api-rest-rotas';
import { criarExecutorEntradaLote } from './entrada-lote';
import { entradaSql } from './entrada-sql';
import { fontesHttp } from './fontes-http';
import { criarPluginCadastros } from './index';
import { repositoriosSql } from './sql';

function todosEscopos(): EscopoApiRest[] {
  return RECURSOS_CADASTROS_REST.flatMap((r) => [`${r}:ler`, `${r}:escrever`, `${r}:lote`, `${r}:webhook`] as EscopoApiRest[]);
}

/** Gera CPF sintético válido (11 dígitos) a partir de um índice inteiro (sem PII real). */
function cpfValidoSintetico(seq: number): string {
  const base = String(100_000_000 + seq).slice(0, 9);
  const d = base.split('').map(Number);
  const calc = (pesos: number[]) => {
    const soma = pesos.reduce((acc, p, i) => acc + (d[i] ?? 0) * p, 0);
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const d1 = calc([10, 9, 8, 7, 6, 5, 4, 3, 2]);
  d.push(d1);
  const d2 = calc([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base}${d1}${d2}`;
}

describe.skipIf(!PG_DISPONIVEL)('Auditoria P1 cadastros (2B-02, 1D-03, 1D-04) — PostgreSQL 16 real', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let worker: BancoPg;
  let tenantId: string;
  let credId: string;
  const outbox = new OutboxPg();
  const auditoria = new AuditoriaPg();
  const fila = new FilaDeTrabalhosPg();
  const rotasRest = criarRotasApiRest();
  const gerente = sessaoDe('gerente');

  const admin = async (sql: string, p: unknown[] = []): Promise<Record<string, any>[]> => (await efemero.admin.query(sql, p)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any

  const ambBko = () =>
    criarAmbiente(
      criarPluginCadastros({ repositorios: repositoriosSql, fontes: fontesHttp(), certificados: { filialTemA1Valido: async () => true } }),
      new Date(),
      transacaoDe(app, tenantId),
    );

  const encontrarRest = (metodo: string, caminho: string): RotaApiRest => {
    const r = rotasRest.find((x) => x.metodo === metodo && x.caminho === caminho);
    if (!r) throw new Error(`Rota REST não encontrada: ${metodo} ${caminho}`);
    return r;
  };

  async function chamarRest(
    metodo: string,
    caminho: string,
    opcoes: { corpo?: unknown; consulta?: unknown; params?: Record<string, string>; cabecalhos?: Record<string, string> } = {},
  ) {
    return app.comTenant(tenantId, async (tx: Transacao) => {
      const r = encontrarRest(metodo, caminho);
      const pedidos: PedidoTrabalho[] = [];
      const agora = new Date();
      const reqId = `req-${randomBytes(4).toString('hex')}`;
      const ctx: ContextoApiRest = {
        credencial: {
          tenant_id: tenantId,
          credencial_id: credId,
          conector_id: 'conector-aud',
          escopos: todosEscopos(),
        },
        tx,
        request_id: reqId,
        agora,
        fuso: 'America/Manaus',
        ip_origem: '203.0.113.10/32',
        publicar: async (e) => {
          const ev = criarEvento(
            { nome: e.nome, tenant_id: tenantId, agregado_id: e.agregado_id, ator: credId, request_id: reqId, payload: e.payload },
            agora,
          );
          return { ...ev, versao: await outbox.gravar(tx, ev) };
        },
        auditar: async (dados) => {
          await auditar(auditoria, tx, { tenant_id: tenantId, usuario_id: null, request_id: reqId }, dados, agora);
        },
        enfileirar: async (p) => {
          pedidos.push({ ...p, tenant_id: tenantId });
          return { id: randomUUID() };
        },
      };
      const resposta = await r.executar(ctx, {
        corpo: r.corpo ? r.corpo.parse(opcoes.corpo) : undefined,
        consulta: r.consulta ? r.consulta.parse(opcoes.consulta ?? {}) : undefined,
        params: opcoes.params ?? {},
        cabecalhos: Object.fromEntries(Object.entries(opcoes.cabecalhos ?? {}).map(([k, v]) => [k.toLowerCase(), v])),
        arquivos: {},
        todosArquivos: {},
      });
      return { resposta, pedidos };
    });
  }

  async function processarLote(loteId: string, opcoes: { repositorios?: typeof repositoriosSql; agora?: () => Date } = {}) {
    const exec = criarExecutorEntradaLote({
      repositorios: opcoes.repositorios ?? repositoriosSql,
      entrada: entradaSql,
      outbox,
      auditoria,
      fila,
      ...(opcoes.agora ? { agora: opcoes.agora } : {}),
    });
    const trabalho: Trabalho = {
      id: randomUUID(),
      tenant_id: tenantId,
      tipo: TRABALHO_ENTRADA_LOTE,
      payload: { lote_id: loteId },
      tentativas: 0,
    };
    return worker.comTenant(tenantId, (tx) => exec.executar(trabalho, tx));
  }

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    worker = efemero.banco('macuxierp_worker');
    tenantId = await criarTenant(efemero.admin, 'aud-p1-cadastros', ['cadastros']);
    credId = (
      await admin(
        `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
         VALUES ($1, 'conector-aud', decode($2, 'hex'), 'aaaa1111') RETURNING id`,
        [tenantId, 'aa'.repeat(32)],
      )
    )[0]!.id as string;
    await admin('GRANT SELECT, INSERT, UPDATE ON cadastros.entrada_forma TO macuxierp_app');

    // Filial padrão para testes de clientes (1D-04); municípios oficiais já são populados pelas migrações
    await chamarRest('POST', '/filiais', {
      corpo: {
        external_id: 'FIL-AUD-01',
        codigo: '01',
        nome: 'Matriz Auditoria',
        cnpj: '11222333000181',
        cidade: 'Manaus',
        uf: 'AM',
        logradouro: 'Av. Principal',
        numero: '100',
        bairro: 'Centro',
        cep: '69000000',
        crt: '3',
        regime_pis_cofins: 'nao_cumulativo',
        ativo: true,
      },
    });
  }, 240_000);

  afterAll(async () => {
    await efemero?.remover();
  });

  it('2B-02: BKO e PUT/PATCH /v1/prazos-pagamento preservam/preenchem forma_external_id, forma_codigo, forma_nome e forma_tpag', async () => {
    const bko = ambBko();

    // 1) Criar condição pelo BKO antes de existir entrada_forma: não pode gravar forma_external_id = NULL
    const postBko = await bko.chamar('POST', '/condicoes-pagamento', {
      sessao: gerente,
      corpo: {
        codigo: 'BOL3060',
        descricao: 'Boleto 30/60',
        forma_tpag: '15',
        prazos_dias: [30, 60],
        external_id: 'COND-BOL-3060',
      },
    });
    expect(postBko.status, JSON.stringify(postBko.corpo)).toBe(201);
    expect(postBko.corpo).toMatchObject({
      external_id: 'COND-BOL-3060',
      forma_external_id: 'BOLETO',
      forma_codigo: 'BOLETO',
      forma_nome: 'Boleto',
      forma_tpag: '15',
    });

    // 2) Simular condição legada já gravada no banco com forma_external_id = NULL (cenário exato da auditoria 2B-02)
    await admin(
      "UPDATE cadastros.condicao_pagamento SET forma_external_id = NULL, forma_codigo = NULL, forma_nome = NULL WHERE tenant_id = $1 AND external_id = 'COND-BOL-3060'",
      [tenantId],
    );

    // 3) Cadastrar forma via REST e atualizar o prazo via PUT /v1/prazos-pagamento/ext:COND-BOL-3060 informando forma_external_id
    const rForma = await chamarRest('PUT', '/formas-pagamento/:id', {
      params: { id: 'ext:FORMA-BOL' },
      corpo: { codigo: 'BOLETO', nome: 'Boleto Bancario', ativo: true },
    });
    expect(rForma.resposta.status).toBe(201);

    const condId = (postBko.corpo as { id: string }).id;

    // 3b) Atualizar o prazo via PUT por UUID (caminho `atualizarExistentePorUuid` citado no achado 2B-02) informando forma_external_id
    const rPutUuid = await chamarRest('PUT', '/prazos-pagamento/:id', {
      params: { id: condId },
      corpo: {
        codigo: 'BOL3060',
        descricao: 'Boleto 30/60 via UUID',
        forma_external_id: 'FORMA-BOL',
        prazos_dias: [30, 60],
        ativo: true,
      },
    });
    expect(rPutUuid.resposta.status).toBe(200);
    expect(rPutUuid.resposta.corpo).toMatchObject({
      id: condId,
      external_id: 'COND-BOL-3060',
      forma_external_id: 'FORMA-BOL',
      forma_codigo: 'BOLETO',
      forma_nome: 'Boleto Bancario',
      forma_tpag: '15',
    });

    // Simular novamente NULL e testar também PUT por `ext:` (caminho `gravarUnitario`)
    await admin(
      "UPDATE cadastros.condicao_pagamento SET forma_external_id = NULL, forma_codigo = NULL, forma_nome = NULL WHERE tenant_id = $1 AND external_id = 'COND-BOL-3060'",
      [tenantId],
    );

    const rPutPrazo = await chamarRest('PUT', '/prazos-pagamento/:id', {
      params: { id: 'ext:COND-BOL-3060' },
      corpo: {
        codigo: 'BOL3060',
        descricao: 'Boleto 30/60 Atualizado',
        forma_external_id: 'FORMA-BOL',
        prazos_dias: [30, 60],
        ativo: true,
      },
    });
    expect(rPutPrazo.resposta.status).toBe(200);
    expect(rPutPrazo.resposta.corpo).toMatchObject({
      external_id: 'COND-BOL-3060',
      forma_external_id: 'FORMA-BOL',
      forma_codigo: 'BOLETO',
      forma_nome: 'Boleto Bancario',
      forma_tpag: '15',
    });

    // Conferir direto no PG e no GET /v1/prazos-pagamento
    const rowDb = (
      await admin(
        "SELECT forma_external_id, forma_codigo, forma_nome, forma_tpag FROM cadastros.condicao_pagamento WHERE tenant_id = $1 AND external_id = 'COND-BOL-3060'",
        [tenantId],
      )
    )[0];
    expect(rowDb).toEqual({
      forma_external_id: 'FORMA-BOL',
      forma_codigo: 'BOLETO',
      forma_nome: 'Boleto Bancario',
      forma_tpag: '15',
    });

    // 4) PATCH parcial sem informar forma_external_id deve preservar a forma vinculada
    const rPatchPrazo = await chamarRest('PATCH', '/prazos-pagamento/:id', {
      params: { id: 'ext:COND-BOL-3060' },
      corpo: { descricao: 'Boleto 30/60 Patch' },
    });
    expect(rPatchPrazo.resposta.status).toBe(200);
    expect(rPatchPrazo.resposta.corpo).toMatchObject({
      descricao: 'Boleto 30/60 Patch',
      forma_external_id: 'FORMA-BOL',
      forma_codigo: 'BOLETO',
      forma_nome: 'Boleto Bancario',
      forma_tpag: '15',
    });

    // 5) Criar nova condição pelo BKO depois que FORMA-BOL existe em entrada_forma: deve vincular FORMA-BOL automaticamente
    const postBko2 = await bko.chamar('POST', '/condicoes-pagamento', {
      sessao: gerente,
      corpo: {
        codigo: 'BOL90',
        descricao: 'Boleto 90 dias',
        forma_tpag: '15',
        prazos_dias: [90],
        external_id: 'COND-BOL-90',
      },
    });
    expect(postBko2.status).toBe(201);
    expect(postBko2.corpo).toMatchObject({
      forma_external_id: 'FORMA-BOL',
      forma_codigo: 'BOLETO',
      forma_nome: 'Boleto Bancario',
      forma_tpag: '15',
    });

    // 6) PATCH no BKO trocando forma_tpag de 15 para 03 atualiza forma_external_id/codigo/nome
    const patchBko = await bko.chamar('PATCH', `/condicoes-pagamento/${(postBko2.corpo as { id: string }).id}`, {
      sessao: gerente,
      corpo: { forma_tpag: '03', prazos_dias: [30, 60] },
    });
    expect(patchBko.status).toBe(200);
    expect(patchBko.corpo).toMatchObject({
      forma_tpag: '03',
      forma_external_id: 'CARTAO_CREDITO',
      forma_codigo: 'CARTAO_CREDITO',
    });
  }, 90_000);

  it('1D-03: rejeita 2a forma_pagamento ativa com mesmo codigo enum (lote e REST) e aceita reenvio idempotente do mesmo external_id', async () => {
    // 1) Via lote: criar PIX-1 e tentar criar PIX-2 com mesmo código 'pix' (case-insensitive)
    const enviarLoteFormas = async (registros: unknown[], chave: string) => {
      const r = await chamarRest('POST', '/formas-pagamento/lotes', {
        corpo: { versao_contrato: 'v1', enviado_em: new Date().toISOString(), modo: 'delta', registros },
        cabecalhos: { 'idempotency-key': chave },
      });
      const aceito = LoteAceitoRest.parse(r.resposta.corpo);
      await processarLote(aceito.lote_id);
      const consulta = await chamarRest('GET', '/lotes/:id', { params: { id: aceito.lote_id } });
      return RespostaLoteRest.parse(consulta.resposta.corpo);
    };

    const agoraBase = Date.now();
    const iso = (offsetMs: number) => new Date(agoraBase + offsetMs).toISOString();

    const l1 = await enviarLoteFormas(
      [{ external_id: 'AUD-PIX-1', alterado_em: iso(-600_000), ativo: true, codigo: 'PIX', nome: 'PIX Principal' }],
      '1d03-lote-pix-1',
    );
    expect(l1).toMatchObject({ status: 'concluido', contagens: { novas: 1, com_erro: 0 } });

    // 2ª forma ativa com mesmo código enum 'pix' e outro external_id → rejeitada com erro estruturado claro
    const l2 = await enviarLoteFormas(
      [{ external_id: 'AUD-PIX-2', alterado_em: iso(-300_000), ativo: true, codigo: 'pix', nome: 'PIX Duplicado' }],
      '1d03-lote-pix-2',
    );
    expect(l2).toMatchObject({
      status: 'concluido_com_erros',
      contagens: { novas: 0, atualizadas: 0, inalteradas: 0, com_erro: 1 },
    });
    expect(l2.erros[0]).toMatchObject({
      external_id: 'AUD-PIX-2',
      campo: 'codigo',
      codigo: 'regra_invalida',
    });
    expect(l2.erros[0]?.mensagem).toContain('AUD-PIX-1');

    // Confirmar no PG que só existe 1 forma ativa com código PIX
    expect(
      await admin("SELECT external_id FROM cadastros.entrada_forma WHERE tenant_id = $1 AND upper(codigo) = 'PIX' AND deleted_at IS NULL AND ativo = true", [tenantId]),
    ).toEqual([{ external_id: 'AUD-PIX-1' }]);

    // Reenvio idempotente do MESMO external_id (AUD-PIX-1) → sucesso!
    const l3 = await enviarLoteFormas(
      [{ external_id: 'AUD-PIX-1', alterado_em: iso(-60_000), ativo: true, codigo: 'PIX', nome: 'PIX Renomeado' }],
      '1d03-lote-pix-3',
    );
    expect(l3).toMatchObject({ status: 'concluido', contagens: { novas: 0, atualizadas: 1, com_erro: 0 } });

    // 2) Via API REST unitária: POST/PUT de 2ª forma ativa com mesmo código ('PIX') → 409 CONFLITO estruturado
    await expect(
      chamarRest('PUT', '/formas-pagamento/:id', {
        params: { id: 'ext:AUD-PIX-REST-DUP' },
        corpo: { codigo: 'PIX', nome: 'PIX Duplicado REST', ativo: true },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });

    // PUT no MESMO external_id ('AUD-PIX-1') → 200 OK idempotente
    const rMesmo = await chamarRest('PUT', '/formas-pagamento/:id', {
      params: { id: 'ext:AUD-PIX-1' },
      corpo: { codigo: 'PIX', nome: 'PIX REST Ok', ativo: true },
    });
    expect(rMesmo.resposta.status).toBe(200);

    // 3) Após inativar AUD-PIX-1 (DELETE), nova forma AUD-PIX-2 com código PIX passa a ser aceita
    const rDel = await chamarRest('DELETE', '/formas-pagamento/:id', { params: { id: 'ext:AUD-PIX-1' } });
    expect(rDel.resposta.status).toBe(200);

    const rNovaAposDel = await chamarRest('PUT', '/formas-pagamento/:id', {
      params: { id: 'ext:AUD-PIX-2' },
      corpo: { codigo: 'PIX', nome: 'PIX Substituto', ativo: true },
    });
    expect(rNovaAposDel.resposta.status).toBe(201);
  }, 90_000);

  it('1D-04: carga em lote grande de clientes com linhas válidas + erro de domínio + fallback de banco preserva isolamento, velocidade e concluido_em real', async () => {
    const TOTAL_VALIDOS = 320; // atravessa 4 blocos de 100 linhas
    const registros: Record<string, unknown>[] = [];
    const baseData = Date.now() - 1_000_000;

    for (let i = 1; i <= TOTAL_VALIDOS; i++) {
      // Mistura 2 linhas com erro de domínio (CPF inválido) nos blocos 1 e 3
      if (i === 50 || i === 250) {
        registros.push({
          external_id: `CLI-INV-DOM-${i}`,
          alterado_em: new Date(baseData + i * 1000).toISOString(),
          ativo: true,
          documento: '11111111111', // CPF inválido (erro de domínio)
          razao_social: `Cliente Invalido ${i}`,
          filial_external_id: 'FIL-AUD-01',
          limite_credito_cents: 0,
          endereco: { logradouro: 'Rua Teste', numero: String(i), bairro: 'Centro', cidade: 'Manaus', uf: 'AM', cep: '69000000' },
        });
      }
      registros.push({
        external_id: `CLI-LOTE-${String(i).padStart(4, '0')}`,
        alterado_em: new Date(baseData + i * 1000 + 500).toISOString(),
        ativo: true,
        documento: cpfValidoSintetico(i),
        razao_social: `Cliente Sintetico ${i}`,
        filial_external_id: 'FIL-AUD-01',
        limite_credito_cents: 0,
        endereco: { logradouro: 'Rua das Flores', numero: String(i), bairro: 'Centro', cidade: 'Manaus', uf: 'AM', cep: '69000000' },
      });
    }

    // Força 1 exceção real de banco na linha CLI-LOTE-0150 (meio do 2º bloco) para provar o ROLLBACK do bloco + fallback linha a linha!
    let falhouUmaVezNoBloco = false;
    let savepointsBloco = 0;
    let savepointsLinha = 0;
    const reposComFalhaControlada = (tx: Transacao) => {
      const base = repositoriosSql(tx);
      const spBlocoOrig = base.carga.comSavepointBloco!.bind(base.carga);
      const spLinhaOrig = base.carga.comSavepoint.bind(base.carga);
      base.carga.comSavepointBloco = (fn) => {
        savepointsBloco += 1;
        return spBlocoOrig(fn);
      };
      base.carga.comSavepoint = (fn) => {
        savepointsLinha += 1;
        return spLinhaOrig(fn);
      };
      const inserirOrig = base.clientes.inserir.bind(base.clientes);
      base.clientes.inserir = async (dados) => {
        if (dados.external_id === 'CLI-LOTE-0150') {
          falhouUmaVezNoBloco = true;
          throw new ErroApi(409, 'CONFLITO', 'Conflito simulado de banco na linha 150');
        }
        return inserirOrig(dados);
      };
      return base;
    };

    const rPost = await chamarRest('POST', '/clientes/lotes', {
      corpo: { versao_contrato: 'v1', enviado_em: new Date().toISOString(), modo: 'delta', registros },
      cabecalhos: { 'idempotency-key': '1d04-lote-320-clientes' },
    });
    const aceito = LoteAceitoRest.parse(rPost.resposta.corpo);

    const inicioReal = Date.now();
    await processarLote(aceito.lote_id, { repositorios: reposComFalhaControlada });
    const duracaoMs = Date.now() - inicioReal;

    expect(falhouUmaVezNoBloco).toBe(true);
    // 322 registros em blocos de 100 = 4 SAVEPOINTs de bloco; apenas o 2º bloco (100 linhas) cai no fallback linha a linha (nunca 320 individuais!)
    expect(savepointsBloco).toBe(4);
    expect(savepointsLinha).toBe(100);

    const consulta = await chamarRest('GET', '/lotes/:id', { params: { id: aceito.lote_id } });
    const res = RespostaLoteRest.parse(consulta.resposta.corpo);

    // 320 válidos - 1 que falhou no banco (CLI-LOTE-0150) = 319 gravados; 2 erros de domínio + 1 erro de banco = 3 com erro
    expect(res.status).toBe('concluido_com_erros');
    expect(res.contagens).toMatchObject({
      recebidas: TOTAL_VALIDOS + 2,
      novas: TOTAL_VALIDOS - 1,
      com_erro: 3,
    });
    expect(res.erros.map((e) => e.external_id).sort()).toEqual(['CLI-INV-DOM-250', 'CLI-INV-DOM-50', 'CLI-LOTE-0150']);

    // Verificar persistência real no PostgreSQL (clientes + endereços + ausência dos 3 inválidos)
    const countClientes = Number(
      (await admin("SELECT count(*)::int AS n FROM cadastros.cliente WHERE tenant_id = $1 AND external_id LIKE 'CLI-LOTE-%'", [tenantId]))[0]!.n,
    );
    const countEnderecos = Number(
      (
        await admin(
          `SELECT count(*)::int AS n FROM cadastros.cliente_endereco e
             JOIN cadastros.cliente c ON c.id = e.cliente_id
            WHERE c.tenant_id = $1 AND c.external_id LIKE 'CLI-LOTE-%'`,
          [tenantId],
        )
      )[0]!.n,
    );
    expect(countClientes).toBe(TOTAL_VALIDOS - 1);
    expect(countEnderecos).toBe(TOTAL_VALIDOS - 1);

    // Verificar `concluido_em >= processado_em` real (não congelado no início!)
    const tempos = (
      await admin('SELECT processado_em, concluido_em FROM cadastros.entrada_lote WHERE id = $1', [aceito.lote_id])
    )[0] as { processado_em: Date; concluido_em: Date };
    expect(tempos.processado_em).toBeInstanceOf(Date);
    expect(tempos.concluido_em).toBeInstanceOf(Date);
    expect(tempos.concluido_em.getTime()).toBeGreaterThan(tempos.processado_em.getTime());

    // Mesmo com rollback + fallback de 1 bloco inteiro de 100 linhas, 320 clientes concluem bem abaixo do patamar antigo (~50s+)
    expect(duracaoMs).toBeLessThan(30_000);
  }, 90_000);
});
