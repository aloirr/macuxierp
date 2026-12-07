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

  constructor(private readonly repos?: ReturnType<typeof repositoriosEmMemoria>) {}

  semear(recurso: RecursoCadastroRest, item: ItemRestBase): void {
    const lista = this.itens.get(recurso) ?? [];
    lista.push(item);
    this.itens.set(recurso, lista);
  }

  private async sincronizarDoRepo(recurso: RecursoCadastroRest, ident: IdentificadorRest): Promise<ItemRestBase | null> {
    if (!this.repos) return null;
    if (recurso === 'vendedores') {
      const v = ident.tipo === 'uuid'
        ? await this.repos.vendedores.obter(ident.id)
        : await this.repos.vendedores.porExternalId(ident.externalId);
      if (!v) return null;
      const fil = await this.repos.filiais.obter(v.filial_id);
      return {
        id: v.id,
        external_id: v.external_id ?? null,
        ativo: !v.inativo,
        codigo: v.codigo,
        nome: v.nome,
        filial_id: v.filial_id,
        filial_external_id: fil?.external_id ?? null,
        updated_at: AGORA.toISOString(),
        deleted_at: v.inativo ? AGORA.toISOString() : null,
      };
    }
    if (recurso === 'clientes') {
      const c = ident.tipo === 'uuid'
        ? await this.repos.clientes.obter(ident.id)
        : await this.repos.clientes.porExternalId(ident.externalId);
      if (!c) return null;
      const fil = await this.repos.filiais.obter(c.filial_id);
      const contatos = await this.repos.clientes.contatos.listar(c.id);
      const principal = c.enderecos.find((e) => e.tipo === 'principal') ?? c.enderecos[0] ?? null;
      return {
        id: c.id,
        external_id: c.external_id ?? null,
        ativo: !c.inativo,
        razao_social: c.razao_social,
        nome_fantasia: c.nome_fantasia,
        documento: c.documento,
        inscricao_estadual: c.ie,
        filial_id: c.filial_id,
        filial_external_id: fil?.external_id ?? null,
        limite_credito_cents: c.limite_credito_centavos ?? 0,
        endereco: principal
          ? {
              logradouro: principal.logradouro,
              numero: principal.numero,
              bairro: principal.bairro,
              cidade: 'Manaus',
              uf: principal.uf,
              cep: principal.cep,
            }
          : null,
        contatos,
        updated_at: AGORA.toISOString(),
        deleted_at: c.inativo ? AGORA.toISOString() : null,
      };
    }
    if (recurso === 'produtos') {
      const p = ident.tipo === 'uuid'
        ? await this.repos.produtos.obter(ident.id)
        : await this.repos.produtos.porExternalId(ident.externalId);
      if (!p) return null;
      const cadeia = p.catalogo_no_id ? await this.repos.catalogo.cadeia(p.catalogo_no_id) : [];
      const arvoreCatalogo = [...cadeia].sort((a, b) => a.nivel - b.nivel).map((n) => n.nome);
      return {
        id: p.id,
        external_id: p.external_id ?? null,
        ativo: !p.inativo,
        sku: p.codigo,
        codigo: p.codigo,
        nome: p.descricao,
        descricao: p.descricao,
        unidade: p.unidade_comercial,
        ncm: p.ncm,
        cest: p.cest ?? null,
        marca: p.marca ?? null,
        marca_codigo: p.marca_codigo ?? null,
        aplicacao: p.aplicacao ?? null,
        catalogo_no_id: p.catalogo_no_id ?? null,
        catalogo_no_external_id: cadeia[0]?.external_id ?? null,
        arvore_catalogo: arvoreCatalogo,
        categoria: arvoreCatalogo[0] ?? null,
        updated_at: AGORA.toISOString(),
        deleted_at: p.inativo ? AGORA.toISOString() : null,
      };
    }
    return null;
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
    const doRepo = await this.sincronizarDoRepo(recurso, ident);
    if (doRepo) return doRepo;
    const lista = recurso === 'formas-pagamento' ? [...this.formas.values(), ...(this.itens.get(recurso) ?? [])] : (this.itens.get(recurso) ?? []);
    return lista.find((x) => (ident.tipo === 'uuid' ? x.id === ident.id : x.external_id === ident.externalId)) ?? null;
  }

  async inativarLogico(recurso: RecursoCadastroRest, id: string, agora = AGORA) {
    const lista = this.itens.get(recurso) ?? [];
    const idx = lista.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    const atual = lista[idx]!;
    if (atual.deleted_at !== null) {
      return { id: atual.id, external_id: atual.external_id, deleted_at: atual.deleted_at, jaInativado: true };
    }
    const deletedAt = agora.toISOString();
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

  async inativarUnidadeProduto(produtoId: string, unidadeId: string, agora = AGORA) {
    const lista = this.unidades.get(produtoId) ?? [];
    const idx = lista.findIndex((u) => u.id === unidadeId);
    if (idx < 0) return null;
    const u = lista[idx]!;
    if (u.deleted_at !== null) return { id: u.id, external_id: u.external_id, deleted_at: u.deleted_at, jaInativado: true };
    const deletedAt = agora.toISOString();
    lista[idx] = { ...u, ativo: false, deleted_at: deletedAt };
    return { id: u.id, external_id: u.external_id, deleted_at: deletedAt, jaInativado: false };
  }

  async obterEstoquePorChave(filialId: string, produtoId: string): Promise<ItemRestBase | null> {
    const lista = this.itens.get('estoque') ?? [];
    return lista.find((x) => x.filial_id === filialId && x.produto_id === produtoId) ?? null;
  }

  async atualizarExternalIdEstoque(filialId: string, produtoId: string, externalId: string | null): Promise<string | null> {
    const lista = this.itens.get('estoque') ?? [];
    const idx = lista.findIndex((x) => x.filial_id === filialId && x.produto_id === produtoId);
    if (idx < 0) return null;
    const atual = lista[idx]!;
    if (externalId !== null && atual.external_id !== null && atual.external_id !== externalId) return null;
    lista[idx] = { ...atual, external_id: externalId ?? atual.external_id, deleted_at: null, ativo: true };
    return atual.id;
  }

  async atualizarPrecoPorUuid(id: string, dados: Parameters<RepositorioApiRestCadastros['atualizarPrecoPorUuid']>[1]): Promise<void> {
    const lista = this.itens.get('precos') ?? [];
    const idx = lista.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const atual = lista[idx]!;
    lista[idx] = {
      ...atual,
      ...(dados.preco_centavos !== undefined ? { preco_cents: dados.preco_centavos } : {}),
      ...(dados.desconto_maximo_bp !== undefined ? { desconto_maximo_bp: dados.desconto_maximo_bp } : {}),
      ...(dados.external_id !== undefined ? { external_id: dados.external_id } : {}),
      ...(dados.ativo !== undefined ? { ativo: dados.ativo, deleted_at: dados.ativo ? null : AGORA.toISOString() } : {}),
    };
  }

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

  async atualizarRegrasFilial(): Promise<void> {}
  async atualizarPrevisaoEstoque(): Promise<void> {}
  async sincronizarSimilaresProduto(): Promise<void> {}
}

function criarAmbiente() {
  const repos = repositoriosEmMemoria();
  const entrada = new EntradaMemoria(() => AGORA);
  const apiRest = new ApiRestCadastrosMemoria(repos);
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
  it('expõe os 7 endpoints canônicos para cada um dos 8 recursos de cadastros (sem enderecos, sem catalogo e sem produtos/:id/unidades) + rotas transversais', () => {
    const recursosAtivos = RECURSOS_CADASTROS_REST.filter((r) => (r as string) !== 'enderecos' && (r as string) !== 'catalogo');
    expect(recursosAtivos).toHaveLength(8);
    for (const recurso of recursosAtivos) {
      expect(rotasApiRest.find((r) => r.metodo === 'GET' && r.caminho === `/${recurso}` && r.recurso === recurso && r.acao === 'ler')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'GET' && r.caminho === `/${recurso}/:id` && r.recurso === recurso && r.acao === 'ler')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'POST' && r.caminho === `/${recurso}` && r.recurso === recurso && r.acao === 'escrever' && r.idempotencia === 'obrigatoria')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'PUT' && r.caminho === `/${recurso}/:id` && r.recurso === recurso && r.acao === 'escrever')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'PATCH' && r.caminho === `/${recurso}/:id` && r.recurso === recurso && r.acao === 'escrever')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'DELETE' && r.caminho === `/${recurso}/:id` && r.recurso === recurso && r.acao === 'escrever')).toBeDefined();
      expect(rotasApiRest.find((r) => r.metodo === 'POST' && r.caminho === `/${recurso}/lotes` && r.recurso === recurso && r.acao === 'lote')).toBeDefined();
    }
    expect(rotasApiRest.find((r) => r.caminho.startsWith('/enderecos'))).toBeUndefined();
    expect(rotasApiRest.find((r) => r.caminho.startsWith('/catalogo'))).toBeUndefined();
    expect(rotasApiRest.find((r) => r.caminho === '/produtos/:id/unidades')).toBeUndefined();
    expect(rotasApiRest.find((r) => r.caminho === '/produtos/:id/unidades/:unidade_id')).toBeUndefined();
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

    // GET /v1/cursores/:entidade aceita nome REST e legado; sem escopo → 403; removido/desconhecido → 404
    await expect(
      env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'clientes' }, escopos: ['produtos:ler'] }),
    ).rejects.toMatchObject({ status: 403, codigo: 'ESCOPO_INSUFICIENTE', detalhes: { recurso: 'clientes' } });

    const curRest = await env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'clientes' }, escopos: ['clientes:ler'] });
    expect(curRest.resposta.corpo).toMatchObject({ entidade: 'cliente', recurso: 'clientes', cursor: null });

    const curLegado = await env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'produto_unidade' }, escopos: ['produtos:lote'] });
    expect(curLegado.resposta.corpo).toMatchObject({ entidade: 'produto_unidade', recurso: 'produtos', cursor: null });

    await expect(env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'enderecos' } })).rejects.toMatchObject({ status: 404 });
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

  it('🔴 #2: PUT/PATCH por UUID com external_id NULL atualiza sem duplicar nem colidir com RD-0317, permite vincular external_id único e bloqueia troca de external_id já definido com 409', async () => {
    const env = criarAmbiente();
    const fil = await env.repos.filiais.inserir({
      cnpj: '12345678000195', razao_social: 'Matriz', nome_fantasia: null, ie: null, crt: '3', regime_pis_cofins: 'nao_cumulativo',
      padrao: true, emissora: false, external_id: 'FIL-1',
      endereco: { logradouro: 'Rua A', numero: '1', complemento: null, bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000' },
    });
    // Vendedor criado manualmente no BKO (external_id = null) e outro já integrado
    const vendBko = await env.repos.vendedores.inserir({ codigo: '10', nome: 'Manual BKO', filial_id: fil.id, usuario_id: null, external_id: null });
    const vendOutro = await env.repos.vendedores.inserir({ codigo: '20', nome: 'Outro', filial_id: fil.id, usuario_id: null, external_id: 'V-EXISTENTE' });

    // PATCH por UUID sem external_id atualiza o próprio registro mantendo external_id = null (sem fabricar external_id = id nem colidir com RD-0317)
    const rPatch = await env.chamar('PATCH', '/vendedores/:id', {
      params: { id: vendBko.id },
      corpo: { nome: 'Manual BKO Editado' },
    });
    expect(rPatch.resposta.status).toBe(200);
    expect(rPatch.resposta.corpo).toMatchObject({ id: vendBko.id, nome: 'Manual BKO Editado', external_id: null });
    expect((await env.repos.vendedores.listar({ limite: 20, inativos: true })).itens).toHaveLength(2);

    // PUT por UUID com external_id igual ao UUID de um registro existente da tabela → RD-0317 (422 RN-CORE-05)
    await expect(
      env.chamar('PUT', '/vendedores/:id', {
        params: { id: vendBko.id },
        corpo: { nome: 'Colisao UUID', external_id: vendBko.id, ativo: true },
      }),
    ).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-05' });

    // PUT por UUID tentando usar external_id já pertencente a outro vendedor → 409 CONFLITO
    await expect(
      env.chamar('PUT', '/vendedores/:id', {
        params: { id: vendBko.id },
        corpo: { nome: 'Colisao Outro', external_id: vendOutro.external_id, ativo: true },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });

    // PUT por UUID vinculando external_id novo e único atualiza o mesmo registro sem duplicar
    const rPutVincular = await env.chamar('PUT', '/vendedores/:id', {
      params: { id: vendBko.id },
      corpo: { nome: 'Manual Agora Vinculado', external_id: 'V-VINCULADO', ativo: true },
    });
    expect(rPutVincular.resposta.status).toBe(200);
    expect(rPutVincular.resposta.corpo).toMatchObject({ id: vendBko.id, nome: 'Manual Agora Vinculado', external_id: 'V-VINCULADO' });
    expect((await env.repos.vendedores.listar({ limite: 20, inativos: true })).itens).toHaveLength(2);

    // Após external_id vinculado, tentar trocar ou limpar via PUT ou PATCH por UUID → 409 CONFLITO
    await expect(
      env.chamar('PATCH', '/vendedores/:id', {
        params: { id: vendBko.id },
        corpo: { external_id: 'V-TROCA', nome: 'Troca' },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });
    await expect(
      env.chamar('PUT', '/vendedores/:id', {
        params: { id: vendBko.id },
        corpo: { external_id: null, nome: 'Limpar', ativo: true },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });
  });

  it('🔴 #3: PUT e PATCH /v1/clientes/:id sincronizam contatos[] de forma idempotente sem duplicar', async () => {
    const env = criarAmbiente();
    env.repos.oficiais.municipiosPorUf.set('AM', [{ ibge: '1302603', nome: 'Manaus' }]);
    env.repos.oficiais.municipios.set('1302603', 'Manaus');
    await env.repos.filiais.inserir({
      cnpj: '12345678000195', razao_social: 'Matriz', nome_fantasia: null, ie: null, crt: '3', regime_pis_cofins: 'nao_cumulativo',
      padrao: true, emissora: false, external_id: 'FIL-1',
      endereco: { logradouro: 'Rua A', numero: '1', complemento: null, bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000' },
    });

    const corpoCliente = {
      razao_social: 'Autopeças Norte Ltda',
      documento: '19131243000197',
      filial_external_id: 'FIL-1',
      limite_credito_cents: 100000,
      endereco: { logradouro: 'Av. Brasil', numero: '10', bairro: 'Centro', cidade: 'Manaus', uf: 'AM', cep: '69000000' },
      contatos: [{ nome: 'João Comprador', email: 'joao@norte.invalid', telefone: '92999990000', papel: 'compras' }],
      ativo: true,
    };

    const r1 = await env.chamar('PUT', '/clientes/:id', { params: { id: 'ext:CLI-CONT' }, corpo: corpoCliente });
    expect(r1.resposta.status).toBe(201);
    const cli1 = r1.resposta.corpo as { id: string; contatos: { id: string; nome: string }[] };
    expect(cli1.contatos).toHaveLength(1);
    const contatoIdInicial = cli1.contatos[0]!.id;

    // Repetir o mesmo PUT não duplica e preserva o contato existente (100% idempotente)
    const r2 = await env.chamar('PUT', '/clientes/:id', { params: { id: 'ext:CLI-CONT' }, corpo: corpoCliente });
    expect(r2.resposta.status).toBe(200);
    const cli2 = r2.resposta.corpo as { contatos: { id: string; nome: string }[] };
    expect(cli2.contatos).toHaveLength(1);
    expect(cli2.contatos[0]!.id).toBe(contatoIdInicial);

    // PATCH trocando contatos[] substitui o anterior pelo novo sem acumular
    const r3 = await env.chamar('PATCH', '/clientes/:id', {
      params: { id: 'ext:CLI-CONT' },
      corpo: { contatos: [{ nome: 'Maria Financeiro', email: 'maria@norte.invalid', telefone: null, papel: 'financeiro' }] },
    });
    expect(r3.resposta.status).toBe(200);
    const cli3 = r3.resposta.corpo as { contatos: { nome: string }[] };
    expect(cli3.contatos).toEqual([expect.objectContaining({ nome: 'Maria Financeiro' })]);

    // PATCH com contatos: [] remove todos os contatos ativos
    const r4 = await env.chamar('PATCH', '/clientes/:id', { params: { id: 'ext:CLI-CONT' }, corpo: { contatos: [] } });
    expect(r4.resposta.status).toBe(200);
    expect((r4.resposta.corpo as { contatos: unknown[] }).contatos).toHaveLength(0);
  });

  it('🔴 #4: POST /v1/estoque e PUT /v1/estoque/ext:... rejeitam com 409 CONFLITO quando (filial_id, produto_id) já existe com outro external_id', async () => {
    const env = criarAmbiente();
    const fil = await env.repos.filiais.inserir({
      cnpj: '12345678000195', razao_social: 'Matriz', nome_fantasia: null, ie: null, crt: '3', regime_pis_cofins: 'nao_cumulativo',
      padrao: true, emissora: false, external_id: 'FIL-1',
      endereco: { logradouro: 'Rua A', numero: '1', complemento: null, bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000' },
    });
    const prod = await env.repos.produtos.inserir({
      codigo: 'SKU-1', descricao: 'Filtro', unidade_comercial: 'UN', unidade_tributavel: 'UN', fator_tributavel: 10_000,
      ncm: '22021000', cest: null, ean: null, marca: null, custo_centavos: null, catalogo_no_id: null, external_id: 'PROD-1',
    });
    env.apiRest.semear('estoque', {
      id: randomUUID(),
      external_id: 'EST-01',
      ativo: true,
      filial_id: fil.id,
      filial_external_id: 'FIL-1',
      produto_id: prod.id,
      produto_external_id: 'PROD-1',
      saldo: 15,
      quantidade: 150_000,
      updated_at: AGORA.toISOString(),
      deleted_at: null,
    });

    await expect(
      env.chamar('POST', '/estoque', {
        corpo: { external_id: 'EST-02', filial_external_id: 'FIL-1', produto_external_id: 'PROD-1', saldo: 30, ativo: true },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });

    await expect(
      env.chamar('PUT', '/estoque/:id', {
        params: { id: 'ext:EST-02' },
        corpo: { filial_external_id: 'FIL-1', produto_external_id: 'PROD-1', saldo: 30, ativo: true },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO' });

    // Confirma que EST-01 foi preservado intacto
    const preservado = await env.apiRest.obterEstoquePorChave(fil.id, prod.id);
    expect(preservado?.external_id).toBe('EST-01');
  });

  it('🟡 #5 e RD-3: carga completa protege external_id IS NULL, publica eventos na outbox ao inativar e POST /lotes usa erroIdempotencia', async () => {
    const env = criarAmbiente();
    const fil = await env.repos.filiais.inserir({
      cnpj: '12345678000195', razao_social: 'Matriz', nome_fantasia: null, ie: null, crt: '3', regime_pis_cofins: 'nao_cumulativo',
      padrao: true, emissora: false, external_id: 'FIL-1',
      endereco: { logradouro: 'Rua A', numero: '1', complemento: null, bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000' },
    });
    const vManual = await env.repos.vendedores.inserir({ codigo: 'M1', nome: 'Manual BKO', filial_id: fil.id, usuario_id: null, external_id: null });
    const v1 = await env.repos.vendedores.inserir({ codigo: '1', nome: 'V1', filial_id: fil.id, usuario_id: null, external_id: 'V1' });
    const v2 = await env.repos.vendedores.inserir({ codigo: '2', nome: 'V2', filial_id: fil.id, usuario_id: null, external_id: 'V2' });
    const v3 = await env.repos.vendedores.inserir({ codigo: '3', nome: 'V3', filial_id: fil.id, usuario_id: null, external_id: 'V3' });
    const v4 = await env.repos.vendedores.inserir({ codigo: '4', nome: 'V4', filial_id: fil.id, usuario_id: null, external_id: 'V4' });

    // 4 integrados + 1 manual (external_id: null). Enviamos V1, V2, V3 → 1 candidato (V4 = 25% <= 30%), manual preservado!
    env.entrada.ativos.set('vendedor', [
      { id: vManual.id, external_id: null },
      { id: v1.id, external_id: 'V1' },
      { id: v2.id, external_id: 'V2' },
      { id: v3.id, external_id: 'V3' },
      { id: v4.id, external_id: 'V4' },
    ]);

    const sessaoId = randomUUID();
    const enviado = await env.chamar('POST', '/vendedores/lotes', {
      cabecalhos: { 'idempotency-key': 'chave-bko-evento-01' },
      corpo: {
        versao_contrato: 'v1',
        modo: 'completo',
        enviado_em: AGORA.toISOString(),
        sessao: { id: sessaoId, parte: 1, ultimo: true },
        registros: [
          { external_id: 'V1', alterado_em: AGORA.toISOString(), ativo: true, nome: 'V1' },
          { external_id: 'V2', alterado_em: AGORA.toISOString(), ativo: true, nome: 'V2' },
          { external_id: 'V3', alterado_em: AGORA.toISOString(), ativo: true, nome: 'V3' },
        ],
      },
    });
    const loteId = LoteAceitoRest.parse(enviado.resposta.corpo).lote_id;

    // RD-3: mesma Idempotency-Key com corpo diferente usa erroIdempotencia('outroPedido')
    await expect(
      env.chamar('POST', '/vendedores/lotes', {
        cabecalhos: { 'idempotency-key': 'chave-bko-evento-01' },
        corpo: {
          versao_contrato: 'v1',
          modo: 'delta',
          enviado_em: AGORA.toISOString(),
          registros: [{ external_id: 'V-OUTRO', alterado_em: AGORA.toISOString(), ativo: true, nome: 'Outro' }],
        },
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'CONFLITO', message: expect.stringContaining('Idempotency-Key') });

    const executor = criarExecutorEntradaLote({
      repositorios: () => env.repos,
      entrada: () => env.entrada,
      outbox: env.outbox,
      auditoria: env.auditoria,
      fila: env.fila,
      agora: () => AGORA,
    });
    await executor.executar({ id: 'tr-bko-1', tipo: TRABALHO_ENTRADA_LOTE, tenant_id: TENANT_ID, payload: { lote_id: loteId }, tentativas: 0 }, TX_FAKE);

    // Apenas V4 foi inativado; vManual (external_id: null) ficou protegido!
    expect(env.entrada.inativados).toEqual([{ entidade: 'vendedor', ids: [v4.id] }]);
    expect(env.outbox.eventos.some((e) => e.nome === 'cadastros.vendedor.alterado@1' && e.agregado_id === v4.id)).toBe(true);
    expect(env.outbox.eventos.some((e) => e.agregado_id === vManual.id)).toBe(false);
  });

  it('ADR 0035: POST/PUT/PATCH /v1/produtos com arvore_catalogo cria 3 níveis, limpa órfãos preservando ancestral, desvincula e bloqueia /v1/catalogo', async () => {
    const env = criarAmbiente();
    env.repos.oficiais.ncms.add('87083019');

    // Ausência/404 em /v1/catalogo e /v1/cursores/catalogo
    expect(env.rotas.find((r) => r.caminho.startsWith('/catalogo'))).toBeUndefined();
    await expect(env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'catalogo' } })).rejects.toMatchObject({ status: 404 });
    await expect(env.chamar('GET', '/cursores/:entidade', { params: { entidade: 'catalogo_no' } })).rejects.toMatchObject({ status: 404 });

    // 1. POST com 3 níveis cria árvore e devolve arvore_catalogo ordenada + categoria
    const rPost = await env.chamar('POST', '/produtos', {
      cabecalhos: { 'idempotency-key': 'chave-arv-01' },
      corpo: {
        external_id: 'PROD-ARV-1',
        sku: 'SKU-ARV-1',
        nome: 'Pastilha Cerâmica',
        unidade: 'UN',
        ncm: '87083019',
        arvore_catalogo: ['Freios', 'Pastilhas', 'Cerâmica'],
      },
    });
    expect(rPost.resposta.status).toBe(201);
    expect(rPost.resposta.corpo).toMatchObject({
      external_id: 'PROD-ARV-1',
      arvore_catalogo: ['Freios', 'Pastilhas', 'Cerâmica'],
      categoria: 'Freios',
      catalogo_no_external_id: 'ARV:FREIOS/PASTILHAS/CERAMICA',
    });
    expect(await env.repos.catalogo.listar()).toHaveLength(3);
    const evProd = env.outbox.eventos.find((e) => e.nome === 'cadastros.produto.alterado@1');
    expect(evProd?.payload).toMatchObject({
      arvore_catalogo: ['Freios', 'Pastilhas', 'Cerâmica'],
      categoria: 'Freios',
    });

    // 2. PATCH sem arvore_catalogo preserva vínculo atual intacto
    const rPatchNome = await env.chamar('PATCH', '/produtos/:id', {
      params: { id: 'ext:PROD-ARV-1' },
      corpo: { nome: 'Pastilha Cerâmica Pro' },
    });
    expect(rPatchNome.resposta.status).toBe(200);
    expect(rPatchNome.resposta.corpo).toMatchObject({
      nome: 'Pastilha Cerâmica Pro',
      arvore_catalogo: ['Freios', 'Pastilhas', 'Cerâmica'],
      categoria: 'Freios',
    });

    // 3. PUT trocando para ['Freios', 'Discos'] limpa Pastilhas e Cerâmica e preserva Freios
    const rPutTroca = await env.chamar('PUT', '/produtos/:id', {
      params: { id: 'ext:PROD-ARV-1' },
      corpo: {
        sku: 'SKU-ARV-1',
        nome: 'Disco Ventilado',
        unidade: 'UN',
        ncm: '87083019',
        arvore_catalogo: ['Freios', 'Discos'],
      },
    });
    expect(rPutTroca.resposta.status).toBe(200);
    expect(rPutTroca.resposta.corpo).toMatchObject({
      arvore_catalogo: ['Freios', 'Discos'],
      categoria: 'Freios',
    });
    const nosAposTroca = await env.repos.catalogo.listar();
    expect(nosAposTroca.map((n) => n.external_id)).toEqual(['ARV:FREIOS', 'ARV:FREIOS/DISCOS']);

    // 4. PATCH com arvore_catalogo: null desvincula e limpa todos os órfãos
    const rPatchNull = await env.chamar('PATCH', '/produtos/:id', {
      params: { id: 'ext:PROD-ARV-1' },
      corpo: { arvore_catalogo: null },
    });
    expect(rPatchNull.resposta.status).toBe(200);
    expect(rPatchNull.resposta.corpo).toMatchObject({
      catalogo_no_id: null,
      arvore_catalogo: [],
      categoria: null,
    });
    expect(await env.repos.catalogo.listar()).toHaveLength(0);

    // 5. Reativação + desvinculação via []
    await env.chamar('PATCH', '/produtos/:id', {
      params: { id: 'ext:PROD-ARV-1' },
      corpo: { arvore_catalogo: ['Freios', 'Discos'] },
    });
    expect(await env.repos.catalogo.listar()).toHaveLength(2);
    const rPatchVazio = await env.chamar('PATCH', '/produtos/:id', {
      params: { id: 'ext:PROD-ARV-1' },
      corpo: { arvore_catalogo: [] },
    });
    expect(rPatchVazio.resposta.corpo).toMatchObject({
      catalogo_no_id: null,
      arvore_catalogo: [],
      categoria: null,
    });
    expect(await env.repos.catalogo.listar()).toHaveLength(0);
  });

  it('ADR 0035: /v1/entrada legada preserva compatibilidade silenciosa para entidade catalogo_no', async () => {
    const env = criarAmbiente();
    const rotasLegadas = criarRotasEntrada({ entrada: () => env.entrada });
    const rotaLoteLegado = rotasLegadas.find((r) => r.metodo === 'POST' && r.caminho === '/lotes');
    expect(rotaLoteLegado).toBeDefined();
    const corpo = rotaLoteLegado!.corpo!.parse({
      versao_contrato: 'v1',
      entidade: 'catalogo_no',
      modo: 'delta',
      enviado_em: AGORA.toISOString(),
      cursor: null,
      registros: [{ external_id: 'LEG-1', alterado_em: AGORA.toISOString(), ativo: true, codigo: 'MOT', nome: 'Motor', nivel: 1 }],
      linhas_invalidas: [],
      linhas_invalidas_omitidas: 0,
    });
    const resp = await rotaLoteLegado!.executar(
      {
        conector: { tenant_id: TENANT_ID, credencial_id: CRED_ID, conector_id: 'conector-legado' },
        tx: TX_FAKE,
        request_id: 'req-legado',
        agora: AGORA,
        enfileirar: async (p) => {
          await env.fila.enfileirar(TX_FAKE, { ...p, tenant_id: TENANT_ID });
          return { id: 'job-legado' };
        },
      },
      { corpo, consulta: undefined, params: {}, cabecalhos: { 'idempotency-key': 'chave-legado-cat-1' }, arquivos: {}, todosArquivos: {} },
    );
    expect(resp.status).toBe(202);
  });

  it('ERP-01 / RN-CAD-18: Suporte, Suporte+ e Suporte- coexistem sem colisão nas duas ordens (Suporte+ → Suporte- e Suporte- → Suporte+) e em reenvio isolado', async () => {
    for (const ordem of [
      ['Suporte+', 'Suporte-', 'Suporte'],
      ['Suporte-', 'Suporte+', 'Suporte'],
    ] as const) {
      const env = criarAmbiente();
      env.repos.oficiais.ncms.add('87083019');
      for (let i = 0; i < ordem.length; i += 1) {
        const seg = ordem[i]!;
        const r = await env.chamar('POST', '/produtos', {
          corpo: {
            external_id: `ERP01-${i + 1}`,
            sku: `SKU-ERP01-${i + 1}`,
            nome: `Produto ${seg}`,
            unidade: 'UN',
            ncm: '87083019',
            arvore_catalogo: ['Suspensão', seg],
            ativo: true,
          },
        });
        expect(r.resposta.status).toBe(201);
        expect(r.resposta.corpo).toMatchObject({ arvore_catalogo: ['Suspensão', seg] });
      }
      // Reenvio isolado via PUT não sobrescreve o irmão
      const rReenvio = await env.chamar('PUT', '/produtos/:id', {
        params: { id: 'ext:ERP01-1' },
        corpo: {
          sku: 'SKU-ERP01-1',
          nome: `Produto ${ordem[0]} v2`,
          unidade: 'UN',
          ncm: '87083019',
          arvore_catalogo: ['Suspensão', ordem[0]],
          ativo: true,
        },
      });
      expect(rReenvio.resposta.status).toBe(200);
      expect(rReenvio.resposta.corpo).toMatchObject({ arvore_catalogo: ['Suspensão', ordem[0]] });

      const nos = (await env.repos.catalogo.listar()).filter((n) => n.nivel === 2).sort((a, b) => (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0));
      expect(nos.map((n) => ({ nome: n.nome, codigo: n.codigo, external_id: n.external_id }))).toEqual([
        { nome: 'Suporte', codigo: 'SUPORTE', external_id: 'ARV:SUSPENSAO/SUPORTE' },
        { nome: 'Suporte+', codigo: 'SUPORTE-F6FDD5E6', external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6' },
        { nome: 'Suporte-', codigo: 'SUPORTE-F8FDD90C', external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C' },
      ]);
      for (let i = 0; i < ordem.length; i += 1) {
        const g = await env.chamar('GET', '/produtos/:id', { params: { id: `ext:ERP01-${i + 1}` } });
        expect(g.resposta.corpo).toMatchObject({ arvore_catalogo: ['Suspensão', ordem[i]] });
      }
    }
  });

  describe('ERP-01 (RN-CAD-18): regressões permanentes FNV-1a (ordem inversa, carga delta e reenvio isolado)', () => {
    const criarProdutoAud = (
      env: ReturnType<typeof criarAmbiente>,
      ext: 'AUDSUP1' | 'AUDSUP2',
      seg: 'Suporte+' | 'Suporte-',
      extra: Record<string, unknown> = {},
    ) =>
      env.chamar('POST', '/produtos', {
        corpo: {
          external_id: ext,
          sku: `SKU-${ext}`,
          nome: `Produto ${ext} (${seg})`,
          unidade: 'UN',
          ncm: '87083019',
          marca: 'BAP',
          marca_codigo: `MRC-${ext}`,
          aplicacao: `Aplicação inicial ${ext}`,
          arvore_catalogo: ['Suspensão', seg],
          ativo: true,
          ...extra,
        },
      });

    const resumoNos = async (env: ReturnType<typeof criarAmbiente>) =>
      (await env.repos.catalogo.listar())
        .map((n) => ({ nivel: n.nivel, nome: n.nome, codigo: n.codigo, external_id: n.external_id }))
        .sort((a, b) => a.nivel - b.nivel || (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0));

    it('RN-CAD-18 (ERP-01 — ordem inversa): Suporte- processado antes de Suporte+ gera exatamente os mesmos códigos/external_ids FNV-1a distintos e estáveis', async () => {
      const envDireto = criarAmbiente();
      envDireto.repos.oficiais.ncms.add('87083019');
      await criarProdutoAud(envDireto, 'AUDSUP1', 'Suporte+');
      await criarProdutoAud(envDireto, 'AUDSUP2', 'Suporte-');

      const envInverso = criarAmbiente();
      envInverso.repos.oficiais.ncms.add('87083019');
      const rMenos = await criarProdutoAud(envInverso, 'AUDSUP2', 'Suporte-');
      const rMais = await criarProdutoAud(envInverso, 'AUDSUP1', 'Suporte+');

      expect(rMenos.resposta.status).toBe(201);
      expect(rMais.resposta.status).toBe(201);
      expect(rMenos.resposta.corpo).toMatchObject({
        external_id: 'AUDSUP2',
        arvore_catalogo: ['Suspensão', 'Suporte-'],
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
      });
      expect(rMais.resposta.corpo).toMatchObject({
        external_id: 'AUDSUP1',
        arvore_catalogo: ['Suspensão', 'Suporte+'],
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6',
      });

      const nosDireto = await resumoNos(envDireto);
      const nosInverso = await resumoNos(envInverso);
      expect(nosInverso).toEqual(nosDireto);
      expect(nosInverso).toEqual([
        { nivel: 1, nome: 'Suspensão', codigo: 'SUSPENSAO', external_id: 'ARV:SUSPENSAO' },
        { nivel: 2, nome: 'Suporte+', codigo: 'SUPORTE-F6FDD5E6', external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6' },
        { nivel: 2, nome: 'Suporte-', codigo: 'SUPORTE-F8FDD90C', external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C' },
      ]);
    });

    it('RN-CAD-18 (ERP-01 — carga delta): atualização incremental de atributos e nome em Suporte+ não colide nem sobrescreve o nó Suporte-', async () => {
      const env = criarAmbiente();
      env.repos.oficiais.ncms.add('87083019');
      await criarProdutoAud(env, 'AUDSUP1', 'Suporte+');
      await criarProdutoAud(env, 'AUDSUP2', 'Suporte-');

      const noMenosAntes = (await env.repos.catalogo.listar()).find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F8FDD90C');
      const noMaisAntes = (await env.repos.catalogo.listar()).find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6');
      expect(noMenosAntes).toBeDefined();
      expect(noMaisAntes).toBeDefined();

      // Carga delta incremental (PATCH) alterando nome e atributos do produto em Suporte+
      const deltaPatch = await env.chamar('PATCH', '/produtos/:id', {
        params: { id: 'ext:AUDSUP1' },
        corpo: {
          nome: 'Suporte Positivo Delta',
          marca: 'BAP PRO',
          marca_codigo: 'MRC-DELTA-1',
          aplicacao: 'Aplicação incremental atualizada',
          arvore_catalogo: ['Suspensão', 'Suporte+'],
        },
      });
      expect(deltaPatch.resposta.status).toBe(200);
      expect(deltaPatch.resposta.corpo).toMatchObject({
        external_id: 'AUDSUP1',
        nome: 'Suporte Positivo Delta',
        marca: 'BAP PRO',
        marca_codigo: 'MRC-DELTA-1',
        aplicacao: 'Aplicação incremental atualizada',
        arvore_catalogo: ['Suspensão', 'Suporte+'],
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6',
      });

      const nosDepois = await env.repos.catalogo.listar();
      expect(nosDepois).toHaveLength(3);
      const noMenosDepois = nosDepois.find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F8FDD90C');
      const noMaisDepois = nosDepois.find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6');
      expect(noMenosDepois).toEqual(noMenosAntes);
      expect(noMaisDepois?.id).toBe(noMaisAntes?.id);

      const getAudSup2 = await env.chamar('GET', '/produtos/:id', { params: { id: 'ext:AUDSUP2' } });
      expect(getAudSup2.resposta.corpo).toMatchObject({
        external_id: 'AUDSUP2',
        nome: 'Produto AUDSUP2 (Suporte-)',
        marca: 'BAP',
        marca_codigo: 'MRC-AUDSUP2',
        aplicacao: 'Aplicação inicial AUDSUP2',
        arvore_catalogo: ['Suspensão', 'Suporte-'],
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
      });
    });

    it('RN-CAD-18 (ERP-01 — reenvio isolado): reenvio isolado de AUDSUP2 (Suporte-) preserva intacto AUDSUP1 (Suporte+) sem duplicação de nós', async () => {
      const env = criarAmbiente();
      env.repos.oficiais.ncms.add('87083019');
      await criarProdutoAud(env, 'AUDSUP1', 'Suporte+');
      await criarProdutoAud(env, 'AUDSUP2', 'Suporte-');

      const idsAntes = (await env.repos.catalogo.listar())
        .map((n) => `${n.external_id}:${n.id}`)
        .sort();
      const audSup1Antes = (await env.chamar('GET', '/produtos/:id', { params: { id: 'ext:AUDSUP1' } })).resposta.corpo;

      // Reenvio isolado de AUDSUP2 via PUT e PATCH repetidos
      const reenvioPut = await env.chamar('PUT', '/produtos/:id', {
        params: { id: 'ext:AUDSUP2' },
        corpo: {
          sku: 'SKU-AUDSUP2',
          nome: 'Produto AUDSUP2 Reenviado',
          unidade: 'UN',
          ncm: '87083019',
          marca: 'BAP',
          marca_codigo: 'MRC-AUDSUP2-R1',
          aplicacao: 'Reenvio isolado AUDSUP2',
          arvore_catalogo: ['Suspensão', 'Suporte-'],
          ativo: true,
        },
      });
      expect(reenvioPut.resposta.status).toBe(200);
      expect(reenvioPut.resposta.corpo).toMatchObject({
        external_id: 'AUDSUP2',
        nome: 'Produto AUDSUP2 Reenviado',
        arvore_catalogo: ['Suspensão', 'Suporte-'],
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
      });

      const reenvioPatch = await env.chamar('PATCH', '/produtos/:id', {
        params: { id: 'ext:AUDSUP2' },
        corpo: { arvore_catalogo: ['Suspensão', 'Suporte-'] },
      });
      expect(reenvioPatch.resposta.status).toBe(200);

      // AUDSUP1 preservado intacto e zero duplicação de nós (mesmos IDs)
      const audSup1Depois = (await env.chamar('GET', '/produtos/:id', { params: { id: 'ext:AUDSUP1' } })).resposta.corpo;
      expect(audSup1Depois).toEqual(audSup1Antes);

      const nosDepois = await env.repos.catalogo.listar();
      expect(nosDepois).toHaveLength(3);
      expect(nosDepois.map((n) => `${n.external_id}:${n.id}`).sort()).toEqual(idsAntes);
    });
  });
});
