/**
 * T-0168 Fase 2B (ADR 0027 §§2–6; RN-INF-15..25), integração em PostgreSQL real + RLS:
 * - CRUD síncrono (`POST`, `GET` delta/cursor/alterado_desde/incluir_inativos, `GET /:id` UUID vs `ext:`, `PUT`, `PATCH`, `DELETE` lógico)
 *   para todos os 10 recursos de cadastros + sub-recurso `/v1/produtos/:id/unidades`;
 * - Lotes assíncronos (`POST /v1/<recurso>/lotes`, `delta` e `completo` com trava de 30% `RN-INF-22`), `GET /v1/lotes/:id`,
 *   `POST /v1/lotes/:id/confirmar-inativacao`, `GET /v1/cursores/:entidade` e `POST /v1/sinal`;
 * - Isolamento RLS entre dois tenants (`A` e `B`).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  CABECALHOS_API_REST,
  LoteAceitoRest,
  RECURSOS_CADASTROS_REST,
  RespostaListaDelta,
  RespostaLoteRest,
  TRABALHO_ENTRADA_LOTE,
  codificarCursorDelta,
  criarEvento,
  auditar,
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
import { ProdutoDados } from '../contracts';
import { criarRotasApiRest } from './api-rest-rotas';
import { criarExecutorEntradaLote } from './entrada-lote';
import { entradaSql } from './entrada-sql';
import { repositoriosSql } from './sql';

function todosEscopos(): EscopoApiRest[] {
  return RECURSOS_CADASTROS_REST.flatMap((r) => [`${r}:ler`, `${r}:escrever`, `${r}:lote`, `${r}:webhook`] as EscopoApiRest[]);
}

describe.skipIf(!PG_DISPONIVEL)('API REST v1 de cadastros (T-0168 Fase 2B, PostgreSQL real + RLS)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let worker: BancoPg;
  let A: string;
  let B: string;
  let credA: string;
  let credB: string;
  const outbox = new OutboxPg();
  const auditoria = new AuditoriaPg();
  const fila = new FilaDeTrabalhosPg();
  const rotas = criarRotasApiRest();
  const admin = async (sql: string, p: unknown[] = []): Promise<Record<string, any>[]> => (await efemero.admin.query(sql, p)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any

  const encontrar = (metodo: string, caminho: string): RotaApiRest => {
    const r = rotas.find((x) => x.metodo === metodo && x.caminho === caminho);
    if (!r) throw new Error(`Rota não encontrada: ${metodo} ${caminho}`);
    return r;
  };

  async function chamar(
    tenant: string,
    metodo: string,
    caminho: string,
    opcoes: {
      corpo?: unknown;
      consulta?: unknown;
      params?: Record<string, string>;
      cabecalhos?: Record<string, string>;
      escopos?: EscopoApiRest[];
      conectorId?: string;
      credencialId?: string;
      ipOrigem?: string | null;
    } = {},
  ) {
    return app.comTenant(tenant, async (tx: Transacao) => {
      const r = encontrar(metodo, caminho);
      const pedidos: PedidoTrabalho[] = [];
      const agora = new Date();
      const conectorId = opcoes.conectorId ?? (tenant === A ? 'conector-a' : 'conector-b');
      const credencialId = opcoes.credencialId ?? (tenant === A ? credA : credB);
      const reqId = `req-${randomBytes(4).toString('hex')}`;
      const ctx: ContextoApiRest = {
        credencial: {
          tenant_id: tenant,
          credencial_id: credencialId,
          conector_id: conectorId,
          escopos: opcoes.escopos ?? todosEscopos(),
        },
        tx,
        request_id: reqId,
        agora,
        fuso: 'America/Manaus',
        ip_origem: opcoes.ipOrigem === undefined ? '203.0.113.0/24' : opcoes.ipOrigem,
        publicar: async (e) => {
          const ev = criarEvento(
            { nome: e.nome, tenant_id: tenant, agregado_id: e.agregado_id, ator: credencialId, request_id: reqId, payload: e.payload },
            agora,
          );
          return { ...ev, versao: await outbox.gravar(tx, ev) };
        },
        auditar: async (dados) => {
          await auditar(auditoria, tx, { tenant_id: tenant, usuario_id: credencialId, request_id: reqId }, dados, agora);
        },
        enfileirar: async (p) => {
          pedidos.push({ ...p, tenant_id: tenant });
          return { id: randomUUID() };
        },
      };
      const resposta = await r.executar(ctx, {
        corpo: r.corpo ? r.corpo.parse(opcoes.corpo) : undefined,
        consulta: r.consulta ? r.consulta.parse(opcoes.consulta ?? {}) : undefined,
        params: opcoes.params ?? {},
        cabecalhos: opcoes.cabecalhos ?? {},
        arquivos: {},
        todosArquivos: {},
      });
      return { resposta, pedidos };
    });
  }

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    worker = efemero.banco('macuxierp_worker');
    A = await criarTenant(efemero.admin, 'api-rest-cad-a', ['cadastros']);
    B = await criarTenant(efemero.admin, 'api-rest-cad-b', ['cadastros']);
    credA = (await admin(
      `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
       VALUES ($1, 'conector-a', decode($2, 'hex'), 'aaaa1111') RETURNING id`,
      [A, 'aa'.repeat(32)],
    ))[0]!.id as string;
    credB = (await admin(
      `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
       VALUES ($1, 'conector-b', decode($2, 'hex'), 'bbbb2222') RETURNING id`,
      [B, 'bb'.repeat(32)],
    ))[0]!.id as string;
    // Permite que `macuxierp_app` grave `cadastros.entrada_forma` nos testes de /v1/formas-pagamento (mesmo esquema de 0074)
    await admin('GRANT SELECT, INSERT, UPDATE ON cadastros.entrada_forma TO macuxierp_app');
  }, 120_000);

  afterAll(async () => {
    await efemero?.remover();
  });

  it('cobre CRUD unitário síncrono, desambiguação UUID vs ext:, delta cursor e exclusão lógica nos 10 recursos de cadastros', async () => {
    // 1. FILIAIS: POST 201, GET por UUID e ext:, PATCH parcial, bloqueio RN-CAD-08 na padrão, DELETE na secundária
    const rFil1 = await chamar(A, 'POST', '/filiais', {
      corpo: {
        external_id: 'FIL-MATRIZ',
        codigo: '01',
        nome: 'Matriz Manaus',
        cnpj: '11222333000181',
        crt: '3',
        regime_pis_cofins: 'nao_cumulativo',
        logradouro: 'Av. Djalma Batista',
        numero: '100',
        bairro: 'Chapada',
        cidade: 'Manaus',
        uf: 'AM',
        cep: '69050010',
        ativo: true,
      },
    });
    expect(rFil1.resposta.status).toBe(201);
    expect(rFil1.resposta.cabecalhos?.location).toMatch(/^\/v1\/filiais\//);
    const fil1 = rFil1.resposta.corpo as Record<string, unknown>;
    expect(fil1).toMatchObject({ external_id: 'FIL-MATRIZ', codigo: '0001', cnpj: '11222333000181', crt: '3', regime_pis_cofins: 'nao_cumulativo', padrao: true, ativo: true });

    // Conflito no POST com mesmo external_id → 409 CONFLITO
    await expect(
      chamar(A, 'POST', '/filiais', {
        corpo: { external_id: 'FIL-MATRIZ', codigo: '01', nome: 'Dup', cnpj: '11222333000181', crt: '3', logradouro: 'Rua', numero: '1', bairro: 'Centro', cidade: 'Manaus', uf: 'AM', cep: '69050010', ativo: true },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });

    // GET por UUID, por ext: (RN-INF-24) e GET /filiais (CICLO-02/03: devolve codigo da filial)
    expect((await chamar(A, 'GET', '/filiais/:id', { params: { id: String(fil1.id) } })).resposta.corpo).toMatchObject({ id: fil1.id, external_id: 'FIL-MATRIZ', codigo: '0001' });
    expect((await chamar(A, 'GET', '/filiais/:id', { params: { id: 'ext:FIL-MATRIZ' } })).resposta.corpo).toMatchObject({ id: fil1.id, external_id: 'FIL-MATRIZ', codigo: '0001' });
    const listaFiliais = RespostaListaDelta.parse((await chamar(A, 'GET', '/filiais', { consulta: { limite: 20 } })).resposta.corpo);
    expect(listaFiliais.itens).toEqual([expect.objectContaining({ id: fil1.id, external_id: 'FIL-MATRIZ', codigo: '0001' })]);

    // Isolamento RLS: Tenant B não enxerga filial do Tenant A (404)
    await expect(chamar(B, 'GET', '/filiais/:id', { params: { id: String(fil1.id) } })).rejects.toMatchObject({ status: 404 });
    await expect(chamar(B, 'GET', '/filiais/:id', { params: { id: 'ext:FIL-MATRIZ' } })).rejects.toMatchObject({ status: 404 });

    // Filial secundária via PUT upsert ext: → 201, depois PATCH → 200, depois DELETE → 200 (lógico)
    const rFil2 = await chamar(A, 'PUT', '/filiais/:id', {
      params: { id: 'ext:FIL-SEC' },
      corpo: {
        codigo: '02',
        nome: 'Filial Sul',
        cnpj: '11444777000161',
        crt: '1',
        logradouro: 'Rua B',
        numero: '200',
        bairro: 'Centro',
        cidade: 'Manaus',
        uf: 'AM',
        cep: '69005010',
        ativo: true,
      },
    });
    expect(rFil2.resposta.status).toBe(201);
    const fil2 = rFil2.resposta.corpo as Record<string, unknown>;
    expect(fil2.padrao).toBe(false);

    const rFil2Patch = await chamar(A, 'PATCH', '/filiais/:id', {
      params: { id: 'ext:FIL-SEC' },
      corpo: { nome: 'Filial Sul Atualizada' },
    });
    expect(rFil2Patch.resposta.status).toBe(200);
    expect(rFil2Patch.resposta.corpo).toMatchObject({ id: fil2.id, razao_social: 'Filial Sul Atualizada' });

    await expect(chamar(A, 'DELETE', '/filiais/:id', { params: { id: 'ext:FIL-MATRIZ' } })).rejects.toMatchObject({ status: 422, codigo: 'RN-CAD-08' });
    const delFil2 = await chamar(A, 'DELETE', '/filiais/:id', { params: { id: 'ext:FIL-SEC' } });
    expect(delFil2.resposta.status).toBe(200);
    expect(delFil2.resposta.corpo).toMatchObject({ id: fil2.id, external_id: 'FIL-SEC' });

    // 2. VENDEDORES: POST, PUT upsert, PATCH, DELETE + reativação via PUT ext: com ativo: true (RN-INF-18)
    const rVend = await chamar(A, 'POST', '/vendedores', {
      corpo: { external_id: 'VEND-01', nome: 'Carlos Silva', filial_external_id: 'FIL-MATRIZ', ativo: true },
    });
    expect(rVend.resposta.status).toBe(201);
    const vend = rVend.resposta.corpo as Record<string, unknown>;
    await chamar(A, 'DELETE', '/vendedores/:id', { params: { id: 'ext:VEND-01' } });
    expect((await chamar(A, 'GET', '/vendedores', { consulta: { incluir_inativos: false } })).resposta.corpo).toMatchObject({ itens: [] });
    const listaComInativos = RespostaListaDelta.parse((await chamar(A, 'GET', '/vendedores', { consulta: { incluir_inativos: true } })).resposta.corpo);
    expect(listaComInativos.itens).toHaveLength(1);
    expect(listaComInativos.itens[0]).toMatchObject({ id: vend.id, ativo: false });
    expect(listaComInativos.itens[0]!.deleted_at).not.toBeNull();

    // Reativação via PUT ext:VEND-01 com ativo: true → 200 OK
    const reativado = await chamar(A, 'PUT', '/vendedores/:id', {
      params: { id: 'ext:VEND-01' },
      corpo: { nome: 'Carlos Silva Reativado', filial_external_id: 'FIL-MATRIZ', ativo: true },
    });
    expect(reativado.resposta.status).toBe(200);
    expect(reativado.resposta.corpo).toMatchObject({ id: vend.id, nome: 'Carlos Silva Reativado', ativo: true, deleted_at: null });

    // 3. ADR 0035: recurso REST separado `/v1/catalogo` foi removido (substituído por `arvore_catalogo` embutida em `/v1/produtos`)
    expect(rotas.find((r) => r.caminho.startsWith('/catalogo'))).toBeUndefined();

    // 4. FORMAS DE PAGAMENTO: POST 201 (BOLETO) + PATCH + GET
    const rForma = await chamar(A, 'POST', '/formas-pagamento', {
      corpo: { external_id: 'FP-BOL', codigo: 'BOLETO', nome: 'Boleto Bancário', ativo: true },
    });
    expect(rForma.resposta.status).toBe(201);
    expect(rForma.resposta.corpo).toMatchObject({ external_id: 'FP-BOL', codigo: 'BOLETO', tpag: '15', ativo: true });

    // 5. PRAZOS DE PAGAMENTO: POST com parcelas_dias array [28, 56] e percentual_ajuste (-2.5%)
    const rPrazo = await chamar(A, 'POST', '/prazos-pagamento', {
      corpo: {
        external_id: 'PZ-28-56',
        forma_external_id: 'FP-BOL',
        codigo: '28-56',
        descricao: 'Boleto 28/56 dias',
        parcelas_dias: [28, 56],
        percentual_ajuste: -2.5,
        ativo: true,
      },
    });
    expect(rPrazo.resposta.status).toBe(201);
    expect(rPrazo.resposta.corpo).toMatchObject({
      external_id: 'PZ-28-56',
      parcelas_dias: '28/56',
      prazos_dias: [28, 56],
      prazo_medio_dias: 42,
      ajuste_pct_bp: -250,
      percentual_ajuste: -2.5,
    });

    // 6. PRODUTOS com Caixa Master e arvore_catalogo embutidas (ADR 0035, sem /v1/catalogo e sem expor custo!)
    const rProd = await chamar(A, 'POST', '/produtos', {
      corpo: {
        external_id: 'PROD-01',
        sku: 'SKU-001',
        nome: 'Pastilha Dianteira',
        unidade: 'UN',
        caixa_master_unidade: 'CX',
        caixa_master_quantidade: 12,
        caixa_master_ean: '7891234567895',
        ncm: '2202.10.00',
        cest: '03.007.00',
        arvore_catalogo: ['Freios', 'Pastilhas de Freio'],
        ativo: true,
      },
    });
    expect(rProd.resposta.status).toBe(201);
    const prod = rProd.resposta.corpo as Record<string, unknown>;
    expect(prod).toMatchObject({
      external_id: 'PROD-01',
      sku: 'SKU-001',
      unidade: 'UN',
      caixa_master_unidade: 'CX',
      caixa_master_quantidade: 12,
      caixa_master_ean: '7891234567895',
      ncm: '22021000',
      cest: '0300700',
      catalogo_no_external_id: 'ARV:FREIOS/PASTILHAS-DE-FREIO',
      arvore_catalogo: ['Freios', 'Pastilhas de Freio'],
      categoria: 'Freios',
    });
    expect(prod).not.toHaveProperty('custo_centavos');
    expect(prod).not.toHaveProperty('custo_cents');

    // 7. PREÇOS: POST unidade base (UN) + POST Caixa Master (CX) para o mesmo produto/filial (RN-CAD-24), PATCH
    const rPreco = await chamar(A, 'POST', '/precos', {
      corpo: {
        external_id: 'PRC-01',
        tabela_external_id: 'TAB-PADRAO',
        tabela_nome: 'Tabela Padrão 2026',
        vigencia_inicio: '2026-01-01',
        produto_external_id: 'PROD-01',
        unidade: 'UN',
        filial_external_id: 'FIL-MATRIZ',
        preco_cents: 15990,
        ativo: true,
      },
    });
    expect(rPreco.resposta.status).toBe(201);
    expect(rPreco.resposta.corpo).toMatchObject({
      external_id: 'PRC-01',
      unidade: 'UN',
      preco_cents: 15990,
      produto_external_id: 'PROD-01',
      filial_external_id: 'FIL-MATRIZ',
    });

    const rPrecoCx = await chamar(A, 'POST', '/precos', {
      corpo: {
        external_id: 'PRC-01-CX',
        tabela_external_id: 'TAB-PADRAO',
        tabela_nome: 'Tabela Padrão 2026',
        vigencia_inicio: '2026-01-01',
        produto_external_id: 'PROD-01',
        unidade: 'CX',
        filial_external_id: 'FIL-MATRIZ',
        preco_cents: 180000,
        ativo: true,
      },
    });
    expect(rPrecoCx.resposta.status).toBe(201);
    expect(rPrecoCx.resposta.corpo).toMatchObject({
      external_id: 'PRC-01-CX',
      unidade: 'CX',
      preco_cents: 180000,
      produto_external_id: 'PROD-01',
    });

    const rPrecoPatch = await chamar(A, 'PATCH', '/precos/:id', {
      params: { id: 'ext:PRC-01' },
      corpo: { preco_cents: 16500 },
    });
    expect(rPrecoPatch.resposta.status).toBe(200);
    expect(rPrecoPatch.resposta.corpo).toMatchObject({ external_id: 'PRC-01', unidade: 'UN', preco_cents: 16500 });

    // 8. ESTOQUE: POST, PATCH, GET por ext: e filtro filial_id + RN-CAD-17 (fração recusada em UN)
    const rEst = await chamar(A, 'POST', '/estoque', {
      corpo: {
        external_id: 'EST-01',
        deposito_external_id: 'DEP-1',
        filial_external_id: 'FIL-MATRIZ',
        produto_external_id: 'PROD-01',
        saldo: 25,
        ativo: true,
      },
    });
    expect(rEst.resposta.status).toBe(201);
    expect(rEst.resposta.corpo).toMatchObject({ external_id: 'EST-01', saldo: 25, filial_external_id: 'FIL-MATRIZ', produto_external_id: 'PROD-01' });

    await expect(
      chamar(A, 'PATCH', '/estoque/:id', {
        params: { id: 'ext:EST-01' },
        corpo: { saldo: 12.5 },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: 'RN-CAD-17' });

    const rEstPatch = await chamar(A, 'PATCH', '/estoque/:id', {
      params: { id: 'ext:EST-01' },
      corpo: { saldo: 40 },
    });
    expect(rEstPatch.resposta.status).toBe(200);
    expect(rEstPatch.resposta.corpo).toMatchObject({ external_id: 'EST-01', saldo: 40 });

    // 9. CLIENTES: POST com os 3 endereços embutidos (principal, cobranca, entrega) + IBGE (codigo_uf, codigo_municipio) e contatos[]
    const rCli = await chamar(A, 'POST', '/clientes', {
      corpo: {
        external_id: 'CLI-01',
        razao_social: 'Autopeças Rio Negro Ltda',
        nome_fantasia: 'Rio Negro Peças',
        documento: '19131243000197',
        filial_external_id: 'FIL-MATRIZ',
        vendedor_external_id: 'VEND-01',
        limite_credito_cents: 500000,
        prazo_medio_max_dias: 45,
        endereco_principal: {
          logradouro: 'Av. Constantino Nery',
          numero: '500',
          bairro: 'Flores',
          codigo_uf: '13',
          uf: 'AM',
          codigo_municipio: '1302603',
          municipio: 'Manaus',
          cep: '69058795',
        },
        endereco_cobranca: {
          logradouro: 'Av. Eduardo Ribeiro',
          numero: '120',
          bairro: 'Centro',
          codigo_uf: '13',
          uf: 'AM',
          codigo_municipio: '1302603',
          municipio: 'Manaus',
          cep: '69010001',
        },
        endereco_entrega: {
          logradouro: 'Rua das Flores',
          numero: '88',
          bairro: 'Aleixo',
          codigo_uf: '13',
          uf: 'AM',
          codigo_municipio: '1302603',
          municipio: 'Manaus',
          cep: '69060000',
        },
        contatos: [{ nome: 'João Comprador', email: 'compras@rionegro.invalid', telefone: '92999990000', papel: 'compras' }],
        ativo: true,
      },
    });
    expect(rCli.resposta.status).toBe(201);
    const cli = rCli.resposta.corpo as Record<string, unknown>;
    expect(cli).toMatchObject({
      external_id: 'CLI-01',
      razao_social: 'Autopeças Rio Negro Ltda',
      documento: '19131243000197',
      vendedor_external_id: 'VEND-01',
      limite_credito_cents: 500000,
      endereco_principal: {
        logradouro: 'Av. Constantino Nery',
        codigo_uf: '13',
        uf: 'AM',
        codigo_municipio: '1302603',
      },
      endereco_cobranca: {
        logradouro: 'Av. Eduardo Ribeiro',
        codigo_uf: '13',
        uf: 'AM',
        codigo_municipio: '1302603',
      },
      endereco_entrega: {
        logradouro: 'Rua das Flores',
        codigo_uf: '13',
        uf: 'AM',
        codigo_municipio: '1302603',
      },
    });
    expect((cli.contatos as unknown[]).length).toBe(1);

    // PATCH removendo endereco_cobranca (null) mantém principal e entrega
    const rCliPatch = await chamar(A, 'PATCH', '/clientes/:id', {
      params: { id: 'ext:CLI-01' },
      corpo: { endereco_cobranca: null },
    });
    expect(rCliPatch.resposta.status).toBe(200);
    expect(rCliPatch.resposta.corpo).toMatchObject({
      external_id: 'CLI-01',
      endereco_cobranca: null,
      endereco_entrega: { logradouro: 'Rua das Flores' },
    });

    // Eventos gerados na outbox transacional (plataforma.evento)
    const eventos = await admin('SELECT nome, payload FROM plataforma.evento WHERE tenant_id = $1', [A]);
    const nomesEventos = new Set(eventos.map((e) => e.nome));
    expect(nomesEventos.has('cadastros.filial.alterada@1')).toBe(true);
    expect(nomesEventos.has('cadastros.vendedor.alterado@1')).toBe(true);
    expect(nomesEventos.has('cadastros.condicao_pagamento.alterada@1')).toBe(true);
    expect(nomesEventos.has('cadastros.produto.alterado@1')).toBe(true);
    expect(nomesEventos.has('cadastros.preco.alterado@1')).toBe(true);
    expect(nomesEventos.has('cadastros.estoque.alterado@1')).toBe(true);
    expect(nomesEventos.has('cadastros.cliente.alterado@1')).toBe(true);
    const evProd01 = eventos.find((e) => e.nome === 'cadastros.produto.alterado@1' && e.payload?.payload?.external_id === 'PROD-01');
    expect(evProd01?.payload?.payload).toMatchObject({
      arvore_catalogo: ['Freios', 'Pastilhas de Freio'],
      categoria: 'Freios',
    });
  }, 90_000);

  it('pagina delta determinístico por cursor (updated_at, id), executa lote completo com trava 30% em PG real, cursores e sinal', async () => {
    // Semeia mais 3 vendedores em A para testar paginação delta + carga completa acima de 30%
    for (const [ext, nome] of [['V-PG-1', 'Vendedor PG 1'], ['V-PG-2', 'Vendedor PG 2'], ['V-PG-3', 'Vendedor PG 3']] as const) {
      const r = await chamar(A, 'POST', '/vendedores', {
        corpo: { external_id: ext, nome, filial_external_id: 'FIL-MATRIZ', ativo: true },
      });
      expect(r.resposta.status).toBe(201);
    }

    // Paginação delta com limite=2 percorrendo todas as páginas sem duplicidade nem pulo
    const vistosIds: string[] = [];
    let cursor: string | undefined;
    let paginas = 0;
    do {
      const page = RespostaListaDelta.parse(
        (await chamar(A, 'GET', '/vendedores', { consulta: { limite: 2, ...(cursor ? { cursor } : {}) } })).resposta.corpo,
      );
      paginas += 1;
      for (const item of page.itens) vistosIds.push(String(item.id));
      cursor = page.proximo_cursor ?? undefined;
    } while (cursor);
    expect(paginas).toBeGreaterThanOrEqual(2);
    expect(new Set(vistosIds).size).toBe(vistosIds.length);
    expect(vistosIds.length).toBeGreaterThanOrEqual(4);

    // Lote completo via POST /v1/vendedores/lotes mantendo só 1 dos >=4 ativos (> 30% candidatos) → trava 30%
    const TOKEN = 'tok-pg-confirmacao-30pct';
    const executor = criarExecutorEntradaLote({
      repositorios: repositoriosSql,
      entrada: entradaSql,
      outbox,
      auditoria,
      fila,
      gerarTokenConfirmacao: () => TOKEN,
    });
    const sessaoId = randomUUID();
    const agoraIso = new Date().toISOString();
    const envio = await chamar(A, 'POST', '/vendedores/lotes', {
      cabecalhos: { 'idempotency-key': 'chave-pg-completo-01' },
      corpo: {
        versao_contrato: 'v1',
        modo: 'completo',
        enviado_em: agoraIso,
        sessao: { id: sessaoId, parte: 1, ultimo: true },
        registros: [{ external_id: 'VEND-01', alterado_em: agoraIso, ativo: true, nome: 'Carlos Silva Reativado' }],
      },
    });
    expect(envio.resposta.status).toBe(202);
    const loteId = LoteAceitoRest.parse(envio.resposta.corpo).lote_id;

    // Worker processa: entra em aguardando_confirmacao
    const trabalho = (id: string): Trabalho => ({ id, tipo: TRABALHO_ENTRADA_LOTE, tenant_id: A, payload: { lote_id: loteId }, tentativas: 0 });
    await worker.comTenant(A, (tx) => executor.executar(trabalho('tr-pg-1'), tx));

    const lidoAguardando = RespostaLoteRest.parse((await chamar(A, 'GET', '/lotes/:id', { params: { id: loteId } })).resposta.corpo);
    expect(lidoAguardando.status).toBe('aguardando_confirmacao');
    expect(lidoAguardando.inativacao).toMatchObject({ situacao: 'aguardando_confirmacao', motivo: 'acima_do_limite_30pct', confirmacao_requerida: true });

    // Tenant B não acessa lote do Tenant A (RLS → 404)
    await expect(chamar(B, 'GET', '/lotes/:id', { params: { id: loteId } })).rejects.toMatchObject({ status: 404 });

    // Confirmação com token real → 200; worker retoma e inativa os não vistos
    const conf = await chamar(A, 'POST', '/lotes/:id/confirmar-inativacao', {
      params: { id: loteId },
      cabecalhos: { [CABECALHOS_API_REST.confirmarInativacao]: TOKEN },
    });
    expect(conf.resposta.status).toBe(200);
    await worker.comTenant(A, (tx) => executor.executar(trabalho('tr-pg-2'), tx));

    const lidoFinal = RespostaLoteRest.parse((await chamar(A, 'GET', '/lotes/:id', { params: { id: loteId } })).resposta.corpo);
    expect(lidoFinal.status).toBe('concluido');
    expect(lidoFinal.inativadas).toBeGreaterThanOrEqual(3);
    expect(lidoFinal.inativacao).toMatchObject({ situacao: 'aplicada', confirmacao_requerida: false });

    // GET /v1/cursores/vendedores (REST) e GET /v1/cursores/vendedor (legado) devolvem o cursor avançado
    const curRest = (await chamar(A, 'GET', '/cursores/:entidade', { params: { entidade: 'vendedores' } })).resposta.corpo as Record<string, unknown>;
    const curLegado = (await chamar(A, 'GET', '/cursores/:entidade', { params: { entidade: 'vendedor' } })).resposta.corpo as Record<string, unknown>;
    expect(curRest.cursor).toMatchObject({ external_id: 'VEND-01' });
    expect(curLegado.cursor).toEqual(curRest.cursor);

    // POST /v1/sinal grava IP truncado (/24) em cadastros.entrada_sinal
    const sinal = await chamar(A, 'POST', '/sinal', {
      corpo: {
        versao_contrato: 'v1',
        conector_id: 'conector-a',
        versao_conector: '1.6.0',
        em: new Date().toISOString(),
        fila: [],
        entidades: [],
        parado_por_versao: false,
      },
      ipOrigem: '198.51.100.0/24',
    });
    expect(sinal.resposta.status).toBe(200);
    const linhaSinal = (await admin("SELECT ip_origem::text AS ip, versao_conector FROM cadastros.entrada_sinal WHERE tenant_id = $1 AND conector_id = 'conector-a'", [A]))[0];
    expect(linhaSinal).toEqual({ ip: '198.51.100.0/24', versao_conector: '1.6.0' });
  }, 90_000);

  it('revisão r1 em PG real: PUT/PATCH por UUID sem external_id (#2), contatos idempotentes (#3), conflito de estoque (#4), proteção BKO + outbox na carga completa (#5) e filtro tp.deleted_at em preços (#7)', async () => {
    const filMatriz = (await chamar(A, 'GET', '/filiais/:id', { params: { id: 'ext:FIL-MATRIZ' } })).resposta.corpo as Record<string, unknown>;

    // 🔴 #2: cria vendedor manual no BKO (external_id IS NULL), edita por UUID mantendo NULL, vincula external_id e bloqueia troca com 409
    const vendManual = await app.comTenant(A, (tx) =>
      repositoriosSql(tx).vendedores.inserir({
        codigo: 'BKO-99',
        nome: 'Vendedor Manual BKO',
        filial_id: String(filMatriz.id),
        usuario_id: null,
        external_id: null,
      }),
    );
    const patchManual = await chamar(A, 'PATCH', '/vendedores/:id', {
      params: { id: vendManual.id },
      corpo: { nome: 'Vendedor Manual Editado' },
    });
    expect(patchManual.resposta.status).toBe(200);
    expect(patchManual.resposta.corpo).toMatchObject({ id: vendManual.id, nome: 'Vendedor Manual Editado', external_id: null });

    const countAntes = Number((await admin('SELECT count(*)::int AS n FROM cadastros.vendedor WHERE tenant_id = $1', [A]))[0]!.n);
    const putVincular = await chamar(A, 'PUT', '/vendedores/:id', {
      params: { id: vendManual.id },
      corpo: { nome: 'Vendedor Manual Vinculado', external_id: 'VEND-BKO-VINC', ativo: true },
    });
    expect(putVincular.resposta.status).toBe(200);
    expect(putVincular.resposta.corpo).toMatchObject({ id: vendManual.id, external_id: 'VEND-BKO-VINC' });
    const countDepois = Number((await admin('SELECT count(*)::int AS n FROM cadastros.vendedor WHERE tenant_id = $1', [A]))[0]!.n);
    expect(countDepois).toBe(countAntes);

    await expect(
      chamar(A, 'PATCH', '/vendedores/:id', {
        params: { id: vendManual.id },
        corpo: { external_id: 'VEND-OUTRO' },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });

    // 🔴 #3: PUT repetido em /v1/clientes/ext:CLI-01 mantém exatamente 1 contato (idempotente) e PATCH substitui sem duplicar
    const payloadCli = {
      razao_social: 'Autopeças Rio Negro Ltda',
      nome_fantasia: 'Rio Negro Peças',
      documento: '19131243000197',
      filial_external_id: 'FIL-MATRIZ',
      vendedor_external_id: 'VEND-01',
      limite_credito_cents: 500000,
      prazo_medio_max_dias: 45,
      endereco: { logradouro: 'Av. Constantino Nery', numero: '500', bairro: 'Flores', cidade: 'Manaus', uf: 'AM', cep: '69058795' },
      contatos: [{ nome: 'João Comprador', email: 'compras@rionegro.invalid', telefone: '92999990000', papel: 'compras' }],
      ativo: true,
    };
    const putCli1 = await chamar(A, 'PUT', '/clientes/:id', { params: { id: 'ext:CLI-01' }, corpo: payloadCli });
    const putCli2 = await chamar(A, 'PUT', '/clientes/:id', { params: { id: 'ext:CLI-01' }, corpo: payloadCli });
    expect((putCli1.resposta.corpo as { contatos: unknown[] }).contatos).toHaveLength(1);
    expect((putCli2.resposta.corpo as { contatos: unknown[] }).contatos).toHaveLength(1);

    const patchCliCont = await chamar(A, 'PATCH', '/clientes/:id', {
      params: { id: 'ext:CLI-01' },
      corpo: { contatos: [{ nome: 'Ana Financeiro', email: 'ana@rionegro.invalid', telefone: null, papel: 'financeiro' }] },
    });
    expect((patchCliCont.resposta.corpo as { contatos: { nome: string }[] }).contatos).toEqual([
      expect.objectContaining({ nome: 'Ana Financeiro' }),
    ]);

    // 🔴 #4: POST /v1/estoque com outro external_id para o mesmo (FIL-MATRIZ, PROD-01) → 409 CONFLITO preservando EST-01
    await expect(
      chamar(A, 'POST', '/estoque', {
        corpo: { external_id: 'EST-CONFLITO', filial_external_id: 'FIL-MATRIZ', produto_external_id: 'PROD-01', saldo: 99, ativo: true },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });
    expect((await chamar(A, 'GET', '/estoque/:id', { params: { id: 'ext:EST-01' } })).resposta.corpo).toMatchObject({ external_id: 'EST-01' });

    // 🟡 #5: vendedor manual (external_id IS NULL) fica protegido em carga completa e evento de inativação sai na outbox
    const vendManualProtegido = await app.comTenant(A, (tx) =>
      repositoriosSql(tx).vendedores.inserir({
        codigo: 'BKO-PROT',
        nome: 'Manual Protegido',
        filial_id: String(filMatriz.id),
        usuario_id: null,
        external_id: null,
      }),
    );
    const evAntes = Number((await admin("SELECT count(*)::int AS n FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'cadastros.vendedor.alterado@1' AND agregado_id = $2", [A, vendManual.id]))[0]!.n);
    const executor = criarExecutorEntradaLote({ repositorios: repositoriosSql, entrada: entradaSql, outbox, auditoria, fila });
    const agoraIso = new Date().toISOString();
    // Mantém VEND-01 e inativa VEND-BKO-VINC (1 de 2 = 50% > 30%? Para cair <= 30%, vamos manter VEND-01 e testar após confirmar)
    const envio = await chamar(A, 'POST', '/vendedores/lotes', {
      cabecalhos: { 'idempotency-key': 'chave-pg-protege-bko-01' },
      corpo: {
        versao_contrato: 'v1',
        modo: 'completo',
        enviado_em: agoraIso,
        sessao: { id: randomUUID(), parte: 1, ultimo: true },
        registros: [{ external_id: 'VEND-01', alterado_em: agoraIso, ativo: true, nome: 'Carlos Silva Reativado' }],
      },
    });
    const loteId = LoteAceitoRest.parse(envio.resposta.corpo).lote_id;
    const TOKEN = 'tok-bko-protegido';
    const execComToken = criarExecutorEntradaLote({ repositorios: repositoriosSql, entrada: entradaSql, outbox, auditoria, fila, gerarTokenConfirmacao: () => TOKEN });
    await worker.comTenant(A, (tx) => execComToken.executar({ id: 'tr-bko-pg-1', tipo: TRABALHO_ENTRADA_LOTE, tenant_id: A, payload: { lote_id: loteId }, tentativas: 0 }, tx));
    await chamar(A, 'POST', '/lotes/:id/confirmar-inativacao', {
      params: { id: loteId },
      cabecalhos: { [CABECALHOS_API_REST.confirmarInativacao]: TOKEN },
    });
    await worker.comTenant(A, (tx) => executor.executar({ id: 'tr-bko-pg-2', tipo: TRABALHO_ENTRADA_LOTE, tenant_id: A, payload: { lote_id: loteId }, tentativas: 0 }, tx));

    // Manual protegido segue ativo (`deleted_at IS NULL`) e evento da inativação de `vendManual` (VEND-BKO-VINC) foi publicado
    expect((await chamar(A, 'GET', '/vendedores/:id', { params: { id: vendManualProtegido.id } })).resposta.corpo).toMatchObject({ ativo: true, deleted_at: null });
    const evDepois = Number((await admin("SELECT count(*)::int AS n FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'cadastros.vendedor.alterado@1' AND agregado_id = $2", [A, vendManual.id]))[0]!.n);
    expect(evDepois).toBeGreaterThan(evAntes);

    // 🟡 #7: inativar tabela_preco oculta itens dela quando GET /v1/precos?incluir_inativos=false e os exibe com incluir_inativos=true
    const prc = (await chamar(A, 'GET', '/precos/:id', { params: { id: 'ext:PRC-01' } })).resposta.corpo as Record<string, unknown>;
    await admin('UPDATE cadastros.tabela_preco SET deleted_at = now() WHERE id = $1', [prc.tabela_preco_id]);
    const precosAtivos = RespostaListaDelta.parse(
      (await chamar(A, 'GET', '/precos', { consulta: { incluir_inativos: false } })).resposta.corpo,
    );
    expect(precosAtivos.itens.map((x) => x.external_id)).not.toContain('PRC-01');
    const precosComInativos = RespostaListaDelta.parse(
      (await chamar(A, 'GET', '/precos', { consulta: { incluir_inativos: true } })).resposta.corpo,
    );
    expect(precosComInativos.itens.find((x) => x.external_id === 'PRC-01')).toMatchObject({ ativo: false });
  }, 90_000);

  it('T-0218: paridade aditiva de clientes (160 chars, crédito/NCC, contatos, localização) e produtos (200/80 chars, desconto_maximo_pct, etiquetas)', async () => {
    // 1. Produto com descrição 200 chars, marca 80 chars, desconto_maximo_pct e etiquetas (POST + GET + PATCH)
    const desc200 = `${'Filtro de Óleo Sintético Linha Pesada Diesel Turbinado '.repeat(3)}Alta Performance 200c`.slice(0, 200);
    const marca80 = `${'Fabricante Automotivo Internacional '.repeat(2)}OEM 80c`.slice(0, 80);
    expect(desc200.length).toBeLessThanOrEqual(200);
    expect(desc200.length).toBeGreaterThan(120);
    expect(marca80.length).toBeGreaterThan(60);

    const postProd = await chamar(A, 'POST', '/produtos', {
      cabecalhos: { 'idempotency-key': 'chave-t0218-prod-01' },
      corpo: {
        external_id: 'PROD-T0218',
        sku: 'SKU-T0218',
        nome: desc200,
        unidade: 'UN',
        ncm: '2202.10.00',
        cest: '03.007.00',
        marca: marca80,
        desconto_maximo_pct: 12.5,
        etiquetas: ['linha-pesada', 'promocao'],
        ativo: true,
      },
    });
    expect(postProd.resposta.status).toBe(201);
    expect(postProd.resposta.corpo).toMatchObject({
      external_id: 'PROD-T0218',
      descricao: desc200,
      marca: marca80,
      desconto_maximo_pct: 12.5,
      etiquetas: ['linha-pesada', 'promocao'],
    });

    const patchProd = await chamar(A, 'PATCH', '/produtos/:id', {
      params: { id: 'ext:PROD-T0218' },
      corpo: { desconto_maximo_pct: 15, etiquetas: ['destaque'] },
    });
    expect(patchProd.resposta.status).toBe(200);
    expect(patchProd.resposta.corpo).toMatchObject({
      desconto_maximo_pct: 15,
      etiquetas: ['destaque'],
    });

    // Cria tabela de preço ativa para vincular via tabela_preco_external_id
    const postPrecoT = await chamar(A, 'POST', '/precos', {
      cabecalhos: { 'idempotency-key': 'chave-t0218-prc-01' },
      corpo: {
        external_id: 'PRC-T0218',
        tabela_external_id: 'TAB-T0218',
        tabela_nome: 'Tabela T-0218',
        vigencia_inicio: '2026-01-01',
        produto_external_id: 'PROD-T0218',
        unidade: 'UN',
        filial_external_id: 'FIL-MATRIZ',
        preco_cents: 8990,
        ativo: true,
      },
    });
    expect(postPrecoT.resposta.status).toBe(201);

    // 2. Cliente com razão social 160 chars, contatos com cargo, localização, observação, tabela_preco e crédito disponível / NCC separados
    const razao160 = `${'Distribuidora Amazônica de Peças Automotivas e Acessórios Comerciais '.repeat(2)}Manaus AM Ltda`.slice(0, 160);
    expect(razao160.length).toBeGreaterThan(100);
    expect(razao160.length).toBeLessThanOrEqual(160);

    const postCli = await chamar(A, 'POST', '/clientes', {
      cabecalhos: { 'idempotency-key': 'chave-t0218-cli-01' },
      corpo: {
        external_id: 'CLI-T0218',
        razao_social: razao160,
        nome_fantasia: 'Amazônica Peças T-0218 Matriz',
        documento: '11222333000181',
        filial_external_id: 'FIL-MATRIZ',
        vendedor_external_id: 'VEND-01',
        tabela_preco_external_id: 'TAB-T0218',
        limite_credito_cents: 1_000_000,
        credito_disponivel_cents: 750_000,
        credito_devolucao_cents: 45_250,
        telefone: '(92) 98888-1234',
        email: 'compras@amazonica.invalid',
        latitude: -3.119028,
        longitude: -60.021731,
        observacao: 'Entregar somente em horário comercial',
        endereco: { logradouro: 'Av. Djalma Batista', numero: '1000', bairro: 'Chapada', cidade: 'Manaus', uf: 'AM', cep: '69050010' },
        contatos: [{ nome: 'Marcos Compras', email: 'marcos@amazonica.invalid', telefone: '(92) 98888-1234', cargo: 'Gerente de Compras' }],
        ativo: true,
      },
    });
    expect(postCli.resposta.status).toBe(201);
    expect(postCli.resposta.corpo).toMatchObject({
      external_id: 'CLI-T0218',
      razao_social: razao160,
      tabela_preco_external_id: 'TAB-T0218',
      limite_credito_cents: 1_000_000,
      credito_disponivel_cents: 750_000,
      credito_devolucao_cents: 45_250,
      telefone: '(92) 98888-1234',
      email: 'compras@amazonica.invalid',
      latitude: -3.119028,
      longitude: -60.021731,
      observacao: 'Entregar somente em horário comercial',
    });
    expect((postCli.resposta.corpo as { contatos: Record<string, unknown>[] }).contatos).toEqual([
      expect.objectContaining({ nome: 'Marcos Compras', papel: 'Gerente de Compras', cargo: 'Gerente de Compras' }),
    ]);

    const patchCli = await chamar(A, 'PATCH', '/clientes/:id', {
      params: { id: 'ext:CLI-T0218' },
      corpo: { credito_disponivel_cents: 600_000, credito_devolucao_cents: 90_000, observacao: 'Atualizado via PATCH' },
    });
    expect(patchCli.resposta.status).toBe(200);
    expect(patchCli.resposta.corpo).toMatchObject({
      credito_disponivel_cents: 600_000,
      credito_devolucao_cents: 90_000,
      observacao: 'Atualizado via PATCH',
    });

    // GET delta preserva todos os campos aditivos
    const getCli = await chamar(A, 'GET', '/clientes/:id', { params: { id: 'ext:CLI-T0218' } });
    expect(getCli.resposta.status).toBe(200);
    expect(getCli.resposta.corpo).toMatchObject({
      razao_social: razao160,
      credito_disponivel_cents: 600_000,
      credito_devolucao_cents: 90_000,
      tabela_preco_external_id: 'TAB-T0218',
    });
  }, 60_000);

  it('RN-CAD-19: POST, GET e PATCH preservam o catálogo completo e recusam excesso na escrita unitária', async () => {
    const referencias = Array.from({ length: 32 }, (_, i) => ({ codigo: `00-${i}`, marca_nome: `Marca ${i}`, marca_external_id: `M-${i}` }));
    const aplicacao = 'ç'.repeat(19_999) + '😀';
    const params = { id: 'ext:CAT-32' };
    const corpo = { external_id: 'CAT-32', sku: 'CAT-32', nome: 'Produto com referências', unidade: 'UN', ncm: '22021000', cest: '0300700', aplicacao, referencias };
    const post = await chamar(A, 'POST', '/produtos', { cabecalhos: { 'idempotency-key': 'chave-cat-32-prod' }, corpo });
    expect(post.resposta.status).toBe(201);
    expect(post.resposta.corpo).toMatchObject({ aplicacao, referencias });
    const parcial = await chamar(A, 'PATCH', '/produtos/:id', { params, corpo: { nome: 'Produto alterado' } });
    expect(parcial.resposta.corpo).toMatchObject({ nome: 'Produto alterado', aplicacao, referencias });
    for (const invalido of [{ referencias: [...referencias, { codigo: '33' }] }, { aplicacao: `${aplicacao}x` }]) {
      await expect(chamar(A, 'PATCH', '/produtos/:id', { params, corpo: invalido })).rejects.toMatchObject({ status: 422, codigo: 'RN-CAD-19' });
    }
    expect((await chamar(A, 'GET', '/produtos/:id', { params })).resposta.corpo).toMatchObject({ aplicacao, referencias });
    const invertidas = [...referencias].reverse();
    const troca = await chamar(A, 'PUT', '/produtos/:id', { params, corpo: { ...corpo, referencias: invertidas } });
    expect(troca.resposta.corpo).toMatchObject({ aplicacao, referencias: invertidas });
    await expect(chamar(B, 'GET', '/produtos/:id', { params })).rejects.toMatchObject({ status: 404 });
  }, 60_000);

  it('RN-CAD-19: lote REST aceita 23 referências sem corte e avisa apenas no produto que excede 32 ou 20.000 caracteres', async () => {
    const enviado_em = new Date().toISOString();
    const limite = 'á'.repeat(19_999) + '😀';
    const registros = [23, 33].map((n) => ({
      external_id: `REF-${n}`, sku: `REF-${n}`, nome: `Produto ${n}`, unidade: 'UN', ncm: '22021000', cest: '0300700',
      ativo: true, alterado_em: enviado_em, aplicacao: n === 23 ? 'á'.repeat(9_710) : limite + 'x',
      referencias: Array.from({ length: n }, (_, i) => ({ codigo: `00-${n}-${i}`, marca_nome: `Marca ${i}`, marca_external_id: null })),
    }));
    const envio = await chamar(B, 'POST', '/produtos/lotes', {
      cabecalhos: { 'idempotency-key': 'chave-ref-lote-rest' },
      corpo: { versao_contrato: 'v1', modo: 'delta', enviado_em, registros },
    });
    const lote_id = LoteAceitoRest.parse(envio.resposta.corpo).lote_id;
    const executor = criarExecutorEntradaLote({ repositorios: repositoriosSql, entrada: entradaSql, outbox, auditoria, fila });
    await worker.comTenant(B, (tx) => executor.executar({ id: 'tr-ref-lote', tipo: TRABALHO_ENTRADA_LOTE, tenant_id: B, payload: { lote_id }, tentativas: 0 }, tx));
    const r = RespostaLoteRest.parse((await chamar(B, 'GET', '/lotes/:id', { params: { id: lote_id } })).resposta.corpo);
    expect(r).toMatchObject({ status: 'concluido', erros: [], contagens: { novas: 2 } });
    expect(r.avisos.map((a) => [a.indice, a.codigo])).toEqual([[1, 'aplicacao_cortada'], [1, 'referencias_cortadas']]);
    const lista = RespostaListaDelta.parse((await chamar(B, 'GET', '/produtos')).resposta.corpo);
    for (const item of registros) {
      const salvo = lista.itens.find((p) => p.external_id === item.external_id);
      expect(salvo?.aplicacao).toBe(item.external_id === 'REF-23' ? item.aplicacao : limite);
      expect(salvo?.referencias).toEqual(item.referencias.slice(0, 32));
    }
  }, 60_000);

  it('RN-CAD-19: PATCH apenas de referências em produto do BKO sem external_id aparece no delta e permite limpeza', async () => {
    const p = await app.comTenant(A, (tx) => repositoriosSql(tx).produtos.inserir(ProdutoDados.parse({
      codigo: 'BKO-REFS', descricao: 'Produto manual', unidade_comercial: 'UN', unidade_tributavel: 'UN',
      grupo_tributacao: 'PADRAO', ncm: '22021000', cest: '0300700', aplicacao: 'Original',
    })));
    const params = { id: p.id };
    const antes = (await chamar(A, 'GET', '/produtos/:id', { params })).resposta.corpo as { updated_at: string };
    const referencias = Array.from({ length: 32 }, (_, i) => ({ codigo: `R${i}` }));
    const patch = await chamar(A, 'PATCH', '/produtos/:id', { params, corpo: { referencias } });
    expect(patch.resposta.corpo).toMatchObject({ referencias, aplicacao: 'Original', external_id: null });
    const cursor = codificarCursorDelta({ updated_at: antes.updated_at, id: p.id });
    const delta = RespostaListaDelta.parse((await chamar(A, 'GET', '/produtos', { consulta: { cursor } })).resposta.corpo);
    expect(delta.itens).toMatchObject([{ id: p.id, referencias }]);
    await expect(chamar(A, 'PUT', '/produtos/:id', { params, corpo: { referencias: [...referencias, { codigo: '33' }] } })).rejects.toMatchObject({ status: 422, codigo: 'RN-CAD-19' });
    const limpo = await chamar(A, 'PATCH', '/produtos/:id', { params, corpo: { referencias: null, aplicacao: null } });
    expect(limpo.resposta.corpo).toMatchObject({ referencias: [], aplicacao: null });
  }, 60_000);

  it('T-0223 e T-0225: grava e devolve similares[], previsão de chegada no estoque e regras CIF da filial via REST', async () => {
    // 1. Filial com regras comerciais e gatilho Frete CIF grátis (T-0225)
    const patchFil = await chamar(A, 'PATCH', '/filiais/:id', {
      params: { id: 'ext:FIL-MATRIZ' },
      corpo: {
        minimo_cif_cents: 250_000,
        minimo_faturamento_cents: 50_000,
        modalidade_frete_padrao: 'cif',
      },
    });
    expect(patchFil.resposta.status).toBe(200);
    expect(patchFil.resposta.corpo).toMatchObject({
      external_id: 'FIL-MATRIZ',
      minimo_cif_cents: 250_000,
      minimo_faturamento_cents: 50_000,
      modalidade_frete_padrao: 'cif',
    });

    // 2. Produtos similares (T-0223)
    const postSim = await chamar(A, 'POST', '/produtos', {
      cabecalhos: { 'idempotency-key': 'chave-t0223-sim-01' },
      corpo: {
        external_id: 'FIL-0195',
        sku: 'FIL-0195',
        nome: 'Filtro Óleo Blindado 1.0/1.6 Mann',
        unidade: 'UN',
        ncm: '2202.10.00',
        cest: '03.007.00',
        marca: 'Mann-Filter',
        ativo: true,
      },
    });
    expect(postSim.resposta.status).toBe(201);

    const postPrinc = await chamar(A, 'POST', '/produtos', {
      cabecalhos: { 'idempotency-key': 'chave-t0223-princ-01' },
      corpo: {
        external_id: 'FIL-0192',
        sku: 'FIL-0192',
        nome: 'Filtro Óleo Blindado 1.0/1.6 Tecfil',
        unidade: 'UN',
        ncm: '2202.10.00',
        cest: '03.007.00',
        marca: 'Tecfil',
        similares: ['FIL-0195'],
        ativo: true,
      },
    });
    expect(postPrinc.resposta.status).toBe(201);
    expect(postPrinc.resposta.corpo).toMatchObject({
      external_id: 'FIL-0192',
      similares: ['FIL-0195'],
    });

    // 3. Estoque sem saldo + previsão de chegada (OC e quantidade escala 4; T-0223)
    const postEst = await chamar(A, 'POST', '/estoque', {
      cabecalhos: { 'idempotency-key': 'chave-t0223-est-01' },
      corpo: {
        external_id: 'EST-FIL-0192',
        deposito_external_id: 'PRINCIPAL',
        filial_external_id: 'FIL-MATRIZ',
        produto_external_id: 'FIL-0192',
        saldo: 0,
        previsao_chegada_em: '2026-12-12',
        oc_numero: 'OC #918',
        oc_quantidade: 400,
        ativo: true,
      },
    });
    expect(postEst.resposta.status).toBe(201);
    expect(postEst.resposta.corpo).toMatchObject({
      external_id: 'EST-FIL-0192',
      saldo: 0,
      previsao_chegada_em: '2026-12-12',
      oc_numero: 'OC #918',
      oc_quantidade_escala4: 4_000_000,
      oc_quantidade: 400,
    });

    const getEst = await chamar(A, 'GET', '/estoque/:id', { params: { id: 'ext:EST-FIL-0192' } });
    expect(getEst.resposta.status).toBe(200);
    expect(getEst.resposta.corpo).toMatchObject({
      previsao_chegada_em: '2026-12-12',
      oc_numero: 'OC #918',
      oc_quantidade: 400,
    });
  }, 60_000);

  it('ADR 0035: arvore_catalogo embutida em POST/PUT/PATCH/GET /v1/produtos e /v1/produtos/lotes, árvore heterogênea, limpeza de órfãos e 404 em /v1/catalogo', async () => {
    // 0. Ausência/404 em /v1/catalogo e /v1/cursores/catalogo
    expect(rotas.find((r) => r.caminho.startsWith('/catalogo'))).toBeUndefined();
    await expect(chamar(A, 'GET', '/cursores/:entidade', { params: { entidade: 'catalogo' } })).rejects.toMatchObject({ status: 404 });

    // 1. POST /v1/produtos com 3 níveis cria 3 nós ARV:... e devolve arvore_catalogo ordenada raiz → folha + categoria
    const r1 = await chamar(A, 'POST', '/produtos', {
      cabecalhos: { 'idempotency-key': 'chave-adr35-01' },
      corpo: {
        external_id: 'ARV-P1',
        sku: 'ARV-SKU-1',
        nome: 'Amortecedor Dianteiro',
        unidade: 'UN',
        ncm: '22021000',
        cest: '0300700',
        arvore_catalogo: ['Suspensão', 'Amortecedores', 'Dianteiros'],
        ativo: true,
      },
    });
    expect(r1.resposta.status).toBe(201);
    expect(r1.resposta.corpo).toMatchObject({
      external_id: 'ARV-P1',
      arvore_catalogo: ['Suspensão', 'Amortecedores', 'Dianteiros'],
      categoria: 'Suspensão',
      catalogo_no_external_id: 'ARV:SUSPENSAO/AMORTECEDORES/DIANTEIROS',
    });

    // 2. Idempotência + árvore heterogênea (RN-CAD-18): outro produto no nó intermediário ['Suspensão', 'Amortecedores']
    const r2 = await chamar(A, 'POST', '/produtos', {
      cabecalhos: { 'idempotency-key': 'chave-adr35-02' },
      corpo: {
        external_id: 'ARV-P2',
        sku: 'ARV-SKU-2',
        nome: 'Kit Amortecedor Genérico',
        unidade: 'UN',
        ncm: '22021000',
        cest: '0300700',
        arvore_catalogo: ['  Suspensão  ', 'Amortecedores'],
        ativo: true,
      },
    });
    expect(r2.resposta.status).toBe(201);
    expect(r2.resposta.corpo).toMatchObject({
      external_id: 'ARV-P2',
      arvore_catalogo: ['Suspensão', 'Amortecedores'],
      categoria: 'Suspensão',
    });
    const nosSusp = await admin(
      "SELECT external_id, nivel, deleted_at, ativo FROM cadastros.catalogo_no WHERE tenant_id = $1 AND external_id LIKE 'ARV:SUSPENSAO%' ORDER BY nivel",
      [A],
    );
    expect(nosSusp.map((n) => `${n.external_id}:${n.nivel}:${n.ativo}`)).toEqual([
      'ARV:SUSPENSAO:1:true',
      'ARV:SUSPENSAO/AMORTECEDORES:2:true',
      'ARV:SUSPENSAO/AMORTECEDORES/DIANTEIROS:3:true',
    ]);

    // 3. Troca de pasta via PUT /v1/produtos/:id: limpa Dianteiros (órfão), preserva Amortecedores (usado por ARV-P2) e Suspensão
    const rPut = await chamar(A, 'PUT', '/produtos/:id', {
      params: { id: 'ext:ARV-P1' },
      corpo: {
        sku: 'ARV-SKU-1',
        nome: 'Mola Helicoidal',
        unidade: 'UN',
        ncm: '22021000',
        cest: '0300700',
        arvore_catalogo: ['Suspensão', 'Molas'],
        ativo: true,
      },
    });
    expect(rPut.resposta.status).toBe(200);
    expect(rPut.resposta.corpo).toMatchObject({
      arvore_catalogo: ['Suspensão', 'Molas'],
      categoria: 'Suspensão',
    });
    const dianteirosAposTroca = (await admin(
      "SELECT deleted_at, ativo FROM cadastros.catalogo_no WHERE tenant_id = $1 AND external_id = 'ARV:SUSPENSAO/AMORTECEDORES/DIANTEIROS'",
      [A],
    ))[0]!;
    expect(dianteirosAposTroca.deleted_at).not.toBeNull();
    expect(dianteirosAposTroca.ativo).toBe(false);
    const amortAposTroca = (await admin(
      "SELECT deleted_at, ativo FROM cadastros.catalogo_no WHERE tenant_id = $1 AND external_id = 'ARV:SUSPENSAO/AMORTECEDORES'",
      [A],
    ))[0]!;
    expect(amortAposTroca.deleted_at).toBeNull();
    expect(amortAposTroca.ativo).toBe(true);

    // 4. PATCH com arvore_catalogo: null desvincula ARV-P2 e limpa Amortecedores, preservando Suspensão (ainda tem Molas!)
    const rPatchNull = await chamar(A, 'PATCH', '/produtos/:id', {
      params: { id: 'ext:ARV-P2' },
      corpo: { arvore_catalogo: null },
    });
    expect(rPatchNull.resposta.status).toBe(200);
    expect(rPatchNull.resposta.corpo).toMatchObject({
      catalogo_no_id: null,
      arvore_catalogo: [],
      categoria: null,
    });
    const suspAposNull = await admin(
      "SELECT external_id, deleted_at, ativo FROM cadastros.catalogo_no WHERE tenant_id = $1 AND external_id IN ('ARV:SUSPENSAO', 'ARV:SUSPENSAO/AMORTECEDORES', 'ARV:SUSPENSAO/MOLAS') ORDER BY external_id",
      [A],
    );
    expect(suspAposNull.map((n) => `${n.external_id}:${n.deleted_at === null}:${n.ativo}`)).toEqual([
      'ARV:SUSPENSAO:true:true',
      'ARV:SUSPENSAO/AMORTECEDORES:false:false',
      'ARV:SUSPENSAO/MOLAS:true:true',
    ]);

    // 5. Reativação automática de nós soft-deleted + desvinculação via []
    const rReativar = await chamar(A, 'PATCH', '/produtos/:id', {
      params: { id: 'ext:ARV-P2' },
      corpo: { arvore_catalogo: ['Suspensão', 'Amortecedores', 'Dianteiros'] },
    });
    expect(rReativar.resposta.status).toBe(200);
    expect(rReativar.resposta.corpo).toMatchObject({
      arvore_catalogo: ['Suspensão', 'Amortecedores', 'Dianteiros'],
      categoria: 'Suspensão',
    });
    const rPatchVazio = await chamar(A, 'PATCH', '/produtos/:id', {
      params: { id: 'ext:ARV-P2' },
      corpo: { arvore_catalogo: [] },
    });
    expect(rPatchVazio.resposta.status).toBe(200);
    expect(rPatchVazio.resposta.corpo).toMatchObject({
      catalogo_no_id: null,
      arvore_catalogo: [],
      categoria: null,
    });

    // 6. PATCH sem arvore_catalogo (só nome) mantém a árvore de ARV-P1 intacta
    const rPatchNome = await chamar(A, 'PATCH', '/produtos/:id', {
      params: { id: 'ext:ARV-P1' },
      corpo: { nome: 'Mola Helicoidal Reforçada' },
    });
    expect(rPatchNome.resposta.status).toBe(200);
    expect(rPatchNome.resposta.corpo).toMatchObject({
      nome: 'Mola Helicoidal Reforçada',
      arvore_catalogo: ['Suspensão', 'Molas'],
      categoria: 'Suspensão',
    });

    // 7. Lote assíncrono POST /v1/produtos/lotes com árvore heterogênea + GET /v1/produtos e GET /v1/produtos/:id
    const rLote = await chamar(A, 'POST', '/produtos/lotes', {
      cabecalhos: { 'idempotency-key': 'chave-adr35-lote-01' },
      corpo: {
        versao_contrato: 'v1',
        modo: 'delta',
        enviado_em: new Date().toISOString(),
        registros: [
          {
            external_id: 'ARV-LOTE-1',
            alterado_em: new Date().toISOString(),
            ativo: true,
            sku: 'ARV-L1',
            nome: 'Correia Dentada',
            unidade: 'UN',
            ncm: '22021000',
            cest: '0300700',
            arvore_catalogo: ['Motor', 'Distribuição'],
          },
          {
            external_id: 'ARV-LOTE-2',
            alterado_em: new Date().toISOString(),
            ativo: true,
            sku: 'ARV-L2',
            nome: 'Tensor da Correia',
            unidade: 'UN',
            ncm: '22021000',
            cest: '0300700',
            arvore_catalogo: ['Motor', 'Distribuição', 'Tensores'],
          },
        ],
      },
    });
    expect(rLote.resposta.status).toBe(202);
    const loteId = LoteAceitoRest.parse(rLote.resposta.corpo).lote_id;
    const executor = criarExecutorEntradaLote({
      repositorios: repositoriosSql,
      entrada: entradaSql,
      outbox,
      auditoria,
      fila,
      agora: () => new Date(),
    });
    await worker.comTenant(A, (tx) =>
      executor.executar({ id: 'tr-adr35-1', tipo: TRABALHO_ENTRADA_LOTE, tenant_id: A, payload: { lote_id: loteId }, tentativas: 0 }, tx),
    );
    const resLote = RespostaLoteRest.parse((await chamar(A, 'GET', '/lotes/:id', { params: { id: loteId } })).resposta.corpo);
    expect(resLote).toMatchObject({ status: 'concluido', erros: [], contagens: { novas: 2 } });

    // GET /v1/produtos/:id e GET /v1/produtos devolvem arvore_catalogo ordenada raiz → folha
    const getL2 = await chamar(A, 'GET', '/produtos/:id', { params: { id: 'ext:ARV-LOTE-2' } });
    expect(getL2.resposta.status).toBe(200);
    expect(getL2.resposta.corpo).toMatchObject({
      external_id: 'ARV-LOTE-2',
      arvore_catalogo: ['Motor', 'Distribuição', 'Tensores'],
      categoria: 'Motor',
    });

    const listaProds = RespostaListaDelta.parse((await chamar(A, 'GET', '/produtos', { consulta: { limite: 100 } })).resposta.corpo);
    const porExt = new Map(listaProds.itens.map((p) => [p.external_id, p]));
    expect(porExt.get('ARV-LOTE-1')).toMatchObject({ arvore_catalogo: ['Motor', 'Distribuição'], categoria: 'Motor' });
    expect(porExt.get('ARV-LOTE-2')).toMatchObject({ arvore_catalogo: ['Motor', 'Distribuição', 'Tensores'], categoria: 'Motor' });
    expect(porExt.get('ARV-P1')).toMatchObject({ arvore_catalogo: ['Suspensão', 'Molas'], categoria: 'Suspensão' });
    expect(porExt.get('ARV-P2')).toMatchObject({ arvore_catalogo: [], categoria: null });
  }, 90_000);

  it('ERP-01 e CICLO-02/03: Suporte/Suporte+/Suporte- nas duas ordens (primeira carga, delta e reenvio isolado) e GET /v1/filiais com codigo', async () => {
    // 1. CICLO-02/03: GET /v1/filiais e GET /v1/filiais/:id devolvem codigo (ordem do CNPJ, 4 dígitos)
    const rFil02 = await chamar(A, 'PUT', '/filiais/:id', {
      params: { id: 'ext:FIL-ORDEM-02' },
      corpo: {
        codigo: '99',
        nome: 'Filial Ordem 0002',
        cnpj: '11222333000262',
        crt: '3',
        regime_pis_cofins: 'nao_cumulativo',
        logradouro: 'Av. Brasil',
        numero: '200',
        bairro: 'Compensa',
        cidade: 'Manaus',
        uf: 'AM',
        cep: '69036110',
        ativo: true,
      },
    });
    expect(rFil02.resposta.status).toBe(201);
    expect(rFil02.resposta.corpo).toMatchObject({ external_id: 'FIL-ORDEM-02', codigo: '0002', cnpj: '11222333000262' });
    expect((await chamar(A, 'GET', '/filiais/:id', { params: { id: 'ext:FIL-ORDEM-02' } })).resposta.corpo).toMatchObject({
      external_id: 'FIL-ORDEM-02',
      codigo: '0002',
    });
    const listaFil = RespostaListaDelta.parse((await chamar(A, 'GET', '/filiais', { consulta: { limite: 50 } })).resposta.corpo);
    const filPorExt = new Map(listaFil.itens.map((f) => [f.external_id, f]));
    expect(filPorExt.get('FIL-ORDEM-02')).toMatchObject({ codigo: '0002' });

    // 2. ERP-01: executor de lotes para primeira carga (completo), delta e reenvio isolado nas duas ordens, em tenants limpos
    const executor = criarExecutorEntradaLote({
      repositorios: repositoriosSql,
      entrada: entradaSql,
      outbox,
      auditoria,
      fila,
      agora: () => new Date(),
    });
    const itemProd = (ext: string, sku: string, nome: string, arvore: string[]) => ({
      external_id: ext,
      alterado_em: new Date().toISOString(),
      ativo: true,
      sku,
      nome,
      unidade: 'UN',
      ncm: '22021000',
      cest: '0300700',
      arvore_catalogo: arvore,
    });

    for (const [slug, prefixo, ordem] of [
      ['orda', 'erp01aa1', ['Suporte+', 'Suporte-'] as const],
      ['ordb', 'erp01bb2', ['Suporte-', 'Suporte+'] as const],
    ] as const) {
      const tenantId = await criarTenant(efemero.admin, `erp01-${slug}`, ['cadastros']);
      const credId = (
        await admin(
          `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
           VALUES ($1, $2, decode($3, 'hex'), $4) RETURNING id`,
          [tenantId, `conector-${slug}`, 'cc'.repeat(32), prefixo],
        )
      )[0]!.id as string;
      const rodarLote = async (chave: string, modo: 'completo' | 'delta', registros: Record<string, unknown>[]) => {
        const r = await chamar(tenantId, 'POST', '/produtos/lotes', {
          conectorId: `conector-${slug}`,
          credencialId: credId,
          cabecalhos: { 'idempotency-key': chave },
          corpo: {
            versao_contrato: 'v1',
            modo,
            enviado_em: new Date().toISOString(),
            ...(modo === 'completo' ? { sessao: { id: randomUUID(), parte: 1, ultimo: true } } : {}),
            registros,
          },
        });
        expect(r.resposta.status).toBe(202);
        const loteId = LoteAceitoRest.parse(r.resposta.corpo).lote_id;
        await worker.comTenant(tenantId, (tx) =>
          executor.executar({ id: `tr-${chave}`, tipo: TRABALHO_ENTRADA_LOTE, tenant_id: tenantId, payload: { lote_id: loteId }, tentativas: 0 }, tx),
        );
        return RespostaLoteRest.parse(
          (await chamar(tenantId, 'GET', '/lotes/:id', { conectorId: `conector-${slug}`, credencialId: credId, params: { id: loteId } })).resposta.corpo,
        );
      };

      // Primeira carga (modo completo) na ordem definida
      const primeira = await rodarLote(`chave-erp01-${slug}-completo`, 'completo', [
        itemProd(`ERP01-${slug}-1`, `SKU-${slug}-1`, `Produto ${ordem[0]}`, ['Fixacao', ordem[0]]),
        itemProd(`ERP01-${slug}-2`, `SKU-${slug}-2`, `Produto ${ordem[1]}`, ['Fixacao', ordem[1]]),
      ]);
      expect(primeira).toMatchObject({ status: 'concluido', erros: [], contagens: { novas: 2 } });

      // Delta acrescentando "Suporte" e atualizando o primeiro item
      const delta = await rodarLote(`chave-erp01-${slug}-delta`, 'delta', [
        itemProd(`ERP01-${slug}-BASE`, `SKU-${slug}-BASE`, 'Produto Suporte', ['Fixacao', 'Suporte']),
        itemProd(`ERP01-${slug}-1`, `SKU-${slug}-1`, `Produto ${ordem[0]} Delta`, ['Fixacao', ordem[0]]),
      ]);
      expect(delta).toMatchObject({ status: 'concluido', erros: [] });

      // Reenvio isolado via PUT e PATCH /v1/produtos/:id
      const reenvioPut = await chamar(tenantId, 'PUT', '/produtos/:id', {
        conectorId: `conector-${slug}`,
        credencialId: credId,
        params: { id: `ext:ERP01-${slug}-2` },
        corpo: { sku: `SKU-${slug}-2`, nome: `Produto ${ordem[1]} Reenvio`, unidade: 'UN', ncm: '22021000', cest: '0300700', arvore_catalogo: ['Fixacao', ordem[1]], ativo: true },
      });
      expect(reenvioPut.resposta.status).toBe(200);
      expect(reenvioPut.resposta.corpo).toMatchObject({ arvore_catalogo: ['Fixacao', ordem[1]] });

      const reenvioPatch = await chamar(tenantId, 'PATCH', '/produtos/:id', {
        conectorId: `conector-${slug}`,
        credencialId: credId,
        params: { id: `ext:ERP01-${slug}-1` },
        corpo: { arvore_catalogo: ['Fixacao', ordem[0]] },
      });
      expect(reenvioPatch.resposta.status).toBe(200);
      expect(reenvioPatch.resposta.corpo).toMatchObject({ arvore_catalogo: ['Fixacao', ordem[0]] });

      // Conferência no PostgreSQL real: 3 nós distintos sob Fixacao, sem colisão nem sobrescrita
      const nos = await admin(
        `SELECT external_id, codigo, nome FROM cadastros.catalogo_no WHERE tenant_id = $1 AND deleted_at IS NULL AND external_id LIKE 'ARV:FIXACAO/%' ORDER BY codigo COLLATE "C"`,
        [tenantId],
      );
      expect(nos).toEqual([
        { external_id: 'ARV:FIXACAO/SUPORTE', codigo: 'SUPORTE', nome: 'Suporte' },
        { external_id: 'ARV:FIXACAO/SUPORTE-F6FDD5E6', codigo: 'SUPORTE-F6FDD5E6', nome: 'Suporte+' },
        { external_id: 'ARV:FIXACAO/SUPORTE-F8FDD90C', codigo: 'SUPORTE-F8FDD90C', nome: 'Suporte-' },
      ]);
      expect(
        (await chamar(tenantId, 'GET', '/produtos/:id', { conectorId: `conector-${slug}`, credencialId: credId, params: { id: `ext:ERP01-${slug}-1` } })).resposta.corpo,
      ).toMatchObject({ arvore_catalogo: ['Fixacao', ordem[0]] });
      expect(
        (await chamar(tenantId, 'GET', '/produtos/:id', { conectorId: `conector-${slug}`, credencialId: credId, params: { id: `ext:ERP01-${slug}-2` } })).resposta.corpo,
      ).toMatchObject({ arvore_catalogo: ['Fixacao', ordem[1]] });
      expect(
        (await chamar(tenantId, 'GET', '/produtos/:id', { conectorId: `conector-${slug}`, credencialId: credId, params: { id: `ext:ERP01-${slug}-BASE` } })).resposta.corpo,
      ).toMatchObject({ arvore_catalogo: ['Fixacao', 'Suporte'] });
    }
  }, 90_000);

  it('RN-CAD-18 (ERP-01 — regressões permanentes REST, PostgreSQL 16): ordem inversa (Suporte- → Suporte+), carga delta em Suporte+ e reenvio isolado de AUDSUP2 preservando AUDSUP1 sem duplicação de nós', async () => {
    const tenantId = await criarTenant(efemero.admin, 'erp01-audsup-rest', ['cadastros']);
    const credId = (
      await admin(
        `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
         VALUES ($1, 'conector-audsup', decode($2, 'hex'), 'audsup01') RETURNING id`,
        [tenantId, 'dd'.repeat(32)],
      )
    )[0]!.id as string;
    const opts = { conectorId: 'conector-audsup', credencialId: credId };

    // (a) Ordem inversa: AUDSUP2 (Suporte-) criado antes de AUDSUP1 (Suporte+)
    const rSup2 = await chamar(tenantId, 'POST', '/produtos', {
      ...opts,
      corpo: {
        external_id: 'AUDSUP2',
        sku: 'SKU-AUDSUP2',
        nome: 'Suporte Negativo Inicial',
        unidade: 'UN',
        ncm: '22021000',
        cest: '0300700',
        marca: 'BAP',
        marca_codigo: 'MRC-SUP2',
        aplicacao: 'Aplicação inicial AUDSUP2',
        arvore_catalogo: ['Suspensão', 'Suporte-'],
        ativo: true,
      },
    });
    expect(rSup2.resposta.status).toBe(201);
    expect(rSup2.resposta.corpo).toMatchObject({
      external_id: 'AUDSUP2',
      arvore_catalogo: ['Suspensão', 'Suporte-'],
      catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
    });

    const rSup1 = await chamar(tenantId, 'POST', '/produtos', {
      ...opts,
      corpo: {
        external_id: 'AUDSUP1',
        sku: 'SKU-AUDSUP1',
        nome: 'Suporte Positivo Inicial',
        unidade: 'UN',
        ncm: '22021000',
        cest: '0300700',
        marca: 'BAP',
        marca_codigo: 'MRC-SUP1',
        aplicacao: 'Aplicação inicial AUDSUP1',
        arvore_catalogo: ['Suspensão', 'Suporte+'],
        ativo: true,
      },
    });
    expect(rSup1.resposta.status).toBe(201);
    expect(rSup1.resposta.corpo).toMatchObject({
      external_id: 'AUDSUP1',
      arvore_catalogo: ['Suspensão', 'Suporte+'],
      catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6',
    });

    const listarNos = () =>
      admin(
        `SELECT id, nivel, nome, codigo, external_id, ativo, deleted_at
           FROM cadastros.catalogo_no
          WHERE tenant_id = $1
          ORDER BY nivel, codigo COLLATE "C"`,
        [tenantId],
      );

    const nosIniciais = await listarNos();
    expect(nosIniciais.map(({ nivel, nome, codigo, external_id }) => ({ nivel, nome, codigo, external_id }))).toEqual([
      { nivel: 1, nome: 'Suspensão', codigo: 'SUSPENSAO', external_id: 'ARV:SUSPENSAO' },
      { nivel: 2, nome: 'Suporte+', codigo: 'SUPORTE-F6FDD5E6', external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6' },
      { nivel: 2, nome: 'Suporte-', codigo: 'SUPORTE-F8FDD90C', external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C' },
    ]);
    const idsIniciais = nosIniciais.map((n) => `${n.external_id}:${n.id}`);
    const noMenosInicial = nosIniciais.find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F8FDD90C')!;

    // (b) Carga delta incremental alterando nome e atributos de AUDSUP1 (Suporte+) sem colidir/sobrescrever Suporte-
    const rDeltaSup1 = await chamar(tenantId, 'PATCH', '/produtos/:id', {
      ...opts,
      params: { id: 'ext:AUDSUP1' },
      corpo: {
        nome: 'Suporte Positivo Delta',
        marca: 'BAP PRO',
        marca_codigo: 'MRC-SUP1-DELTA',
        aplicacao: 'Aplicação delta AUDSUP1',
        arvore_catalogo: ['Suspensão', 'Suporte+'],
      },
    });
    expect(rDeltaSup1.resposta.status).toBe(200);
    expect(rDeltaSup1.resposta.corpo).toMatchObject({
      external_id: 'AUDSUP1',
      nome: 'Suporte Positivo Delta',
      marca: 'BAP PRO',
      marca_codigo: 'MRC-SUP1-DELTA',
      aplicacao: 'Aplicação delta AUDSUP1',
      arvore_catalogo: ['Suspensão', 'Suporte+'],
      catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6',
    });

    const nosAposDelta = await listarNos();
    expect(nosAposDelta).toHaveLength(3);
    expect(nosAposDelta.find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F8FDD90C')).toEqual(noMenosInicial);
    expect(nosAposDelta.map((n) => `${n.external_id}:${n.id}`)).toEqual(idsIniciais);

    // Snapshot de AUDSUP1 antes do reenvio isolado de AUDSUP2
    const audSup1Antes = (await chamar(tenantId, 'GET', '/produtos/:id', { ...opts, params: { id: 'ext:AUDSUP1' } })).resposta.corpo;

    // (c) Reenvio isolado de AUDSUP2 (Suporte-) via PUT e PATCH preservando intacto AUDSUP1 sem duplicação de nós
    const rReenvioPut = await chamar(tenantId, 'PUT', '/produtos/:id', {
      ...opts,
      params: { id: 'ext:AUDSUP2' },
      corpo: {
        sku: 'SKU-AUDSUP2',
        nome: 'Suporte Negativo Reenviado',
        unidade: 'UN',
        ncm: '22021000',
        cest: '0300700',
        marca: 'BAP',
        marca_codigo: 'MRC-SUP2-R1',
        aplicacao: 'Aplicação reenviada AUDSUP2',
        arvore_catalogo: ['Suspensão', 'Suporte-'],
        ativo: true,
      },
    });
    expect(rReenvioPut.resposta.status).toBe(200);
    expect(rReenvioPut.resposta.corpo).toMatchObject({
      external_id: 'AUDSUP2',
      nome: 'Suporte Negativo Reenviado',
      arvore_catalogo: ['Suspensão', 'Suporte-'],
      catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
    });

    const rReenvioPatch = await chamar(tenantId, 'PATCH', '/produtos/:id', {
      ...opts,
      params: { id: 'ext:AUDSUP2' },
      corpo: { arvore_catalogo: ['Suspensão', 'Suporte-'] },
    });
    expect(rReenvioPatch.resposta.status).toBe(200);

    const audSup1Depois = (await chamar(tenantId, 'GET', '/produtos/:id', { ...opts, params: { id: 'ext:AUDSUP1' } })).resposta.corpo;
    expect(audSup1Depois).toEqual(audSup1Antes);

    const nosFinais = await listarNos();
    expect(nosFinais).toHaveLength(3);
    expect(nosFinais.every((n) => n.ativo === true && n.deleted_at === null)).toBe(true);
    expect(nosFinais.map((n) => `${n.external_id}:${n.id}`)).toEqual(idsIniciais);
  }, 60_000);

  it('PR #1780 P0: POST /v1/estoque com saldo=0 vincula external_id e PUT /v1/estoque/:uuid reativa com mesmo saldo (delta=0) sem SQLSTATE 23514', async () => {
    const tenantId = await criarTenant(efemero.admin, 'erp-pr1780-p0-est', ['cadastros']);
    const credId = (
      await admin(
        `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
         VALUES ($1, 'conector-p0', decode($2, 'hex'), 'estp0001') RETURNING id`,
        [tenantId, 'ee'.repeat(32)],
      )
    )[0]!.id as string;
    const opts = { conectorId: 'conector-p0', credencialId: credId };

    expect((await chamar(tenantId, 'POST', '/filiais', {
      ...opts,
      corpo: {
        external_id: 'FIL-P0', codigo: '09', nome: 'Filial P0', cnpj: '11222333000181', crt: '3',
        regime_pis_cofins: 'nao_cumulativo', logradouro: 'Rua A', numero: '1', bairro: 'Centro', cidade: 'Manaus', uf: 'AM', cep: '69050010', ativo: true,
      },
    })).resposta.status).toBe(201);

    for (const sku of ['P0ZERO', 'P0VINT']) {
      expect((await chamar(tenantId, 'POST', '/produtos', {
        ...opts,
        corpo: { external_id: sku, sku, nome: `Prod ${sku}`, unidade: 'UN', ncm: '22021000', cest: '0300700', ativo: true },
      })).resposta.status).toBe(201);
    }

    const rZero = await chamar(tenantId, 'POST', '/estoque', {
      ...opts,
      corpo: { external_id: 'EST-P0-0', filial_external_id: 'FIL-P0', produto_external_id: 'P0ZERO', saldo: 0, ativo: true },
    });
    expect(rZero.resposta.status).toBe(201);
    expect(rZero.resposta.corpo).toMatchObject({ external_id: 'EST-P0-0', saldo: 0 });
    expect((await chamar(tenantId, 'GET', '/estoque/:id', { ...opts, params: { id: 'ext:EST-P0-0' } })).resposta.corpo).toMatchObject({
      external_id: 'EST-P0-0',
      saldo: 0,
    });

    const r25 = await chamar(tenantId, 'POST', '/estoque', {
      ...opts,
      corpo: { external_id: 'EST-P0-25', filial_external_id: 'FIL-P0', produto_external_id: 'P0VINT', saldo: 25, ativo: true },
    });
    expect(r25.resposta.status).toBe(201);
    const id25 = String((r25.resposta.corpo as { id: string }).id);

    expect((await chamar(tenantId, 'PATCH', '/estoque/:id', { ...opts, params: { id: id25 }, corpo: { ativo: false } })).resposta.status).toBe(200);
    const rReativa = await chamar(tenantId, 'PUT', '/estoque/:id', {
      ...opts,
      params: { id: id25 },
      corpo: { external_id: 'EST-P0-25', filial_external_id: 'FIL-P0', produto_external_id: 'P0VINT', saldo: 25, ativo: true },
    });
    expect(rReativa.resposta.status).toBe(200);
    expect(rReativa.resposta.corpo).toMatchObject({ id: id25, external_id: 'EST-P0-25', saldo: 25, ativo: true });
  }, 60_000);
});

