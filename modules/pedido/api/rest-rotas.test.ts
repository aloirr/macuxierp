/**
 * Testes de contrato e comportamento das rotas REST `/v1/pedidos` em memória (T-0168 Fase 3A, ADR 0027):
 * reproduz o pipeline do `montarApiRest` (`autorizarAcessoApiRest`, validação Zod, `Idempotency-Key`, `exigirIdentificadorRest`),
 * cobrindo matriz de escopos (`403 ESCOPO_INSUFICIENTE`), `GET` delta, `GET /:id` UUID vs `ext:`, `GET /:id/retorno`,
 * `POST` idempotente, `PATCH` controlado, `POST /:id/cancelar`, `DELETE` lógico e regras `RN-PED-*` / `RN-INF-*`.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { criarAmbienteRestMemoria } from './apoio-teste-rest';
import { idFaturadoDaNota, idRecuoDaNota } from './eventos';
import { IDS, pedidoManual, prazoDoCliente, prepararCadastros, unidadeDoProduto } from './fixtures-teste';
import { dependenciasEmMemoria } from './memoria';
import { criarRotasApiRest } from './rest-rotas';

const AGORA = new Date('2026-12-04T12:00:00.000Z');

describe('API REST Central /v1/pedidos (T-0168 Fase 3A, memória)', () => {
  let env: ReturnType<typeof dependenciasEmMemoria>;
  let api: ReturnType<typeof criarAmbienteRestMemoria>;

  beforeEach(() => {
    env = dependenciasEmMemoria();
    prepararCadastros(env.cadastros);
    env.armazem.relogio.agora = AGORA;
    api = criarAmbienteRestMemoria(criarRotasApiRest(env.deps), AGORA);
  });

  it('declara exatamente o catálogo operacional de /v1/pedidos sem /v1/pedidos/lotes e sem PUT', () => {
    const rotas = criarRotasApiRest(env.deps);
    const assinaturas = rotas.map((r) => `${r.metodo} ${r.caminho}`).sort();
    expect(assinaturas).toEqual([
      'DELETE /pedidos/:id',
      'GET /pedidos',
      'GET /pedidos/:id',
      'GET /pedidos/:id/retorno',
      'PATCH /pedidos/:id',
      'POST /pedidos',
      'POST /pedidos/:id/cancelar',
      'POST /pedidos/:id/retorno',
      'POST /pedidos/simular-impostos',
    ]);
    expect(rotas.every((r) => r.recurso === 'pedidos' && (r.acao === 'ler' || r.acao === 'escrever'))).toBe(true);
  });

  it('RN-INF-16: bloqueia 403 ESCOPO_INSUFICIENTE, MODULO_INATIVO e EMPRESA_INATIVA na ordem oficial', async () => {
    const rSemLer = await api.chamar('GET', '/pedidos', { escopos: ['pedidos:escrever'] });
    expect(rSemLer.status).toBe(403);
    expect(rSemLer.corpo).toMatchObject({ codigo: 'ESCOPO_INSUFICIENTE', detalhes: { recurso: 'pedidos', escopo_requerido: 'pedidos:ler' } });

    const rSemEscrever = await api.chamar('POST', '/pedidos', {
      escopos: ['pedidos:ler'],
      cabecalhos: { 'idempotency-key': 'idem-escopo-1' },
      corpo: pedidoManual(),
    });
    expect(rSemEscrever.status).toBe(403);
    expect(rSemEscrever.corpo).toMatchObject({ codigo: 'ESCOPO_INSUFICIENTE', detalhes: { recurso: 'pedidos', escopo_requerido: 'pedidos:escrever' } });

    const rSemModulo = await api.chamar('GET', '/pedidos', { modulosLicenciados: ['core', 'cadastros'] });
    expect(rSemModulo.status).toBe(403);
    expect(rSemModulo.corpo.codigo).toBe('MODULO_INATIVO');

    const rEmpresaInativa = await api.chamar('GET', '/pedidos', { situacaoEmpresa: 'suspenso' });
    expect(rEmpresaInativa.status).toBe(403);
    expect(rEmpresaInativa.corpo.codigo).toBe('EMPRESA_INATIVA');
  });

  it('POST /v1/pedidos cria pedido com validação de domínio, rateio, desconto_liquido_centavos, Location e idempotência', async () => {
    const semChave = await api.chamar('POST', '/pedidos', { corpo: pedidoManual() });
    expect(semChave.status).toBe(400);

    const corpo = pedidoManual({
      external_id: 'EXT-ECOM-100',
      observacao: 'Pedido e-commerce',
      desconto_valor_centavos: 100,
      ajuste_em: 'valor',
      itens: [
        { produto_id: IDS.produto1, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 50 },
        { produto_id: IDS.produto2, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 0 },
      ],
    });
    const criado = await api.chamar('POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'idem-post-100' }, corpo });
    expect(criado.status).toBe(201);
    expect(criado.cabecalhos?.location).toBe(`/v1/pedidos/${criado.corpo.id}`);
    expect(criado.corpo).toMatchObject({
      external_id: 'EXT-ECOM-100',
      status: 'em_analise', // desconto de 50 + rateio passa de 5% (500 bp)
      ativo: true,
      total_centavos: 1850,
      total_cents: 1850,
      faturamento: { status: 'nao_faturado', saldo_a_faturar_centavos: 1850, percentual_faturado_bp: 0 },
    });
    // RN-PED-10 (2): desconto_liquido_centavos = desconto_item + desconto_rateado - acrescimo_rateado
    expect(criado.corpo.itens[0].desconto_liquido_centavos + criado.corpo.itens[1].desconto_liquido_centavos).toBe(150);

    // Replay pela mesma Idempotency-Key
    const replay = await api.chamar('POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'idem-post-100' }, corpo });
    expect(replay.status).toBe(201);
    expect(replay.repetida).toBe(true);
    expect(replay.corpo.id).toBe(criado.corpo.id);

    // Nova Idempotency-Key com mesmo external_id e mesmo conteúdo -> 200 OK (RN-PED-01)
    const mesmoExt = await api.chamar('POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'idem-post-101' }, corpo });
    expect(mesmoExt.status).toBe(200);
    expect(mesmoExt.corpo.id).toBe(criado.corpo.id);

    // Nova Idempotency-Key com mesmo external_id e conteúdo diferente -> 409 CONFLITO (RN-PED-01)
    const conflito = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-post-102' },
      corpo: { ...corpo, observacao: 'alterada' },
    });
    expect(conflito.status).toBe(409);
    expect(conflito.corpo.codigo).toBe('CONFLITO');
  });

  it('POST /v1/pedidos aceita alias *_cents e formato origem=fdv com pedido_uuid e RN-PED-11', async () => {
    const rFdv = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-fdv-001' },
      corpo: {
        origem: 'fdv',
        external_id: IDS.pedidoFdv,
        filial_id: IDS.filial,
        cliente_id: IDS.cliente,
        vendedor_id: IDS.vendedor,
        condicao_pagamento_id: IDS.condicao30,
        total_informado_cents: 2100,
        itens: [{ produto_id: IDS.produto1, quantidade: 20_000, preco_unitario_cents: 1000, desconto_cents: 0 }],
      },
    });
    expect(rFdv.status).toBe(201);
    expect(rFdv.corpo).toMatchObject({
      origem: 'fdv',
      external_id: IDS.pedidoFdv,
      status: 'aprovado',
      total_centavos: 2000,
      total_cents: 2000,
      divergencia_total_centavos: 100,
    });
  });

  it('POST /v1/pedidos devolve 422 nas regras de domínio (RN-PED-09, RN-PED-07, RN-CAD-17, RN-PED-03)', async () => {
    // RN-PED-09: desconto % e acréscimo % juntos
    const r09 = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-rn-09' },
      corpo: pedidoManual({ desconto_pct_bp: 500, acrescimo_pct_bp: 200 }),
    });
    expect(r09.status).toBe(422);
    expect(r09.corpo.codigo).toBe('RN-PED-09');

    // RN-PED-03: desconto maior que valor do item
    const r03 = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-rn-03' },
      corpo: pedidoManual({ itens: [{ produto_id: IDS.produto1, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 2000 }] }),
    });
    expect(r03.status).toBe(422);
    expect(r03.corpo.codigo).toBe('RN-PED-03');

    // RN-CAD-17: fração em unidade UN
    unidadeDoProduto(env.cadastros, IDS.produto1, 'UN');
    const r17 = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-rn-17' },
      corpo: pedidoManual({ itens: [{ produto_id: IDS.produto1, quantidade: 15_000, preco_unitario_centavos: 1000, desconto_centavos: 0 }] }),
    });
    expect(r17.status).toBe(422);
    expect(r17.corpo.codigo).toBe('RN-CAD-17');

    // RN-PED-07: prazo acima do permitido ao cliente
    prazoDoCliente(env.cadastros, 15);
    const r07 = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-rn-07' },
      corpo: pedidoManual(),
    });
    expect(r07.status).toBe(422);
    expect(r07.corpo.codigo).toBe('RN-PED-07');
  });

  it('RN-INF-24: GET /v1/pedidos/:id e /retorno resolvem UUID e ext:<external_id> sem fallback silencioso', async () => {
    // Pedido cujo external_id é um UUID (caso real do Macuxi FDV)
    const r = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-ext-uuid' },
      corpo: pedidoManual({ external_id: IDS.pedidoFdv }),
    });
    expect(r.status).toBe(201);

    // Por UUID primário -> 200
    const porId = await api.chamar('GET', `/pedidos/${r.corpo.id}`);
    expect(porId.status).toBe(200);
    expect(porId.corpo.id).toBe(r.corpo.id);

    // Por ext:<uuid> -> 200
    const porExt = await api.chamar('GET', `/pedidos/ext:${IDS.pedidoFdv}`);
    expect(porExt.status).toBe(200);
    expect(porExt.corpo.id).toBe(r.corpo.id);

    // Sem prefixo ext: passando o external_id (que é UUID!) -> 404 (NUNCA fallback!)
    const semPrefixo = await api.chamar('GET', `/pedidos/${IDS.pedidoFdv}`);
    expect(semPrefixo.status).toBe(404);
    expect(semPrefixo.corpo.codigo).toBe('NAO_ENCONTRADO');

    // Formato inválido -> 400 VALIDACAO
    const invalido = await api.chamar('GET', '/pedidos/nao-eh-uuid');
    expect(invalido.status).toBe(400);
    expect(invalido.corpo.codigo).toBe('VALIDACAO');

    // GET /v1/pedidos/:id/retorno por ext:
    const ret = await api.chamar('GET', `/pedidos/ext:${IDS.pedidoFdv}/retorno`);
    expect(ret.status).toBe(200);
    expect(ret.corpo).toMatchObject({
      id: r.corpo.id,
      external_id: IDS.pedidoFdv,
      status: 'aprovado',
      faturamento: { status: 'nao_faturado', valor_faturado_cents: 0 },
    });
  });

  it('retorna cada NF aplicada em ordem, com parcelas, estorno e replay estável pelos dois identificadores', async () => {
    const nota = (numero: number, quantidade: number, total_centavos: number, minuto: number) => ({
      id: `00000000-0000-4000-8000-${String(numero).padStart(12, '0')}`,
      numero,
      serie: 2,
      chave_acesso: String(numero).padStart(44, '0'),
      emitida_em: '2026-12-04T12:00:00.000Z',
      ocorrido_em: `2026-12-04T12:0${minuto}:00.000Z`,
      cancelada_em: null as string | null,
      total_centavos,
      itens: [{ sequencia: 1, produto_id: IDS.produto1, quantidade, valor_centavos: total_centavos }],
    });
    const primeira = nota(101, 10_000, 1000, 1);
    const segunda = nota(102, 10_000, 1000, 2);
    const terceira = nota(103, 10_000, 1000, 3);
    const pendente = nota(104, 10_000, 1000, 4);
    const notas = [primeira, segunda, terceira, pendente];
    env.deps.notas = { ...env.deps.notas, notasFiscais: async () => notas };
    env.cadastros.produtosPorId.get(IDS.produto1)!.external_id = 'PROD-EXTERNO-01';
    const criado = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-fdv-fiscal' },
      corpo: {
        ...pedidoManual({
          external_id: IDS.pedidoFdv,
          vendedor_id: IDS.vendedor,
          itens: [{ produto_id: IDS.produto1, quantidade: 30_000, preco_unitario_centavos: 1000, desconto_centavos: 0 }],
        }),
        origem: 'fdv',
      },
    });
    expect(criado.status).toBe(201);
    const pedido = env.armazem.pedidos.find((p) => p.id === criado.corpo.id)!;
    env.cadastros.produtosPorId.get(IDS.produto1)!.external_id = 'PROD-CODIGO-ALTERADO';
    const evento = (id: string, de: typeof pedido.status, para: typeof pedido.status, horario: string) => {
      env.armazem.eventos.push({
        id, pedido_id: pedido.id, de, para, ator_tipo: 'sistema', ator_id: null,
        motivo_codigo: null, motivo_texto: null, pendencias: null, evento_id: id, ocorrido_em: new Date(horario),
      });
    };
    evento(idFaturadoDaNota(primeira.id), 'aprovado', 'faturado_parcial', primeira.ocorrido_em);
    evento(idFaturadoDaNota(segunda.id), 'faturado_parcial', 'faturado_parcial', segunda.ocorrido_em);
    evento(idFaturadoDaNota(terceira.id), 'faturado_parcial', 'faturado', terceira.ocorrido_em);
    pedido.status = 'faturado';
    pedido.itens[0]!.quantidade_faturada = 30_000;
    pedido.valor_faturado_centavos = 3000;

    const porExt = await api.chamar('GET', `/pedidos/ext:${IDS.pedidoFdv}/retorno`);
    expect(porExt.status).toBe(200);
    expect(porExt.corpo.retornos_fiscais).toEqual(notas.slice(0, 3).map((n, i) => ({
      status: i < 2 ? 'faturado_parcial' : 'faturado_total',
      numero_erp: criado.corpo.numero_erp,
      ocorrido_em: n.ocorrido_em,
      nota: { numero: String(n.numero), serie: '2', chave_acesso: n.chave_acesso, emitida_em: n.emitida_em, total_cents: n.total_centavos },
      itens_faturados: [{ sequencia: 1, produto_external_id: 'PROD-EXTERNO-01', quantidade: 1, valor_cents: 1000 }],
    })));
    const porId = await api.chamar('GET', `/pedidos/${pedido.id}`);
    expect(porId.corpo.retornos_fiscais).toEqual(porExt.corpo.retornos_fiscais);

    segunda.cancelada_em = '2026-12-04T12:05:00.000Z';
    const antesDoRecuo = await api.chamar('GET', `/pedidos/ext:${IDS.pedidoFdv}/retorno`);
    expect(antesDoRecuo.corpo.retornos_fiscais).toEqual(porExt.corpo.retornos_fiscais);
    evento(idRecuoDaNota(segunda.id), 'faturado', 'faturado_parcial', segunda.cancelada_em);
    pedido.status = 'faturado_parcial';
    pedido.itens[0]!.quantidade_faturada = 20_000;
    pedido.valor_faturado_centavos = 2000;
    const estornado = await api.chamar('GET', `/pedidos/ext:${IDS.pedidoFdv}/retorno`);
    expect(estornado.corpo.status).toBe('faturado_parcial');
    expect(estornado.corpo.retornos_fiscais).toEqual([
      ...porExt.corpo.retornos_fiscais,
      {
        status: 'faturamento_estornado',
        numero_erp: criado.corpo.numero_erp,
        ocorrido_em: segunda.cancelada_em,
        nota: porExt.corpo.retornos_fiscais[1].nota,
        estorno_nota: {
          numero_nf: '102', serie_nf: '2', cancelada_em: segunda.cancelada_em,
          itens: [{ sequencia: 1, produto_external_id: 'PROD-EXTERNO-01', quantidade: 1, valor_cents: 1000 }],
        },
      },
    ]);
    const replay = await api.chamar('GET', `/pedidos/ext:${IDS.pedidoFdv}/retorno`);
    expect(replay.corpo.retornos_fiscais).toEqual(estornado.corpo.retornos_fiscais);

    // Pedidos legados não têm a chave retratada; ainda podem usar a chave do cadastro atual.
    delete pedido.itens[0]!.produto_retrato.external_id;
    const legado = await api.chamar('GET', `/pedidos/ext:${IDS.pedidoFdv}/retorno`);
    expect(legado.corpo.retornos_fiscais[0].itens_faturados[0].produto_external_id).toBe('PROD-CODIGO-ALTERADO');
  });

  it('GET /v1/pedidos lista com cursor delta opaco, alterado_desde, filtros e incluir_inativos', async () => {
    const p1 = await api.chamar('POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'idem-lista-1' }, corpo: pedidoManual({ external_id: 'L-1' }) });
    const p2 = await api.chamar('POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'idem-lista-2' }, corpo: pedidoManual({ external_id: 'L-2' }) });
    const p3 = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-lista-3' },
      corpo: pedidoManual({ external_id: 'L-3', condicao_pagamento_id: null }), // entra em_analise
    });
    expect([p1.status, p2.status, p3.status]).toEqual([201, 201, 201]);

    // Paginação com limite=2
    const pag1 = await api.chamar('GET', '/pedidos', { consulta: { limite: 2 } });
    expect(pag1.status).toBe(200);
    expect(pag1.corpo.itens).toHaveLength(2);
    expect(pag1.corpo.tem_mais).toBe(true);
    expect(pag1.corpo.proximo_cursor).toBeTruthy();

    const pag2 = await api.chamar('GET', '/pedidos', { consulta: { limite: 2, cursor: pag1.corpo.proximo_cursor } });
    expect(pag2.status).toBe(200);
    expect(pag2.corpo.itens).toHaveLength(1);
    expect(pag2.corpo.tem_mais).toBe(false);
    expect(pag2.corpo.proximo_cursor).toBeNull();

    const idsColetados = [...pag1.corpo.itens, ...pag2.corpo.itens].map((x: { id: string }) => x.id);
    expect(idsColetados).toEqual([p1.corpo.id, p2.corpo.id, p3.corpo.id]);

    // Filtro status=em_analise
    const emAnalise = await api.chamar('GET', '/pedidos', { consulta: { status: 'em_analise' } });
    expect(emAnalise.corpo.itens.map((x: { id: string }) => x.id)).toEqual([p3.corpo.id]);

    // Filtro alterado_desde
    const desde = await api.chamar('GET', '/pedidos', { consulta: { alterado_desde: p3.corpo.updated_at } });
    expect(desde.corpo.itens.map((x: { id: string }) => x.id)).toEqual([p3.corpo.id]);
  });

  it('PATCH /v1/pedidos/:id aplica regras RN-PED-02/03 e bloqueia pedidos faturados/cancelados', async () => {
    // Pedido em_analise (desconto acima do máximo, não bloqueante)
    const emAnalise = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-patch-1' },
      corpo: pedidoManual({ external_id: 'PATCH-1', itens: [{ produto_id: IDS.produto1, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 200 }] }),
    });
    expect(emAnalise.corpo.status).toBe('em_analise');

    // Atualiza observação
    const rObs = await api.chamar('PATCH', '/pedidos/ext:PATCH-1', { corpo: { observacao: 'Observação atualizada' } });
    expect(rObs.status).toBe(200);
    expect(rObs.corpo.observacao).toBe('Observação atualizada');

    // Aprova com justificativa (pendência não-bloqueante)
    const rAprov = await api.chamar('PATCH', '/pedidos/ext:PATCH-1', { corpo: { status: 'aprovado', justificativa: 'Aprovado pela gerência' } });
    expect(rAprov.status).toBe(200);
    expect(rAprov.corpo.status).toBe('aprovado');

    // Tentar faturar via PATCH -> 422 RN-PED-02
    const rFat = await api.chamar('PATCH', '/pedidos/ext:PATCH-1', { corpo: { status: 'faturado' } });
    expect(rFat.status).toBe(422);
    expect(rFat.corpo.codigo).toBe('RN-PED-02');

    // PATCH com observacao + status cancelado sem motivo válido -> 400 sem gravar observacao nem auditoria
    const audAntes = api.auditoria.length;
    const rSemMotivo = await api.chamar('PATCH', '/pedidos/ext:PATCH-1', {
      corpo: { observacao: 'Não deve persistir', status: 'cancelado' },
    });
    expect(rSemMotivo.status).toBe(400);
    expect(rSemMotivo.corpo.codigo).toBe('VALIDACAO');
    expect(api.auditoria.length).toBe(audAntes);
    expect((await api.chamar('GET', '/pedidos/ext:PATCH-1')).corpo.observacao).toBe('Observação atualizada');

    // Cancelar via PATCH
    const rCanc = await api.chamar('PATCH', '/pedidos/ext:PATCH-1', { corpo: { status: 'cancelado', motivo: 'Cancelado pelo integrador' } });
    expect(rCanc.status).toBe(200);
    expect(rCanc.corpo.status).toBe('cancelado');

    // Alterar pedido já cancelado -> 422 RN-PED-02
    const rPosCanc = await api.chamar('PATCH', '/pedidos/ext:PATCH-1', { corpo: { observacao: 'Tentativa indevida' } });
    expect(rPosCanc.status).toBe(422);
    expect(rPosCanc.corpo.codigo).toBe('RN-PED-02');
  });

  it('POST /v1/pedidos/:id/cancelar e DELETE /v1/pedidos/:id (exclusão lógica) respeitam RN-PED-02 e RN-INF-18', async () => {
    const p1 = await api.chamar('POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'idem-del-1' }, corpo: pedidoManual({ external_id: 'DEL-1' }) });
    const p2 = await api.chamar('POST', '/pedidos', { cabecalhos: { 'idempotency-key': 'idem-del-2' }, corpo: pedidoManual({ external_id: 'DEL-2' }) });

    // POST /cancelar com formato { motivo } do Simulador/OpenAPI
    const rCanc = await api.chamar('POST', '/pedidos/ext:DEL-1/cancelar', {
      cabecalhos: { 'idempotency-key': 'idem-canc-1' },
      corpo: { motivo: 'Solicitado pelo cliente no portal' },
    });
    expect(rCanc.status).toBe(200);
    expect(rCanc.corpo.status).toBe('cancelado');

    // DELETE lógico em pedido aprovado -> cancela com motivo honesto ('outro' / 'Inativado via API REST') e marca deleted_at
    const rDel = await api.chamar('DELETE', '/pedidos/ext:DEL-2');
    expect(rDel.status).toBe(200);
    expect(rDel.corpo).toMatchObject({ id: p2.corpo.id, external_id: 'DEL-2' });
    expect(rDel.corpo.deleted_at).toBeTruthy();

    const retDel = await api.chamar('GET', `/pedidos/${p2.corpo.id}/retorno`);
    expect(retDel.status).toBe(200);
    expect(retDel.corpo).toMatchObject({
      status: 'cancelado',
      ativo: false,
      motivo_codigo: 'outro',
      motivo_texto: 'Inativado via API REST',
    });

    // POST /v1/pedidos reutilizando external_id de pedido inativado -> 409 CONFLITO explícito (nunca "tente de novo")
    const rReusoInativo = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-reuso-inativo' },
      corpo: pedidoManual({ external_id: 'DEL-2' }),
    });
    expect(rReusoInativo.status).toBe(409);
    expect(rReusoInativo.corpo.codigo).toBe('CONFLITO');
    expect(rReusoInativo.corpo.mensagem).toContain('inativado');

    // Mesmo caso para origem=fdv após inativar pedido FDV
    const pFdv = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-del-fdv-1' },
      corpo: {
        origem: 'fdv',
        external_id: IDS.pedidoFdv,
        filial_id: IDS.filial,
        cliente_id: IDS.cliente,
        vendedor_id: IDS.vendedor,
        condicao_pagamento_id: IDS.condicao30,
        total_informado_cents: 1000,
        itens: [{ produto_id: IDS.produto1, quantidade: 10_000, preco_unitario_cents: 1000, desconto_cents: 0 }],
      },
    });
    expect(pFdv.status).toBe(201);
    expect((await api.chamar('DELETE', `/pedidos/ext:${IDS.pedidoFdv}`)).status).toBe(200);
    const rReusoFdv = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-del-fdv-2' },
      corpo: {
        origem: 'fdv',
        external_id: IDS.pedidoFdv,
        filial_id: IDS.filial,
        cliente_id: IDS.cliente,
        vendedor_id: IDS.vendedor,
        condicao_pagamento_id: IDS.condicao30,
        total_informado_cents: 1000,
        itens: [{ produto_id: IDS.produto1, quantidade: 10_000, preco_unitario_cents: 1000, desconto_cents: 0 }],
      },
    });
    expect(rReusoFdv.status).toBe(409);
    expect(rReusoFdv.corpo.codigo).toBe('CONFLITO');
    expect(rReusoFdv.corpo.mensagem).toContain('inativado');

    // DELETE repetido com Prefer: return=minimal -> 204 idempotente
    const rDel2 = await api.chamar('DELETE', `/pedidos/${p2.corpo.id}`, { cabecalhos: { prefer: 'return=minimal' } });
    expect(rDel2.status).toBe(204);

    // Sem incluir_inativos: DEL-2 some da lista; com incluir_inativos=true: reaparece com ativo=false e deleted_at
    const listaAtivos = await api.chamar('GET', '/pedidos');
    expect(listaAtivos.corpo.itens.map((x: { id: string }) => x.id)).toEqual([p1.corpo.id]);
    const listaTodos = await api.chamar('GET', '/pedidos', { consulta: { incluir_inativos: true } });
    const inativo = listaTodos.corpo.itens.find((x: { id: string }) => x.id === p2.corpo.id);
    expect(inativo).toMatchObject({ id: p2.corpo.id, status: 'cancelado', ativo: false });
    expect(inativo.deleted_at).toBeTruthy();

    // Pedido com faturamento fiscal (faturado, faturado_parcial ou cancelado com valor_faturado_centavos > 0) nunca pode ser inativado (422 RN-PED-02)
    for (const caso of [
      { ext: 'DEL-FAT', status: 'faturado' as const, faturado: 1000 },
      { ext: 'DEL-PARC', status: 'faturado_parcial' as const, faturado: 500 },
      { ext: 'DEL-CANC-FAT', status: 'cancelado' as const, faturado: 500 },
    ]) {
      const pCaso = await api.chamar('POST', '/pedidos', {
        cabecalhos: { 'idempotency-key': `idem-${caso.ext}` },
        corpo: pedidoManual({ external_id: caso.ext }),
      });
      const gravado = env.armazem.pedidos.find((x) => x.id === pCaso.corpo.id)!;
      gravado.status = caso.status;
      gravado.valor_faturado_centavos = caso.faturado;
      const rDelBloq = await api.chamar('DELETE', `/pedidos/ext:${caso.ext}`);
      expect(rDelBloq.status).toBe(422);
      expect(rDelBloq.corpo.codigo).toBe('RN-PED-02');
      expect(gravado.deleted_at).toBeNull();
    }
  });

  it('T-0220: POST e GET /v1/pedidos/:id/retorno persistem e devolvem posicao_operacional, criticas e itens_cortados', async () => {
    const p = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'idem-t0220-1' },
      corpo: pedidoManual({ external_id: 'RET-OP-1' }),
    });
    expect(p.status).toBe(201);

    // Antes de gravar posição explícita: deriva de status (aprovado -> liberado) e listas vazias
    const antes = await api.chamar('GET', '/pedidos/ext:RET-OP-1/retorno');
    expect(antes.status).toBe(200);
    expect(antes.corpo).toMatchObject({
      status: 'aprovado',
      posicao_operacional: 'liberado',
      criticas: [],
      itens_cortados: [],
    });

    const criticas = [
      {
        codigo: 'LIMITE_CREDITO_EXCEDIDO',
        severidade: 'aviso',
        mensagem: 'Cliente acima de 80% do limite',
        registrado_em: '2026-12-01T14:00:00.000Z',
      },
      {
        codigo: 'ESTOQUE_PARCIAL',
        severidade: 'erro',
        mensagem: 'Saldo insuficiente no depósito principal',
        sequencia_item: 1,
        registrado_em: '2026-12-01T14:01:00.000Z',
      },
    ];
    const itensCortados = [
      {
        sequencia: 1,
        produto_external_id: 'PROD-01',
        quantidade_pedida: 10,
        quantidade_atendida: 6,
        quantidade_cortada: 4,
        motivo: 'Falta de estoque no lote atual',
      },
    ];

    const postRet = await api.chamar('POST', '/pedidos/ext:RET-OP-1/retorno', {
      corpo: {
        posicao_operacional: 'em_separacao',
        criticas,
        itens_cortados: itensCortados,
      },
    });
    expect(postRet.status).toBe(200);
    expect(postRet.corpo).toMatchObject({
      posicao_operacional: 'em_separacao',
      criticas,
      itens_cortados: itensCortados,
    });

    // GET detalhe e GET retorno refletem os dados gravados
    const detalhe = await api.chamar('GET', '/pedidos/ext:RET-OP-1');
    expect(detalhe.status).toBe(200);
    expect(detalhe.corpo).toMatchObject({
      posicao_operacional: 'em_separacao',
      criticas,
      itens_cortados: itensCortados,
    });

    // Atualização parcial de apenas posicao_operacional preserva criticas e itens_cortados
    const postParc = await api.chamar('POST', '/pedidos/ext:RET-OP-1/retorno', {
      corpo: { posicao_operacional: 'bloqueado_comercial' },
    });
    expect(postParc.status).toBe(200);
    expect(postParc.corpo).toMatchObject({
      posicao_operacional: 'bloqueado_comercial',
      criticas,
      itens_cortados: itensCortados,
    });

    // Corpo vazio é rejeitado com 400 VALIDACAO
    const postVazio = await api.chamar('POST', '/pedidos/ext:RET-OP-1/retorno', { corpo: {} });
    expect(postVazio.status).toBe(400);

    // Pedido inativado bloqueia atualização operacional com 422 RN-PED-02
    expect((await api.chamar('DELETE', '/pedidos/ext:RET-OP-1')).status).toBe(200);
    const postInativo = await api.chamar('POST', '/pedidos/ext:RET-OP-1/retorno', {
      corpo: { posicao_operacional: 'cancelado' },
    });
    expect(postInativo.status).toBe(422);
    expect(postInativo.corpo.codigo).toBe('RN-PED-02');
  });

  it('T-0224: POST /pedidos/simular-impostos calcula ICMS-ST, IPI e desconto SUFRAMA em centavos e valida entrada', async () => {
    const ok = await api.chamar('POST', '/pedidos/simular-impostos', {
      corpo: {
        uf_destino: 'AM',
        suframa_ativo: true,
        itens: [
          {
            sequencia: 1,
            codigo: 'PAST-4410',
            quantidade_escala4: 100_000,
            valor_unitario_cents: 10_000,
            desconto_cents: 0,
            mva_bp: 4000,
            aliquota_icms_proprio_bp: 1200,
            aliquota_icms_st_bp: 2000,
            aliquota_ipi_bp: 300,
            desconto_suframa_bp: 700,
          },
        ],
      },
    });
    expect(ok.status).toBe(200);
    expect(ok.corpo).toMatchObject({
      subtotal_cents: 100_000,
      icms_st_cents: 16_840,
      ipi_cents: 3_000,
      desconto_suframa_cents: 7_000,
      total_com_impostos_cents: 112_840,
    });

    const invalido = await api.chamar('POST', '/pedidos/simular-impostos', { corpo: { itens: [] } });
    expect(invalido.status).toBe(400);
  });

  it('RN-PED-01 / RN-INF-20: POST /v1/pedidos aceita payload do Consumidor ERP REST (FDV) com *_external_id sem UUIDs internos', async () => {
    env.resolvedorChaves.registrar('cliente', 'CLI-THATHY-01', IDS.cliente);
    env.resolvedorChaves.registrar('vendedor', 'VEN-THATHY-01', IDS.vendedor);
    env.resolvedorChaves.registrar('filial', 'FIL-THATHY-01', IDS.filial);
    env.resolvedorChaves.registrar('prazo_pagamento', 'COND-30D', IDS.condicao30);
    env.resolvedorChaves.registrar('produto', 'PROD-THATHY-01', IDS.produto1);
    env.resolvedorChaves.registrar('produto', 'PROD-THATHY-02', IDS.produto2);

    const corpoConsumidor = {
      external_id: IDS.pedidoFdv,
      pedido_uuid: IDS.pedidoFdv,
      cliente_external_id: 'CLI-THATHY-01',
      vendedor_external_id: 'VEN-THATHY-01',
      condicao_pagamento_erp: 'COND-30D',
      criado_em: '2026-12-09T12:00:00-04:00',
      aprovado_em: '2026-12-09T12:01:00-04:00',
      observacao: 'Pedido enviado pelo Consumidor ERP REST',
      desconto_total_cents: 0,
      acrescimo_total_cents: 0,
      total_cents: 5000,
      frete: { modalidade: 'CIF' },
      endereco_entrega: { logradouro: 'Av. Brasil', numero: '100', municipio: 'Manaus', uf: 'AM', origem: 'digitado' },
      pagamento: { prazo_codigo: '30D', prazo_external_id: 'COND-30D', parcelas_dias: [30], prazo_medio_dias: 30 },
      filial: { codigo: '01', external_id: 'FIL-THATHY-01', nome: 'Matriz', padrao: true },
      itens: [
        {
          sequencia: 1,
          produto_external_id: 'PROD-THATHY-01',
          quantidade: 2,
          unidade: 'UN',
          fator: 1,
          quantidade_venda: 2,
          preco_unitario_cents: 1000,
          desconto_cents: 0,
          total_cents: 2000,
        },
        {
          sequencia: 2,
          produto_external_id: 'PROD-THATHY-02',
          quantidade: 3,
          unidade: 'UN',
          fator: 1,
          quantidade_venda: 3,
          preco_unitario_cents: 1000,
          desconto_cents: 0,
          total_cents: 3000,
        },
      ],
    };

    const criado = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': `pedido:${IDS.pedidoFdv}` },
      corpo: corpoConsumidor,
    });
    expect(criado.status).toBe(201);
    expect(criado.corpo).toMatchObject({
      origem: 'fdv',
      external_id: IDS.pedidoFdv,
      filial_id: IDS.filial,
      cliente_id: IDS.cliente,
      vendedor_id: IDS.vendedor,
      condicao_pagamento_id: IDS.condicao30,
      status: 'aprovado',
      total_centavos: 5000,
      total_cents: 5000,
    });
    expect(criado.corpo.itens.map((i: { produto_id: string; quantidade: number }) => ({ produto_id: i.produto_id, quantidade: i.quantidade }))).toEqual([
      { produto_id: IDS.produto1, quantidade: 20_000 },
      { produto_id: IDS.produto2, quantidade: 30_000 },
    ]);

    // Nova Idempotency-Key com o mesmo pedido_uuid -> 200 idempotente
    const repetido = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': `pedido:${IDS.pedidoFdv}:retry` },
      corpo: corpoConsumidor,
    });
    expect(repetido.status).toBe(200);
    expect(repetido.corpo.id).toBe(criado.corpo.id);

    // Chave externa inexistente -> 422 RN-PED-01 (nunca 400 por falta de UUID interno)
    const produtoDesconhecido = await api.chamar('POST', '/pedidos', {
      cabecalhos: { 'idempotency-key': 'pedido:desconhecido' },
      corpo: {
        ...corpoConsumidor,
        external_id: '99999999-9999-4999-8999-999999999999',
        pedido_uuid: '99999999-9999-4999-8999-999999999999',
        itens: [{ ...corpoConsumidor.itens[0], produto_external_id: 'PROD-NAO-EXISTE' }],
      },
    });
    expect(produtoDesconhecido.status).toBe(422);
    expect(produtoDesconhecido.corpo).toMatchObject({
      codigo: 'RN-PED-01',
      detalhes: { codigo_recusa: 'produto_inexistente' },
    });
  });
});

