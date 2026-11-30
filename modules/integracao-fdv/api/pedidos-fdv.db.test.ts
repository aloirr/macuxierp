/**
 * Recebimento e retorno de pedidos do FDV contra o PostgreSQL real (papel macuxierp_worker, RLS), com dublê do Hub
 * (sem rede, sem FDV). Sem Postgres o teste pula (`bash db/scripts/pg-local.sh`). T-0013 §5, §6 e §9.1 (1, 4, 8, 9).
 */
import type { Relogio } from '@macuxierp/platform-sdk';
import type { BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RetornoErp } from '../contracts';
import type { EntidadeChaveErp } from '../contracts';
import { U, admSql, dubleLogAlertas } from './apoio-conector-teste';
import type { ClienteHubPedidos, RecebedorPedidoFdv, ResolvedorChaveErp, RespostaRetorno } from './portas';
import { buscarPedidosPendentes, MAX_TENTATIVAS } from './recebimento-pedidos';
import { PedidoFaturadoV1 } from '@macuxierp/pedido/contracts';
import { criarConsumidorRetornoPedido, enviarRetornosPendentes } from './retorno-pedidos';

const relogio: Relogio = { agora: () => new Date('2026-11-21T18:00:00Z') };
const SEGREDOS = ['Fulano de Tal', '12345678000199', 'observação sigilosa', 'motivo livre sigiloso'];

const dublê = dubleLogAlertas;

describe.skipIf(!PG_DISPONIVEL)('pedidos do FDV no PostgreSQL real', () => {
  let efemero: BancoEfemero;
  let banco: BancoPg;
  let A: string;
  let B: string;
  let adm: ReturnType<typeof admSql>;
  const KIT = 'C000123';
  const ids = { cliente: U(), clienteErp: U(), clienteKit: U(), vendedor: U(), produto: U(), filial: U(), filialPedido: U(), prazo: U() };

  /** Dublê da porta do `cadastros/api` (ADR 0010, item 2): chave do Hub (kit ou UUID do ERP) -> UUID do ERP, por entidade. */
  const tabela: Record<EntidadeChaveErp, Map<string, string>> = {
    cliente: new Map(), vendedor: new Map(), filial: new Map(), produto: new Map(), prazo_pagamento: new Map(), cliente_endereco: new Map(), tabela_preco: new Map(),
  };
  // Inativo também resolve (a porta não filtra situação).
  const consultas: Array<[string, readonly string[]]> = [];
  const resolvedor: ResolvedorChaveErp = {
    resolver: async (_tx, entidade, chaves) => {
      consultas.push([entidade, chaves]);
      const t = (tabela as Partial<Record<string, Map<string, string>>>)[entidade] ?? new Map<string, string>();
      return new Map(chaves.filter((c) => t.has(c)).map((c) => [c, t.get(c)!]));
    },
  };
  const pedidoDoHub = (uuid: string, extra: Record<string, unknown> = {}) => ({
    pedido_uuid: uuid, cliente_external_id: ids.cliente, vendedor_external_id: ids.vendedor,
    criado_em: '2026-11-21T14:00:00Z', observacao: 'observação sigilosa', total_cents: 2500, tentativa: 1,
    itens: [{ sequencia: 1, produto_external_id: ids.produto, quantidade: 2.5, preco_unitario_cents: 1000, total_cents: 2500 }],
    ...extra,
  });
  const hubCom = (pedidos: unknown[], respostas: RespostaRetorno[] = [{ status: 200 }]): ClienteHubPedidos & { enviados: Array<{ uuid: string; corpo: RetornoErp }> } => {
    const enviados: Array<{ uuid: string; corpo: RetornoErp }> = [];
    return {
      enviados,
      pendentes: async () => ({ status: 200, pedidos }),
      enviarRetorno: async (uuid, corpo) => {
        enviados.push({ uuid, corpo });
        return respostas[Math.min(enviados.length - 1, respostas.length - 1)]!;
      },
    };
  };
  /** Dublê da porta do pedido: cria uma vez por pedido_uuid e depois responde `repetido` (RN-PED-01, camada 2). */
  const recebedorDuble = () => {
    const criados = new Map<string, string>();
    let chamadas = 0;
    const r: RecebedorPedidoFdv = {
      receber: async (_tx, e) => {
        chamadas++;
        const existente = criados.get(e.pedido_uuid);
        if (existente) return { resultado: 'repetido', pedido_id: existente, numero: 1, status: 'aprovado' };
        const id = U();
        criados.set(e.pedido_uuid, id);
        return { resultado: 'criado', pedido_id: id, numero: 1, status: 'aprovado' };
      },
    };
    return { r, chamadas: () => chamadas };
  };

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    adm = admSql(efemero);
    banco = efemero.banco('macuxierp_worker', 4);
    A = await criarTenant(efemero.admin, 'ped-a', ['integracao-fdv', 'pedido']);
    B = await criarTenant(efemero.admin, 'ped-b', ['integracao-fdv', 'pedido']);
    tabela.cliente.set(ids.cliente, ids.clienteErp).set(KIT, ids.clienteKit);
    tabela.vendedor.set(ids.vendedor, U());
    tabela.produto.set(ids.produto, U());
    tabela.filial.set(ids.filialPedido, U());
    tabela.prazo_pagamento.set(ids.prazo, U());
    for (const t of [A, B]) {
      await adm('INSERT INTO integracao_fdv.sinal (tenant_id) VALUES ($1)', [t]);
      await adm(
        `INSERT INTO integracao_fdv.referencia (tenant_id, tipo, erp_id, fonte_ocorrido_em) VALUES ($1, 'filial_padrao', $2, $3)`,
        [t, ids.filial, relogio.agora()],
      );
    }
  });
  afterAll(async () => {
    await efemero?.remover();
  });

  it('RN-PED-01: o mesmo pedido entregue 3 vezes, em duas buscas concorrentes, gera 1 pedido_recebido e 1 chamada à porta', async () => {
    const uuid = U();
    const d = dublê();
    const rec = recebedorDuble();
    const deps = { banco, hub: hubCom([pedidoDoHub(uuid)]), recebedor: rec.r, resolvedor, relogio, log: d.log, alertar: d.alertar };
    await Promise.all([buscarPedidosPendentes(deps, A), buscarPedidosPendentes(deps, A)]);
    await buscarPedidosPendentes(deps, A);
    const linhas = await adm('SELECT estado, pedido_id FROM integracao_fdv.pedido_recebido WHERE tenant_id = $1 AND pedido_uuid = $2', [A, uuid]);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]!.estado).toBe('entregue');
    expect(linhas[0]!.pedido_id).not.toBeNull();
    expect(rec.chamadas()).toBe(1);
  });

  it('RN-PED-01: conteúdo diferente com o mesmo pedido_uuid vale o primeiro e alerta divergência', async () => {
    const uuid = U();
    const d = dublê();
    const rec = recebedorDuble();
    const mk = (p: unknown) => ({ banco, hub: hubCom([p]), recebedor: rec.r, resolvedor, relogio, log: d.log, alertar: d.alertar });
    await buscarPedidosPendentes(mk(pedidoDoHub(uuid)), A);
    await buscarPedidosPendentes(mk(pedidoDoHub(uuid, { total_cents: 9999 })), A);
    expect(d.alertas.some((a) => a.includes(':pedido_fdv_conteudo_divergente:'))).toBe(true);
    expect(rec.chamadas()).toBe(1);
  });

  it('ADR 0010: chave do kit e UUID do ERP chegam à porta como UUID do ERP; a busca é uma por entidade', async () => {
    const d = dublê();
    const vistos: Array<{ cliente: string; filial: string; condicao: string | null }> = [];
    const recebedor: RecebedorPedidoFdv = {
      receber: async (_tx, e) => {
        vistos.push({ cliente: e.cliente_id, filial: e.filial_id, condicao: e.condicao_pagamento_id });
        return { resultado: 'criado', pedido_id: U(), numero: 1, status: 'aprovado' };
      },
    };
    consultas.length = 0;
    const kit = pedidoDoHub(U(), { cliente_external_id: KIT, filial: { external_id: ids.filialPedido }, pagamento: { prazo_external_id: ids.prazo } });
    await buscarPedidosPendentes({ banco, hub: hubCom([kit, pedidoDoHub(U())]), recebedor, resolvedor, relogio, log: d.log, alertar: d.alertar }, A);
    expect(vistos[0]).toMatchObject({ cliente: ids.clienteKit, filial: tabela.filial.get(ids.filialPedido), condicao: tabela.prazo_pagamento.get(ids.prazo) });
    expect(vistos[1]).toEqual({ cliente: ids.clienteErp, filial: ids.filial, condicao: null }); // sem filial: padrão; sem prazo: null
    expect(consultas.filter(([e]) => e === 'cliente')).toHaveLength(2); // 1 por pedido
    expect(consultas.filter(([e]) => e === 'filial')).toHaveLength(1); // o pedido sem filial não consulta
  });

  it.each([
    ['cliente com chave do kit inexistente', { cliente_external_id: 'C999999' }, 'cliente_inexistente', 'Cliente não cadastrado no ERP'],
    ['condição', { pagamento: { prazo_external_id: 'X-NAO-EXISTE' } }, 'condicao_inexistente', 'Condição de pagamento não cadastrada no ERP'],
  ])('RN-INF-05: chave desconhecida de %s rejeita sem chamar a porta e volta como rejeitado_erp', async (_n, extra, codigo, motivo) => {
    const uuid = U();
    const d = dublê();
    const rec = recebedorDuble();
    const hub = hubCom([pedidoDoHub(uuid, extra)]);
    const r = await buscarPedidosPendentes({ banco, hub, recebedor: rec.r, resolvedor, relogio, log: d.log, alertar: d.alertar }, A);
    expect(r.rejeitados).toBe(1);
    expect(rec.chamadas()).toBe(0);
    const [pr] = await adm('SELECT estado, erro_codigo FROM integracao_fdv.pedido_recebido WHERE tenant_id = $1 AND pedido_uuid = $2', [A, uuid]);
    expect(pr).toMatchObject({ estado: 'rejeitado', erro_codigo: codigo });
    await enviarRetornosPendentes({ banco, hub, relogio, log: d.log, alertar: d.alertar }, A);
    const corpo = hub.enviados.find((e) => e.uuid === uuid)!.corpo;
    expect(corpo).toMatchObject({ status: 'rejeitado_erp', motivo });
    expect(corpo.numero_erp).toBeUndefined();
  });

  it('RN-PED-01: pedido fora do contrato é rejeitado e ao Hub vai só o nome do campo', async () => {
    const uuid = U();
    const d = dublê();
    const hub = hubCom([{ pedido_uuid: uuid, itens: [], observacao: 'observação sigilosa', total_cents: 'zz-marcador-xyz' }]);
    await buscarPedidosPendentes({ banco, hub, recebedor: recebedorDuble().r, resolvedor, relogio, log: d.log, alertar: d.alertar }, A);
    await enviarRetornosPendentes({ banco, hub, relogio, log: d.log, alertar: d.alertar }, A);
    const corpo = hub.enviados.find((e) => e.uuid === uuid)!.corpo;
    expect(corpo.status).toBe('rejeitado_erp');
    expect(corpo.motivo).toContain('itens');
    expect(JSON.stringify(corpo)).not.toContain('sigilosa');
    expect(JSON.stringify(corpo)).not.toContain('zz-marcador-xyz');
  });

  it('RN-PED-01: falha da porta desfaz só a tradução; com 5 tentativas vira rejeitado por falha_interna e alerta, sem dado pessoal no log', async () => {
    const uuid = U();
    const d = dublê();
    const recebedor: RecebedorPedidoFdv = {
      receber: async (tx) => {
        await tx.consultar('SELECT 1 FROM tabela_que_nao_existe'); // erro de banco: a transação do pedido ficaria abortada
        throw new Error('Fulano de Tal 12345678000199 motivo livre sigiloso');
      },
    };
    const deps = { banco, hub: hubCom([pedidoDoHub(uuid)]), recebedor, resolvedor, relogio, log: d.log, alertar: d.alertar };
    for (let i = 1; i < MAX_TENTATIVAS; i++) {
      const r = await buscarPedidosPendentes(deps, A);
      expect(r.pendentes).toBe(1);
      const [l] = await adm('SELECT estado, tentativas FROM integracao_fdv.pedido_recebido WHERE tenant_id = $1 AND pedido_uuid = $2', [A, uuid]);
      expect(l).toMatchObject({ estado: 'recebido', tentativas: i });
    }
    const r = await buscarPedidosPendentes(deps, A);
    expect(r.rejeitados).toBe(1);
    const [l] = await adm('SELECT estado, erro_codigo, tentativas FROM integracao_fdv.pedido_recebido WHERE tenant_id = $1 AND pedido_uuid = $2', [A, uuid]);
    expect(l).toMatchObject({ estado: 'rejeitado', erro_codigo: 'falha_interna', tentativas: MAX_TENTATIVAS });
    expect(d.alertas.some((a) => a.includes(':pedido_fdv_falha_interna:'))).toBe(true);
    for (const s of SEGREDOS) expect(d.logs.join('\n')).not.toContain(s);
  });

  it('RN-PED-01: falha no rejeitar cai no ROLLBACK TO do savepoint e a tentativa é contada', async () => {
    const uuid = U();
    const d = dublê();
    const recebedor: RecebedorPedidoFdv = { receber: async () => ({ resultado: 'recusado', codigo: 'cliente_inexistente' }) };
    let chamadas = 0;
    const quebra: Relogio = { agora: () => { if (++chamadas === 2) throw new Error('falha no rejeitar'); return relogio.agora(); } };
    const mk = (r: Relogio) => ({ banco, hub: hubCom([pedidoDoHub(uuid)]), recebedor, resolvedor, relogio: r, log: d.log, alertar: d.alertar });
    expect((await buscarPedidosPendentes(mk(quebra), A)).pendentes).toBe(1);
    const [l] = await adm('SELECT estado, tentativas FROM integracao_fdv.pedido_recebido WHERE tenant_id = $1 AND pedido_uuid = $2', [A, uuid]);
    expect(l).toMatchObject({ estado: 'recebido', tentativas: 1 });
    expect((await buscarPedidosPendentes(mk(relogio), A)).rejeitados).toBe(1);
  });

  it('RN-PED-01: pedido sem uuid é ignorado e alerta pedido_sem_uuid', async () => {
    const d = dublê();
    await buscarPedidosPendentes({ banco, hub: hubCom([{ cliente_external_id: ids.cliente }]), recebedor: recebedorDuble().r, resolvedor, relogio, log: d.log, alertar: d.alertar }, A);
    expect(d.alertas).toContain(`${A}:pedido_sem_uuid:{}`);
  });

  it('RN-PED-01: linha recebido reprocessada com conteúdo novo traduz o payload guardado (o primeiro)', async () => {
    const uuid = U();
    const d = dublê();
    const vistos: number[] = [];
    let falha = true;
    const recebedor: RecebedorPedidoFdv = {
      receber: async (_tx, e) => {
        vistos.push(e.total_informado_centavos);
        if (falha) throw new Error('falha');
        return { resultado: 'criado', pedido_id: U(), numero: 1, status: 'aprovado' };
      },
    };
    const mk = (p: unknown) => ({ banco, hub: hubCom([p]), recebedor, resolvedor, relogio, log: d.log, alertar: d.alertar });
    await buscarPedidosPendentes(mk(pedidoDoHub(uuid)), A);
    falha = false;
    await buscarPedidosPendentes(mk(pedidoDoHub(uuid, { total_cents: 9999 })), A);
    expect(vistos).toEqual([2500, 2500]);
  });

  it('RN-PED-01: módulo pedido sem licença deixa o pedido recebido, alerta e a própria busca adia a coluna em 1 h (sem posse: incondicional)', async () => {
    const uuid = U();
    const d = dublê();
    await adm('UPDATE integracao_fdv.sinal SET proxima_busca_pedidos_em = $2 WHERE tenant_id = $1', [B, relogio.agora()]);
    const recebedor: RecebedorPedidoFdv = { receber: async () => ({ resultado: 'recusado', codigo: 'modulo_pedido_inativo' }) };
    const r = await buscarPedidosPendentes({ banco, hub: hubCom([pedidoDoHub(uuid)]), recebedor, resolvedor, relogio, log: d.log, alertar: d.alertar }, B);
    expect(r.proxima).toBe('desligada');
    const [l] = await adm('SELECT estado FROM integracao_fdv.pedido_recebido WHERE tenant_id = $1 AND pedido_uuid = $2', [B, uuid]);
    expect(l!.estado).toBe('recebido');
    const [s] = await adm('SELECT proxima_busca_pedidos_em FROM integracao_fdv.sinal WHERE tenant_id = $1', [B]);
    expect(new Date(s!.proxima_busca_pedidos_em).getTime()).toBe(relogio.agora().getTime() + 3600_000); // nada de NULL: adiada 1 h pela busca
    expect(d.alertas).toContain(`${B}:recebimento_pedidos_desligado:{}`);
  });

  describe('retorno (RN-PED-05)', () => {
    const d = dublê();
    const consumidor = criarConsumidorRetornoPedido({ log: d.log, relogio });
    const evento = (tenant: string, nome: string, pedidoUuid: string | null, payload: Record<string, unknown> = {}) => ({
      id: U(), nome, tenant_id: tenant, agregado_id: U(), versao: 1, ocorrido_em: '2026-11-21T18:00:00.000Z', ator: 'sistema' as const, request_id: 'r',
      payload: { pedido_id: U(), numero: 42, origem: pedidoUuid ? 'fdv' : 'bko', pedido_uuid: pedidoUuid, status: 'aprovado', ...payload },
    });
    const aplicar = (tenant: string, ev: ReturnType<typeof evento>) => banco.comTenant(tenant, (tx) => consumidor.tratar(ev, tx));
    const retornos = (tenant: string, uuid: string) =>
      adm('SELECT status, numero_erp, estado, tentativas FROM integracao_fdv.retorno_enviado WHERE tenant_id = $1 AND pedido_uuid = $2 ORDER BY created_at', [tenant, uuid]);
    async function pedidoEntregue(tenant: string): Promise<string> {
      const uuid = U();
      await adm(`INSERT INTO integracao_fdv.pedido_recebido (tenant_id, pedido_uuid, payload, hash, estado) VALUES ($1, $2, '{}', repeat('b', 64), 'entregue')`, [tenant, uuid]);
      return uuid;
    }

    it('RN-PED-05: recebido@1 grava integrado com numero_erp, e o reenvio do mesmo evento não duplica', async () => {
      const uuid = await pedidoEntregue(A);
      const ev = evento(A, 'pedido.pedido.recebido@1', uuid);
      await aplicar(A, ev);
      await aplicar(A, ev);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', uuid)); // outro evento, mesmo efeito
      expect(await retornos(A, uuid)).toEqual([{ status: 'integrado', numero_erp: '42', estado: 'pendente', tentativas: 0 }]);
      const [s] = await adm('SELECT proximo_retorno_em FROM integracao_fdv.sinal WHERE tenant_id = $1', [A]);
      expect(s!.proximo_retorno_em).not.toBeNull();
    });

    it('RN-PED-05: cancelado@1 depois do integrado vira cancelado com motivo; recusado@1 não gera retorno', async () => {
      const uuid = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', uuid, { status: 'em_analise' }));
      await aplicar(A, evento(A, 'pedido.pedido.recusado@1', uuid, { status: 'recusado', motivo_codigo: 'credito_insuficiente' }));
      await aplicar(A, evento(A, 'pedido.pedido.cancelado@1', uuid, { status: 'cancelado', motivo_codigo: 'sem_estoque' }));
      expect((await retornos(A, uuid)).map((r) => r.status)).toEqual(['integrado', 'cancelado']);
    });

    const NOTA = { numero: 10, serie: 1, chave: '1'.repeat(44), emitida_em: '2026-11-21T18:00:00.000Z', total_centavos: 5000 };
    const faturadoDe = (uuid: string, produtoErp: string, extra: Record<string, unknown> = {}) =>
      evento(A, 'pedido.pedido.faturado@1', uuid, { status: 'faturado', ambiente: 'producao', ...extra, nota: NOTA, itens_faturados: [{ sequencia: 1, produto_id: produtoErp, quantidade: 20_000, valor_centavos: 5000 }] });
    const espelharProduto = (chave: string, erp: string) =>
      adm(
        `INSERT INTO integracao_fdv.registro_publicado (tenant_id, entidade, registro_external_id, payload, hash, alterado_em, fonte_ocorrido_em, ativo, pendente, erp_id)
         VALUES ($1, 'produto', $2, '{}', repeat('c', 64), $4, $4, true, false, $3)`,
        [A, chave, erp, relogio.agora()],
      );

    it('ADR 0010 item 1 / A-02: o faturado@1 manda a chave do Hub do produto achada no espelho pelo erp_id, nunca o UUID; sem a chave o consumidor falha e nada é gravado', async () => {
      const uuid = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', uuid));
      const produtoErp = U();
      // espelho sem o produto: o despachante repete com backoff, e o UUID cru nunca vai ao Hub
      await expect(aplicar(A, faturadoDe(uuid, produtoErp))).rejects.toThrow('produto faturado sem chave do Hub no espelho');
      expect((await retornos(A, uuid)).map((r) => r.status)).toEqual(['integrado']);
      // o produto chega ao espelho (chave do kit P001) e o mesmo evento passa
      await espelharProduto('P001', produtoErp);
      await aplicar(A, faturadoDe(uuid, produtoErp));
      const [f] = await adm(`SELECT corpo FROM integracao_fdv.retorno_enviado WHERE tenant_id = $1 AND pedido_uuid = $2 AND status = 'faturado_total'`, [A, uuid]);
      expect(f!.corpo.itens_faturados).toEqual([{ sequencia: 1, produto_external_id: 'P001', quantidade: 2, valor_cents: 5000 }]);
      expect(JSON.stringify(f!.corpo)).not.toContain(produtoErp);
      expect(JSON.stringify(d.logs)).not.toContain(produtoErp);
    });

    it('RN-INF-07 (T-0097): item faturado fracionário vai no retorno com até 4 casas, junto do inteiro, sem aviso de recusa no Log', async () => {
      const uuid = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', uuid));
      const produtoErp = U();
      await espelharProduto('P-FRAC', produtoErp);
      await aplicar(
        A,
        evento(A, 'pedido.pedido.faturado@1', uuid, {
          status: 'faturado',
          ambiente: 'producao',
          nota: NOTA,
          itens_faturados: [
            { sequencia: 1, produto_id: produtoErp, quantidade: 20_000, valor_centavos: 4000 },
            { sequencia: 2, produto_id: produtoErp, quantidade: 15_000, valor_centavos: 1000 },
            { sequencia: 3, produto_id: produtoErp, quantidade: 12_345, valor_centavos: 5 },
          ],
        }),
      );
      const [f] = await adm(`SELECT corpo FROM integracao_fdv.retorno_enviado WHERE tenant_id = $1 AND pedido_uuid = $2 AND status = 'faturado_total'`, [A, uuid]);
      expect(f!.corpo.itens_faturados).toEqual([
        { sequencia: 1, produto_external_id: 'P-FRAC', quantidade: 2, valor_cents: 4000 },
        { sequencia: 2, produto_external_id: 'P-FRAC', quantidade: 1.5, valor_cents: 1000 },
        { sequencia: 3, produto_external_id: 'P-FRAC', quantidade: 1.2345, valor_cents: 5 },
      ]);
      expect(d.logs.find((l) => JSON.stringify(l).includes('quantidade_fracionaria'))).toBeUndefined();
    });

    it('T-0132 (63 A): bandeira desligada grava o corpo sem ST e IPI; ligada grava com eles; o reenvio não duplica e o corpo com e sem os campos não colide', async () => {
      const produtoErp = U();
      await espelharProduto('P-STIPI', produtoErp);
      // Evento montado pelo contrato REAL do pedido (PedidoFaturadoV1, aditivo da T-0132): se o contrato mudar, o parse quebra aqui.
      const itemCom = { regra_aplicada: { st: true, ipi: true }, calc_st: { v_bc: 6000, p_aliq: 180000, v_valor: 360 }, calc_ipi: { v_bc: 5000, p_aliq: 50000, v_valor: 500 } };
      const fat = (uuid: string, comDados: boolean) => {
        const real = PedidoFaturadoV1.parse({
          pedido_id: U(), numero: 42, origem: 'fdv', pedido_uuid: uuid, status: 'faturado', status_anterior: 'aprovado', filial_id: U(), cliente_id: U(), vendedor_id: null, total_centavos: 5000,
          ambiente: 'producao',
          nota: { ...NOTA, id: U(), ...(comDados ? { calc_st: { v_bc: 6000, v_valor: 360 }, calc_ipi: { v_bc: 5000, v_valor: 500 } } : {}) },
          itens_faturados: [{ sequencia: 1, produto_id: produtoErp, quantidade: 20_000, valor_centavos: 5000, ...(comDados ? itemCom : {}) }],
        });
        return evento(A, 'pedido.pedido.faturado@1', uuid, real);
      };
      const corpoDe = async (uuid: string) => (await adm(`SELECT corpo FROM integracao_fdv.retorno_enviado WHERE tenant_id = $1 AND pedido_uuid = $2 AND status = 'faturado_total'`, [A, uuid])).map((l) => l.corpo);
      // T-0152: a bandeira é o parâmetro `fiscal.envia_st_ipi` (Parâmetros › Fiscal), lido na hora, por tenant; sem linha = desligado.
      const ligarStIpi = (tenant: string) => adm(`INSERT INTO integracao_fdv.parametro (tenant_id, chave, valor) VALUES ($1, 'fiscal.envia_st_ipi', 'true'::jsonb)`, [tenant]);

      const desl = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', desl));
      await aplicar(A, fat(desl, true));
      const [c0] = await corpoDe(desl);
      expect(JSON.stringify(c0)).not.toMatch(/v_icms_st_cents|v_ipi_cents/);

      const lig = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', lig));
      await ligarStIpi(A);
      await aplicar(A, fat(lig, true));
      await aplicar(A, fat(lig, true)); // reenvio do mesmo evento
      const c1 = await corpoDe(lig);
      expect(c1).toHaveLength(1);
      expect(c1[0].itens_faturados[0]).toMatchObject({ v_icms_st_cents: 360, v_ipi_cents: 500 });
      expect(c1[0].nota).toMatchObject({ v_icms_st_cents: 360, v_ipi_cents: 500 });

      // reenvio sem os dados antigos, ligada: campo omitido (nunca 0); o hash difere do corpo com dados, sem colisão
      const sem = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', sem));
      await aplicar(A, fat(sem, false));
      const [c2] = await corpoDe(sem);
      expect(JSON.stringify(c2)).not.toMatch(/v_icms_st_cents|v_ipi_cents/);

      // Desligar o parâmetro volta ao padrão no retorno seguinte (sem cache entre pedidos).
      await adm(`UPDATE integracao_fdv.parametro SET valor = 'false'::jsonb WHERE tenant_id = $1 AND chave = 'fiscal.envia_st_ipi'`, [A]);
      const desligado = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', desligado));
      await aplicar(A, fat(desligado, true));
      expect(JSON.stringify((await corpoDe(desligado))[0])).not.toMatch(/v_icms_st_cents|v_ipi_cents/);
      await adm(`DELETE FROM integracao_fdv.parametro WHERE tenant_id = $1`, [A]);
    });

    it('RN-FAT-04/M7: faturado@1 de homologação com conta_como_real true (nota simulada) grava o retorno com número e série', async () => {
      const produtoErp = U();
      await espelharProduto('P-SIM', produtoErp);
      const simulado = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', simulado));
      await aplicar(A, faturadoDe(simulado, produtoErp, { ambiente: 'homologacao', conta_como_real: true }));
      const [f] = await adm(`SELECT corpo FROM integracao_fdv.retorno_enviado WHERE tenant_id = $1 AND pedido_uuid = $2 AND status = 'faturado_total'`, [A, simulado]);
      expect(f!.corpo.nota).toMatchObject({ numero: String(NOTA.numero), serie: String(NOTA.serie) });
    });

    it('A-02: produto inativo no espelho também tem chave: o faturado@1 passa (a linha ativa vem primeiro quando há duas)', async () => {
      const uuid = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', uuid));
      const inativoErp = U();
      const duplicadoErp = U();
      const linha = (chave: string, erp: string, ativo: boolean, em: string) =>
        adm(
          `INSERT INTO integracao_fdv.registro_publicado (tenant_id, entidade, registro_external_id, payload, hash, alterado_em, fonte_ocorrido_em, ativo, pendente, erp_id)
           VALUES ($1, 'produto', $2, '{}', repeat('d', 64), $4, $4, $5, false, $3)`,
          [A, chave, erp, new Date(em), ativo],
        );
      await linha('P-INATIVO', inativoErp, false, '2026-11-20T10:00:00Z');
      await linha('P-VELHA', duplicadoErp, false, '2026-11-19T10:00:00Z');
      await linha('P-NOVA', duplicadoErp, true, '2026-11-18T10:00:00Z');
      await aplicar(A, faturadoDe(uuid, inativoErp));
      const [f] = await adm(`SELECT corpo FROM integracao_fdv.retorno_enviado WHERE tenant_id = $1 AND pedido_uuid = $2 AND status = 'faturado_total'`, [A, uuid]);
      expect(f!.corpo.itens_faturados[0].produto_external_id).toBe('P-INATIVO');
      const outro = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', outro));
      await aplicar(A, faturadoDe(outro, duplicadoErp));
      const [g] = await adm(`SELECT corpo FROM integracao_fdv.retorno_enviado WHERE tenant_id = $1 AND pedido_uuid = $2 AND status = 'faturado_total'`, [A, outro]);
      expect(g!.corpo.itens_faturados[0].produto_external_id).toBe('P-NOVA');
    });

    it('RN-PED-05 / A-02: depois de 24 h sem a chave o consumidor não lança erro: grava falhou com só os UUIDs, alerta uma vez e não agenda envio', async () => {
      const T = await criarTenant(efemero.admin, 'ped-sem-chave', ['integracao-fdv', 'pedido']);
      await adm('INSERT INTO integracao_fdv.sinal (tenant_id) VALUES ($1)', [T]);
      const uuid = await pedidoEntregue(T);
      const dd = dublê();
      const tarde: Relogio = { agora: () => new Date('2026-11-22T18:00:00Z') }; // 24 h depois do evento (21/11 18:00)
      const cedo: Relogio = { agora: () => new Date('2026-11-22T17:59:59Z') };
      const comRelogio = (r: Relogio) => criarConsumidorRetornoPedido({ log: dd.log, relogio: r, alertar: dd.alertar });
      const produtoErp = U();
      const ev = (e: string) => ({ ...evento(T, e, uuid), ocorrido_em: '2026-11-21T18:00:00.000Z' });
      await banco.comTenant(T, (tx) => criarConsumidorRetornoPedido({ log: dd.log, relogio }).tratar(ev('pedido.pedido.recebido@1'), tx));
      const faturado = { ...faturadoDe(uuid, produtoErp), tenant_id: T };
      // 1 s antes do prazo: ainda aguarda
      await expect(banco.comTenant(T, (tx) => comRelogio(cedo).tratar(faturado, tx))).rejects.toThrow('produto faturado sem chave do Hub no espelho');
      await adm('UPDATE integracao_fdv.sinal SET proximo_retorno_em = NULL WHERE tenant_id = $1', [T]);
      await banco.comTenant(T, (tx) => comRelogio(tarde).tratar(faturado, tx));
      const [r] = await adm(`SELECT estado, tentativas, itens_descartados, corpo FROM integracao_fdv.retorno_enviado WHERE tenant_id = $1 AND pedido_uuid = $2 AND status = 'faturado_total'`, [T, uuid]);
      expect(r).toMatchObject({ estado: 'falhou', tentativas: 0, itens_descartados: [{ produto_id: produtoErp }] });
      expect(r!.corpo.itens_faturados ?? null).toBeNull();
      expect(JSON.stringify(r!.itens_descartados)).not.toMatch(/valor|quantidade/); // o descarte leva só o UUID
      expect(dd.alertas).toEqual([`${T}:retorno_sem_chave_produto:${JSON.stringify({ pedido_uuid: uuid })}`]);
      expect((await adm('SELECT proximo_retorno_em FROM integracao_fdv.sinal WHERE tenant_id = $1', [T]))[0]!.proximo_retorno_em).toBeNull();
      // o despachante repete o mesmo evento: nada novo, sem novo alerta
      await banco.comTenant(T, (tx) => comRelogio(tarde).tratar(faturado, tx));
      expect(dd.alertas).toHaveLength(1);
      expect(JSON.stringify(dd.logs)).not.toContain(produtoErp);
    });

    /** Tenant com o pedido entregue e um produto com chave do Hub no espelho (base dos testes de retorno faturado). */
    async function cenarioFaturamento(nome: string, codigoProduto: string) {
      const T = await criarTenant(efemero.admin, nome, ['integracao-fdv', 'pedido']);
      await adm('INSERT INTO integracao_fdv.sinal (tenant_id) VALUES ($1)', [T]);
      const uuid = await pedidoEntregue(T);
      const produtoErp = U();
      await adm(
        `INSERT INTO integracao_fdv.registro_publicado (tenant_id, entidade, registro_external_id, payload, hash, alterado_em, fonte_ocorrido_em, ativo, pendente, erp_id)
         VALUES ($1, 'produto', $3, '{}', repeat('e', 64), $4, $4, true, false, $2)`,
        [T, produtoErp, codigoProduto, relogio.agora()],
      );
      return { T, uuid, produtoErp };
    }

    it('RN-PED-05: total aceito, nota cancelada e refaturamento parcial: o retorno é pulado, sem chamar o Hub e sem gravar falhou (nem com um parcial falhou no meio)', async () => {
      const { T, uuid, produtoErp } = await cenarioFaturamento('ped-regressao', 'P-REG');
      const dd = dublê();
      const fat = (extra: Record<string, unknown>, chave: string) => ({
        ...evento(T, 'pedido.pedido.faturado@1', uuid, { ambiente: 'producao', ...extra, nota: { ...NOTA, chave }, itens_faturados: [{ sequencia: 1, produto_id: produtoErp, quantidade: 20_000, valor_centavos: 5000 }] }),
      });
      const aplicarT = (ev: ReturnType<typeof evento>) => banco.comTenant(T, (tx) => criarConsumidorRetornoPedido({ log: dd.log, relogio, alertar: dd.alertar }).tratar(ev, tx));
      await aplicarT(evento(T, 'pedido.pedido.recebido@1', uuid));
      await aplicarT(fat({ status: 'faturado' }, '1'.repeat(44)));
      const hub = hubCom([], [{ status: 200 }]);
      await enviarRetornosPendentes({ banco, hub, relogio, log: dd.log, alertar: dd.alertar }, T);
      expect(hub.enviados.map((e) => e.corpo.status)).toEqual(['integrado', 'faturado_total']);
      // um parcial que falhou (linha mais recente, não aceita) não esconde o total aceito
      await adm(`INSERT INTO integracao_fdv.retorno_enviado (tenant_id, pedido_uuid, status, corpo, hash, estado, created_at) VALUES ($1, $2, 'faturado_parcial', '{"nota":{"chave":"${'3'.repeat(44)}"}}', repeat('f', 64), 'falhou', now() + interval '1 second')`, [T, uuid]);
      // nota cancelada e refaturada: o pedido recua e volta como parcial
      await aplicarT(fat({ status: 'faturado_parcial' }, '2'.repeat(44)));
      const r = await enviarRetornosPendentes({ banco, hub, relogio, log: dd.log, alertar: dd.alertar }, T);
      expect(r).toMatchObject({ enviados: 0, falhou: 0 });
      expect(hub.enviados).toHaveLength(2); // o Hub não foi chamado de novo
      expect((await retornos(T, uuid)).map((x) => [x.status, x.estado])).toEqual([['integrado', 'enviado'], ['faturado_total', 'enviado'], ['faturado_parcial', 'falhou']]); // só a linha plantada
      expect(dd.alertas).toEqual([]);
    });

    it('RN-PED-05: parcial aceito e novo parcial com nota diferente continua indo ao Hub', async () => {
      const { T, uuid, produtoErp } = await cenarioFaturamento('ped-parcial-novo', 'P-PAR');
      const dd = dublê();
      const fat = (chave: string) =>
        evento(T, 'pedido.pedido.faturado@1', uuid, { ambiente: 'producao', status: 'faturado_parcial', nota: { ...NOTA, chave }, itens_faturados: [{ sequencia: 1, produto_id: produtoErp, quantidade: 20_000, valor_centavos: 5000 }] });
      const aplicarT = (ev: ReturnType<typeof evento>) => banco.comTenant(T, (tx) => criarConsumidorRetornoPedido({ log: dd.log, relogio }).tratar(ev, tx));
      await aplicarT(fat('1'.repeat(44)));
      await enviarRetornosPendentes({ banco, hub: hubCom([], [{ status: 200 }]), relogio, log: dd.log, alertar: dd.alertar }, T);
      await aplicarT(fat('1'.repeat(44))); // mesma nota: regressão
      expect((await retornos(T, uuid)).map((x) => x.estado)).toEqual(['enviado']);
      await aplicarT(fat('2'.repeat(44))); // nota nova: novo faturamento parcial
      expect((await retornos(T, uuid)).map((x) => [x.status, x.estado])).toEqual([['faturado_parcial', 'enviado'], ['faturado_parcial', 'pendente']]);
    });

    it('RN-PED-05: tenant B não enxerga retorno do tenant A (RLS)', async () => {
      const uuid = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', uuid));
      const outro = await banco.comTenant(B, (tx) => tx.consultar('SELECT id FROM integracao_fdv.retorno_enviado WHERE pedido_uuid = $1', [uuid]));
      expect(outro).toEqual([]);
    });

    it('RN-PED-05: 503 reagenda com a curva e 200 depois marca enviado; a ordem por pedido é mantida', async () => {
      const C = await criarTenant(efemero.admin, 'ped-c', ['integracao-fdv', 'pedido']); // fila própria: o 503 para o laço
      await adm('INSERT INTO integracao_fdv.sinal (tenant_id) VALUES ($1)', [C]);
      const uuid = await pedidoEntregue(C);
      await aplicar(C, evento(C, 'pedido.pedido.recebido@1', uuid));
      await aplicar(C, evento(C, 'pedido.pedido.cancelado@1', uuid, { status: 'cancelado', motivo_codigo: 'sem_estoque' }));
      const dd = dublê();
      const hub = hubCom([], [{ status: 503, retryAfterS: 60 }, { status: 200 }]);
      const r1 = await enviarRetornosPendentes({ banco, hub, relogio, log: dd.log, alertar: dd.alertar }, C);
      expect(r1.reagendados).toBe(1);
      expect(hub.enviados.filter((e) => e.uuid === uuid)).toHaveLength(1); // o cancelado esperou o integrado
      expect(await retornos(C, uuid)).toMatchObject([{ status: 'integrado', tentativas: 1 }, { status: 'cancelado', estado: 'pendente' }]);
      const [s] = await adm('SELECT proximo_retorno_em FROM integracao_fdv.sinal WHERE tenant_id = $1', [C]);
      expect(new Date(s!.proximo_retorno_em).getTime()).toBe(relogio.agora().getTime() + 60_000);
      await enviarRetornosPendentes({ banco, hub, relogio, log: dd.log, alertar: dd.alertar }, C);
      expect(hub.enviados.filter((e) => e.uuid === uuid).map((e) => e.corpo.status)).toEqual(['integrado', 'integrado', 'cancelado']);
      expect((await retornos(C, uuid)).map((x) => x.estado)).toEqual(['enviado', 'enviado']);
    });

    it('RN-PED-05: 422 do Hub vira falhou com alerta só com o código; 401 pausa sem contar tentativa', async () => {
      const uuid = await pedidoEntregue(A);
      await aplicar(A, evento(A, 'pedido.pedido.recebido@1', uuid));
      const dd = dublê();
      const pausa = await enviarRetornosPendentes({ banco, hub: hubCom([], [{ status: 401 }]), relogio, log: dd.log, alertar: dd.alertar }, A);
      expect(pausa.motivoPausa).toBe('credencial');
      expect((await retornos(A, uuid))[0]).toMatchObject({ estado: 'pendente', tentativas: 0 });
      const r = await enviarRetornosPendentes({ banco, hub: hubCom([], [{ status: 422, codigo: 'validacao_falhou' }]), relogio, log: dd.log, alertar: dd.alertar }, A);
      expect(r.falhou).toBeGreaterThanOrEqual(1);
      expect((await retornos(A, uuid))[0]!.estado).toBe('falhou');
      expect(dd.alertas).toContain(`${A}:retorno_recusado_pelo_hub:${JSON.stringify({ pedido_uuid: uuid, codigo: 'validacao_falhou' })}`);
    });
  });
});
