/**
 * T-0168 Fase 2B (ADR 0027 §§2–6; RN-INF-16, RN-INF-18, RN-INF-21, RN-INF-22, RN-INF-24, RN-INF-25):
 * Testes unitários (sem PostgreSQL) das rotas REST v1 do módulo `cadastros`:
 * - Inventário completo dos 10 recursos de cadastros, sub-recurso `produtos/:id/unidades` e rotas transversais;
 * - Desambiguação estrita de `:id` (UUID vs `ext:<external_id>`, `RN-INF-24`);
 * - Escopos granulares em rotas transversais (`/v1/lotes/:id`, `confirmar-inativacao`, `/v1/cursores/:entidade`, `RN-INF-16`);
 * - Lotes `delta` e `completo` com trava de segurança de 30% (`RN-INF-22`), confirmação de uso único e 412;
 * - Regras `RN-CAD-08` (filial padrão), `RN-CAD-09` (forma inválida), `RN-INF-18` (`Prefer: return=minimal`) e convivência `/v1/entrada` (`RN-INF-25`).
 */
import { randomUUID } from 'node:crypto';
import {
  CABECALHOS_API_REST,
  LoteAceitoRest,
  RECURSOS_CADASTROS_REST,
  RespostaLoteRest,
  TRABALHO_ENTRADA_LOTE,
  auditar,
  codificarCursorDelta,
  criarEvento,
  type ContextoApiRest,
  type EscopoApiRest,
  type IdentificadorRest,
  type PedidoTrabalho,
  type RotaApiRest,
  type Trabalho,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, FilaDeTrabalhosMemoria, OutboxMemoria } from '@macuxierp/platform-sdk/testes';
import { describe, expect, it } from 'vitest';
import { criarRotasApiRest, rotasApiRest } from './api-rest-rotas';
import type { FiltrosListaRest, ItemRestBase, RecursoCadastroRest, RepositorioApiRestCadastros } from './api-rest-sql';
import { criarExecutorEntradaLote } from './entrada-lote';
import { EntradaMemoria } from './entrada-memoria';
import { criarRotasEntrada } from './entrada-rotas';
import { repositoriosEmMemoria } from './memoria';

const AGORA = new Date('2026-12-04T14:00:00.000Z');
const TENANT_ID = '0193c9a4-7b2e-7000-8000-000000000001';
const CRED_ID = '0193c9a4-7b2e-7000-8000-000000000002';
const TX_FAKE = {} as Transacao;

function todosEscoposCadastros(): EscopoApiRest[] {
  return RECURSOS_CADASTROS_REST.flatMap((r) => [`${r}:ler`, `${r}:escrever`, `${r}:lote`, `${r}:webhook`] as EscopoApiRest[]);
}

class ApiRestCadastrosMemoria implements RepositorioApiRestCadastros {
  readonly itens = new Map<RecursoCadastroRest, ItemRestBase[]>();
  readonly formas = new Map<string, ItemRestBase>();
  readonly unidades = new Map<string, ItemRestBase[]>();
  readonly inativacoes: { recurso: RecursoCadastroRest; id: string }[] = [];
  private seq = 0;

  semear(recurso: RecursoCadastroRest, item: ItemRestBase): void {
    const lista = this.itens.get(recurso) ?? [];
    lista.push(item);
    this.itens.set(recurso, lista);
  }

  async listarDelta(recurso: RecursoCadastroRest, query: FiltrosListaRest): Promise<ItemRestBase[]> {
    const todos = [...(this.itens.get(recurso) ?? [])];
    const filtrados = todos
      .filter((x) => (query.incluir_inativos ? true : x.deleted_at === null && x.ativo))
      .filter((x) => (!query.filial_id || x.filial_id === query.filial_id))
      .filter((x) => (!query.cliente_id || x.cliente_id === query.cliente_id))
      .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
    return filtrados.slice(0, query.limite + 1);
  }

  async obterPorIdentificador(recurso: RecursoCadastroRest, ident: IdentificadorRest): Promise<ItemRestBase | null> {
    const lista = recurso === 'formas-pagamento' ? [...this.formas.values(), ...(this.itens.get(recurso) ?? [])] : (this.itens.get(recurso) ?? []);
    return lista.find((x) => (ident.tipo === 'uuid' ? x.id === ident.id : x.external_id === ident.externalId)) ?? null;
  }

  async inativarLogico(recurso: RecursoCadastroRest, id: string) {
    const lista = this.itens.get(recurso) ?? [];
    const idx = lista.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    const atual = lista[idx]!;
    if (atual.deleted_at !== null) {
      return { id: atual.id, external_id: atual.external_id, deleted_at: atual.deleted_at, jaInativado: true };
    }
    const deletedAt = AGORA.toISOString();
    lista[idx] = { ...atual, ativo: false, deleted_at: deletedAt, updated_at: deletedAt };
    this.inativacoes.push({ recurso, id });
    return { id: atual.id, external_id: atual.external_id, deleted_at: deletedAt, jaInativado: false };
  }

  async listarUnidadesProduto(produtoId: string, incluirInativos = false): Promise<ItemRestBase[]> {
    return (this.unidades.get(produtoId) ?? []).filter((u) => (incluirInativos ? true : u.deleted_at === null));
  }

  async obterUnidadeProduto(produtoId: string, ident: IdentificadorRest): Promise<ItemRestBase | null> {
    const lista = this.unidades.get(produtoId) ?? [];
    return lista.find((u) => (ident.tipo === 'uuid' ? u.id === ident.id : u.external_id === ident.externalId)) ?? null;
  }

  async inativarUnidadeProduto(produtoId: string, unidadeId: string) {
    const lista = this.unidades.get(produtoId) ?? [];
    const idx = lista.findIndex((u) => u.id === unidadeId);
    if (idx < 0) return null;
    const u = lista[idx]!;
    if (u.deleted_at !== null) return { id: u.id, external_id: u.external_id, deleted_at: u.deleted_at, jaInativado: true };
    const deletedAt = AGORA.toISOString();
    lista[idx] = { ...u, ativo: false, deleted_at: deletedAt };
    return { id: u.id, external_id: u.external_id, deleted_at: deletedAt, jaInativado: false };
  }

  async atualizarExternalIdEstoque(): Promise<string | null> {
    return null;
  }

  async reativarCatalogoNo(): Promise<void> {}

  async gravarFormaUnitaria(p: Parameters<RepositorioApiRestCadastros['gravarFormaUnitaria']>[0]) {
    const existente = p.id
      ? this.formas.get(p.id)
      : [...this.formas.values()].find((x) => x.external_id === p.external_id);
    const id = existente?.id ?? randomUUID();
    this.seq += 1;
    const item: ItemRestBase = {
      id,
      external_id: p.external_id,
      ativo: p.ativo,
      codigo: p.codigo,
      nome: p.nome,
      tpag: p.tpag,
      updated_at: new Date(AGORA.getTime() + this.seq * 1000).toISOString(),
      deleted_at: p.ativo ? null : AGORA.toISOString(),
    };
    this.formas.set(id, item);
    return { id, criada: !existente };
  }
}

function criarAmbiente() {
  const repos = repositoriosEmMemoria();
  const entrada = new EntradaMemoria();
  const apiRest = new ApiRestCadastrosMemoria();
  const outbox = new OutboxMemoria();
  const auditoria = new AuditoriaMemoria();
  const fila = new FilaDeTrabalhosMemoria();
  const rotas = criarRotasApiRest({
    repositorios: () => repos,
    entrada: () => entrada,
    apiRest: () => apiRest,
  });

  const encontrar = (metodo: string, caminho: string): RotaApiRest => {
    const r = rotas.find((x) => x.metodo === metodo && x.caminho === caminho);
    if (!r) throw new Error(`Rota não encontrada: ${metodo} ${caminho}`);
    return r;
  };

  async function chamar(
    metodo: string,
    caminho: string,
    opcoes: {
      corpo?: unknown;
      consulta?: unknown;
      params?: Record<string, string>;
      cabecalhos?: Record<string, string>;
      escopos?: EscopoApiRest[];
      conectorId?: string;
      agora?: Date;
      ipOrigem?: string | null;
    } = {},
  ) {
    const rota = encontrar(metodo, caminho);
    const pedidos: PedidoTrabalho[] = [];
    const agora = opcoes.agora ?? AGORA;
    const ctx: ContextoApiRest = {
      credencial: {
        tenant_id: TENANT_ID,
        credencial_id: CRED_ID,
        conector_id: opcoes.conectorId ?? 'conector-rest-1',
        escopos: opcoes.escopos ?? todosEscoposCadastros(),
      },
      tx: TX_FAKE,
      request_id: 'req-rest-1',
      agora,
      fuso: 'America/Manaus',
      ip_origem: opcoes.ipOrigem === undefined ? '203.0.113.0/24' : opcoes.ipOrigem,
      publicar: async (e) => {
        const ev = criarEvento(
          { nome: e.nome, tenant_id: TENANT_ID, agregado_id: e.agregado_id, ator: CRED_ID, request_id: 'req-rest-1', payload: e.payload },
          agora,
        );
        const versao = await outbox.gravar(TX_FAKE, ev);
        return { ...ev, versao };
      },
      auditar: async (dados) => {
        await auditar(auditoria, TX_FAKE, { tenant_id: TENANT_ID, usuario_id: CRED_ID, request_id: 'req-rest-1' }, dados, agora);
      },
      enfileirar: async (p) => {
        pedidos.push({ ...p, tenant_id: TENANT_ID });
        return { id: randomUUID() };
      },
    };
    const resposta = await rota.executar(ctx, {
      corpo: rota.corpo ? rota.corpo.parse(opcoes.corpo) : undefined,
      consulta: rota.consulta ? rota.consulta.parse(opcoes.consulta ?? {}) : undefined,
      params: opcoes.params ?? {},
      cabecalhos: opcoes.cabecalhos ?? {},
      arquivos: {},
      todosArquivos: {},
    });
    return { resposta, pedidos };
  }

  return { repos, entrada, apiRest, outbox, auditoria, fila, rotas, chamar };
}

describe('API REST v1 de cadastros — inventário, escopos, RN-INF-18/22/24/25', () => {
  it('expõe os 7 endpoints canônicos para cada um dos 10 recursos de cadastros + sub-recurso unidades + rotas transversais', () => {
    for (const recurso of RECURSOS_CADASTROS_REST) {
      expect(rotasApiRest.find((r) => r.metodo === 'GET' && r.caminho === `/${recurso}` && r.recurso === recurso && r.acao === 'ler')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'GET' && r.caminho === `/${recurso}/:id` && r.recurso === recurso && r.acao === 'ler')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'POST' && r.caminho === `/${recurso}` && r.recurso === recurso && r.acao === 'escrever' && r.idempotencia === 'obrigatoria')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'PUT' && r.caminho === `/${recurso}/:id` && r.recurso === recurso && r.acao === 'escrever')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'PATCH' && r.caminho === `/${recurso}/:id` && r.recurso === recurso && r.acao === 'escrever')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'DELETE' && r.caminho === `/${recurso}/:id` && r.recurso === recurso && r.acao === 'escrever')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'POST' && r.caminho === `/${recurso}/lotes` && r.recurso === recurso && r.acao === 'lote')).toBeDefined();
    }
    expect(rotasApiRest.find((r) => r.metodo === 'GET' && r.caminho === '/produtos/:id/unidades')).toBeDefined();
    expect(rotasApiRest.find((r) => r.metodo === 'POST' && r.caminho === '/produtos/:id/unidades')).toBeDefined();
    expect(rotasApiRest.find((r) => r.metodo === 'DELETE' && r.caminho === '/produtos/:id/unidades/:unidade_id')).toBeDefined();
    expect(rotasApiRest.find((r) => r.metodo === 'GET' && r.caminho === '/lotes/:id' && r.modulo === 'cadastros')).toBeDefined();
    expect(rotasApiRest.find((r) => r.metodo === 'POST' && r.caminho === '/lotes/:id/confirmar-inativacao' && r.modulo === 'cadastros')).toBeDefined();
    expect(rotasApiRest.find((r) => r.metodo === 'GET' && r.caminho === '/cursores/:entidade' && r.modulo === 'cadastros')).toBeDefined();
    expect(rotasApiRest.find((r) => r.metodo === 'POST' && r.caminho === '/sinal' && r.modulo === 'cadastros')).toBeDefined();
  });

  it('RN-INF-24: rejeita :id que não seja UUID nem ext:<external_id> com 400 VALIDACAO e bloqueia external_id divergente no PUT', async () => {
    const env = criarAmbiente();
    await expect(env.chamar('GET', '/clientes/:id', { params: { id: 'CLI-123' } })).rejects.toMatchObject({ status: 400, codigo: 'VALIDACAO' });
    await expect(env.chamar('GET', '/clientes/:id', { params: { id: 'ext:' } })).rejects.toMatchObject({ status: 400, codigo: 'VALIDACAO' });
    await expect(
      env.chamar('PUT', '/vendedores/:id', {
        params: { id: 'ext:V-1' },
        corpo: { external_id: 'V-OUTRO', nome: 'Teste', ativo: true },
      }),
    ).rejects.toMatchObject({ status: 400, codigo: 'VALIDACAO' });
  });

  it('GET /v1/<recurso> pagina por cursor delta opaco com tem_mais e proximo_cursor', async () => {
    const env = criarAmbiente();
    const id1 = randomUUID();
    const id2 = randomUUID();
    const id3 = randomUUID();
    env.apiRest.semear('vendedores', { id: id1, external_id: 'V1', ativo: true, nome: 'Ana', updated_at: '2026-12-04T10:00:00.000Z', deleted_at: null });
    env.apiRest.semear('vendedores', { id: id2, external_id: 'V2', ativo: true, nome: 'Bia', updated_at: '2026-12-04T11:00:00.000Z', deleted_at: null });
    env.apiRest.semear('vendedores', { id: id3, external_id: 'V3', ativo: true, nome: 'Caio', updated_at: '2026-12-04T12:00:00.000Z', deleted_at: null });

    const { resposta } = await env.chamar('GET', '/vendedores', { consulta: { limite: 2 } });
    expect(resposta.status).toBe(200);
    expect(resposta.corpo).toEqual({
      itens: [
        expect.objectContaining({ id: id1, external_id: 'V1' }),
        expect.objectContaining({ id: id2, external_id: 'V2' }),
      ],
      tem_mais: true,
      proximo_cursor: codificarCursorDelta({ updated_at: '2026-12-04T11:00:00.000Z', id: id2 }),
      servidor_em: AGORA.toISOString(),
    });
  });

  it('RN-CAD-08 e RN-INF-18: bloqueia DELETE na filial padrão (422 RN-CAD-08) e suporta Prefer: return=minimal (204)', async () => {
    const env = criarAmbiente();
    const padraoId = randomUUID();
    const secId = randomUUID();
    env.apiRest.semear('filiais', { id: padraoId, external_id: 'F-PAD', ativo: true, padrao: true, updated_at: AGORA.toISOString(), deleted_at: null });
    env.apiRest.semear('filiais', { id: secId, external_id: 'F-SEC', ativo: true, padrao: false, updated_at: AGORA.toISOString(), deleted_at: null });

    await expect(env.chamar('DELETE', '/filiais/:id', { params: { id: 'ext:F-PAD' } })).rejects.toMatchObject({ status: 422, codigo: 'RN-CAD-08' });

    const rMinimal = await env.chamar('DELETE', '/filiais/:id', {
      params: { id: 'ext:F-SEC' },
      cabecalhos: { prefer: 'return=minimal' },
    });
    expect(rMinimal.resposta).toEqual({ status: 204 });
    expect(env.apiRest.inativacoes).toEqual([{ recurso: 'filiais', id: secId }]);
  });

  it('RN-CAD-09: POST /v1/formas-pagamento aceita forma válida (201 + Location) e recusa código não permitido (422 RN-CAD-09)', async () => {
    const env = criarAmbiente();
    const ok = await env.chamar('POST', '/formas-pagamento', {
      corpo: { external_id: 'FP-PIX', codigo: 'PIX', nome: 'PIX Instantâneo', ativo: true },
    });
    expect(ok.resposta.status).toBe(201);
    expect(ok.resposta.cabecalhos?.location).toMatch(/^\/v1\/formas-pagamento\//);
    expect(ok.resposta.corpo).toMatchObject({ external_id: 'FP-PIX', codigo: 'PIX', tpag: '17', ativo: true });

    await expect(
      env.chamar('POST', '/formas-pagamento', {
        corpo: { external_id: 'FP-CHQ', codigo: 'CHEQUE_PRE', nome: 'Cheque', ativo: true },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: 'RN-CAD-09' });
  });

  it('RN-INF-16: rotas transversais GET /v1/lotes/:id, confirmar-inativacao e GET /v1/cursores/:entidade exigem escopo do recurso', async () => {
    const env = criarAmbiente();
    const { resposta } = await env.chamar('POST', '/vendedores/lotes', {
      cabecalhos: { 'idempotency-key': 'chave-escopo-01' },
      corpo: {
        versao_contrato: 'v1',
        modo: 'delta',
        enviado_em: AGORA.toISOString(),
        registros: [{ external_id: 'V1', alterado_em: AGORA.toISOString(), ativo: true, nome: 'João' }],
      },
    });
    const loteId = LoteAceitoRest.parse(resposta.corpo).lote_id;

    // Sem escopo de vendedores → 403 ESCOPO_INSUFICIENTE
    await expect(
      env.chamar('GET', '/lotes/:id', { params: { id: loteId }, escopos: ['produtos:ler'] }),
    ).rejects.toMatchObject({ status: 403, codigo: 'ESCOPO_INSUFICIENTE', detalhes: { recurso: 'vendedores', escopo_requerido: 'vendedores:lote' } });

    // Com vendedores:ler ou vendedores:lote → 200
    const lido = await env.chamar('GET', '/lotes/:id', { params: { id: loteId }, escopos: ['vendedores:ler'] });
    expect(RespostaLoteRest.parse(lido.resposta.corpo)).toMatchObject({ lote_id: loteId, recurso: 'vendedores', status: 'recebido' });

    // confirmar-inativacao exige estritamente vendedores:lote (só :ler dá 403)
    await expect(
      env.chamar('POST', '/lotes/:id/confirmar-inativacao', {
        params: { id: loteId },
        cabecalhos: { [CABECALHOS_API_REST.confirmarInativacao]: 'token-teste-123' },
        escopos: ['vendedores:ler'],
      }),
    ).rejects.toMatchObject({ status: 403, codigo: 'ESCOPO_INSUFICIENTE', detalhes: { recurso: 'vendedores', escopo_requerido: 'vendedores:lote' } });

    // GET /v1/cursores/:entidade aceita nome REST e legado; sem escopo → 403; desconhecido → 404
    await expect(
      env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'enderecos' }, escopos: ['produtos:ler'] }),
    ).rejects.toMatchObject({ status: 403, codigo: 'ESCOPO_INSUFICIENTE', detalhes: { recurso: 'enderecos' } });

    const curRest = await env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'enderecos' }, escopos: ['enderecos:ler'] });
    expect(curRest.resposta.corpo).toMatchObject({ entidade: 'cliente_endereco', recurso: 'enderecos', cursor: null });

    const curLegado = await env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'produto_unidade' }, escopos: ['produtos:lote'] });
    expect(curLegado.resposta.corpo).toMatchObject({ entidade: 'produto_unidade', recurso: 'produtos', cursor: null });

    await expect(env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'inexistente' } })).rejects.toMatchObject({ status: 404 });
  });

  it('RN-INF-22: lote completo acima da trava de 30% entra em aguardando_confirmacao, exige token válido (412 no errado/expirado) e conclui após confirmação', async () => {
    const env = criarAmbiente();
    await env.repos.filiais.inserir({
      cnpj: '12345678000195', razao_social: 'Matriz', nome_fantasia: null, ie: null, crt: '3', regime_pis_cofins: 'nao_cumulativo',
      padrao: true, emissora: false, external_id: 'F1',
      endereco: { logradouro: 'Rua A', numero: '1', complemento: null, bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000' },
    });
    // 4 vendedores ativos simulados; a carga completa traz apenas 1 válido e 1 inválido → 2 candidatos = 50% > 30%
    env.entrada.ativos.set('vendedor', [
      { id: '00000000-0000-4000-8000-000000000011', external_id: 'V1' },
      { id: '00000000-0000-4000-8000-000000000012', external_id: 'V2' },
      { id: '00000000-0000-4000-8000-000000000013', external_id: 'V3' },
      { id: '00000000-0000-4000-8000-000000000014', external_id: 'V4' },
    ]);

    const TOKEN = 'tok-confirmacao-unico-30pct';
    const executor = criarExecutorEntradaLote({
      repositorios: () => env.repos,
      entrada: () => env.entrada,
      outbox: env.outbox,
      auditoria: env.auditoria,
      fila: env.fila,
      agora: () => AGORA,
      gerarTokenConfirmacao: () => TOKEN,
    });

    const sessaoId = randomUUID();
    const enviado = await env.chamar('POST', '/vendedores/lotes', {
      cabecalhos: { 'idempotency-key': 'chave-completo-001' },
      corpo: {
        versao_contrato: 'v1',
        modo: 'completo',
        enviado_em: AGORA.toISOString(),
        sessao: { id: sessaoId, parte: 1, ultimo: true },
        registros: [{ external_id: 'V1', alterado_em: '2026-12-04T13:00:00.000Z', ativo: true, nome: 'Vendedor 1' }],
        // V2 chegou inválido: RN-INF-22 garante que ele NÃO entra nos candidatos à inativação!
        linhas_invalidas: [{ indice: 1, external_id: 'V2', campo: 'nome', codigo: 'campo_obrigatorio', mensagem: 'Nome obrigatório' }],
      },
    });
    expect(enviado.resposta.status).toBe(202);
    expect(enviado.pedidos).toHaveLength(1);
    const loteId = LoteAceitoRest.parse(enviado.resposta.corpo).lote_id;

    // Reenvio idempotente devolve 202 + repetido: true + Idempotency-Replayed: true
    const repetido = await env.chamar('POST', '/vendedores/lotes', {
      cabecalhos: { 'idempotency-key': 'chave-completo-001' },
      corpo: {
        versao_contrato: 'v1',
        modo: 'completo',
        enviado_em: AGORA.toISOString(),
        sessao: { id: sessaoId, parte: 1, ultimo: true },
        registros: [{ external_id: 'V1', alterado_em: '2026-12-04T13:00:00.000Z', ativo: true, nome: 'Vendedor 1' }],
        linhas_invalidas: [{ indice: 1, external_id: 'V2', campo: 'nome', codigo: 'campo_obrigatorio', mensagem: 'Nome obrigatório' }],
      },
    });
    expect(repetido.resposta.status).toBe(202);
    expect(repetido.resposta.cabecalhos?.[CABECALHOS_API_REST.idempotenciaReplayed]).toBe('true');
    expect(LoteAceitoRest.parse(repetido.resposta.corpo)).toMatchObject({ lote_id: loteId, repetido: true });

    // Worker processa: trava em `aguardando_confirmacao` com 2 candidatos (V3 e V4 = 50% > 30%), sem inativar ainda
    const trabalho: Trabalho = { id: 'tr-1', tipo: TRABALHO_ENTRADA_LOTE, tenant_id: TENANT_ID, payload: { lote_id: loteId }, tentativas: 0 };
    await executor.executar(trabalho, TX_FAKE);

    const parado = RespostaLoteRest.parse((await env.chamar('GET', '/lotes/:id', { params: { id: loteId } })).resposta.corpo);
    expect(parado.status).toBe('aguardando_confirmacao');
    expect(parado.inativacao).toMatchObject({
      situacao: 'aguardando_confirmacao',
      motivo: 'acima_do_limite_30pct',
      candidatos: 2,
      percentual: 0.5,
      confirmacao_requerida: true,
    });
    expect(env.entrada.inativados).toHaveLength(0);

    // Token inválido → 412 PRECONDICAO_FALHOU
    await expect(
      env.chamar('POST', '/lotes/:id/confirmar-inativacao', {
        params: { id: loteId },
        cabecalhos: { [CABECALHOS_API_REST.confirmarInativacao]: 'token-errado' },
      }),
    ).rejects.toMatchObject({ status: 412, codigo: 'PRECONDICAO_FALHOU' });

    // Token expirado (> 7 dias) → 412 PRECONDICAO_FALHOU
    await expect(
      env.chamar('POST', '/lotes/:id/confirmar-inativacao', {
        params: { id: loteId },
        cabecalhos: { [CABECALHOS_API_REST.confirmarInativacao]: TOKEN },
        agora: new Date(AGORA.getTime() + 8 * 86_400_000),
      }),
    ).rejects.toMatchObject({ status: 412, codigo: 'PRECONDICAO_FALHOU' });

    // Token válido dentro da janela → 200 e enfileira retomada no worker
    const confirmado = await env.chamar('POST', '/lotes/:id/confirmar-inativacao', {
      params: { id: loteId },
      cabecalhos: { [CABECALHOS_API_REST.confirmarInativacao]: TOKEN },
    });
    expect(confirmado.resposta.status).toBe(200);
    expect(confirmado.pedidos).toHaveLength(1);

    // Reuso do token → 412 PRECONDICAO_FALHOU
    await expect(
      env.chamar('POST', '/lotes/:id/confirmar-inativacao', {
        params: { id: loteId },
        cabecalhos: { [CABECALHOS_API_REST.confirmarInativacao]: TOKEN },
      }),
    ).rejects.toMatchObject({ status: 412, codigo: 'PRECONDICAO_FALHOU' });

    // Worker retoma e inativa exatamente V3 e V4 (preservando V1 visto e V2 inválido)
    await executor.executar({ ...trabalho, id: 'tr-2' }, TX_FAKE);
    const final = RespostaLoteRest.parse((await env.chamar('GET', '/lotes/:id', { params: { id: loteId } })).resposta.corpo);
    expect(final.status).toBe('concluido_com_erros');
    expect(final.inativadas).toBe(2);
    expect(final.inativacao).toMatchObject({ situacao: 'aplicada', confirmacao_requerida: false });
    expect(env.entrada.inativados).toEqual([
      { entidade: 'vendedor', ids: ['00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000014'] },
    ]);
  });

  it('RN-INF-21 e RN-INF-25: POST /v1/sinal grava IP truncado e /v1/entrada legado segue funcionando sem quebra', async () => {
    const env = criarAmbiente();
    const resSinal = await env.chamar('POST', '/sinal', {
      corpo: {
        versao_contrato: 'v1',
        conector_id: 'conector-rest-1',
        versao_conector: '1.6.0',
        em: AGORA.toISOString(),
        fila: [],
        entidades: [],
        parado_por_versao: false,
      },
      ipOrigem: '198.51.100.0/24',
    });
    expect(resSinal.resposta).toEqual({
      status: 200,
      corpo: { conector_id: 'conector-rest-1', recebido_em: AGORA.toISOString() },
    });
    expect(env.entrada.sinais.get('conector-rest-1')).toMatchObject({ versao_conector: '1.6.0', ip_origem: '198.51.100.0/24' });

    // Convivência: rota legada `/v1/entrada/lotes` continua recusando carga completa (422 CARGA_COMPLETA_NAO_SUPORTADA)
    const rotaLegada = criarRotasEntrada({ entrada: () => env.entrada }).find((r) => r.metodo === 'POST' && r.caminho === '/lotes')!;
    await expect(
      rotaLegada.executar(
        {
          conector: { tenant_id: TENANT_ID, credencial_id: CRED_ID, conector_id: 'conector-rest-1' },
          tx: TX_FAKE,
          request_id: 'req-legado',
          agora: AGORA,
          enfileirar: async () => ({ id: 'x' }),
        },
        {
          corpo: rotaLegada.corpo!.parse({
            versao_contrato: 'v1',
            entidade: 'vendedor',
            modo: 'completo',
            enviado_em: AGORA.toISOString(),
            cursor: null,
            sessao: { id: randomUUID(), parte: 1, ultimo: true },
            registros: [{ external_id: 'V1', alterado_em: AGORA.toISOString(), ativo: true, nome: 'A' }],
            linhas_invalidas: [],
            linhas_invalidas_omitidas: 0,
          }),
          consulta: undefined,
          params: {},
          cabecalhos: { 'idempotency-key': 'chave-legado-01' },
          arquivos: {},
          todosArquivos: {},
        },
      ),
    ).rejects.toMatchObject({ status: 422, codigo: 'CARGA_COMPLETA_NAO_SUPORTADA' });
  });
});
