/**
 * T-0238 — Identidade única ERP ↔ FDV, subdomínio da empresa e liberação de acesso no módulo core.
 */
import { randomBytes } from 'node:crypto';
import { armazenamentoIndisponivel, auditar, criarEvento, ErroApi, type ContextoRota, type RespostaRota } from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, FilaDeTrabalhosMemoria, OutboxMemoria } from '@macuxierp/platform-sdk/testes';
import { describe, expect, it, vi } from 'vitest';
import type { Perfil } from '../contracts';
import { contasDeTeste } from './contas-teste';
import type { PortaIdentidadesRemotasCore } from './identidades-remotas';
import { lerChaveA1 } from './index';
import { RepositorioCoreMemoria } from './repositorio-memoria';
import { criarPluginCore } from './rotas';

const TENANT = '3f2c2d8e-5a64-4f0d-9c53-0a6d7d2b1e11';
const FILIAL = '22222222-2222-4222-8222-222222222222';
const AGORA = new Date('2026-12-09T12:00:00Z');
const ADM = '00000000-0000-4000-8000-000000000001';
const VEN = '00000000-0000-4000-8000-000000000002';
const HASH_FDV = '$argon2id$v=19$m=65536,t=3,p=4$dGVzdGVzYWx0MTIzNA$dGVzdGVoYXNoMTIzNDU2Nzg5MA';

function montar(identidadesRemotas: PortaIdentidadesRemotasCore, slugSubdominio: string | null = 'thathyany') {
  const repo = new RepositorioCoreMemoria();
  repo.slugSubdominioTenant = slugSubdominio;
  repo.usuarios.push(
    {
      id: ADM,
      nome: 'Admin',
      email: 'admin@thathyany.macuxifdv.com.br',
      perfil: 'administrador',
      filial_ids: [FILIAL],
      ativo: true,
      external_id: null,
      acessa_sistema: true,
      telefone: null,
      superior_id: null,
      ultimo_acesso_em: null,
      updated_at: AGORA,
      senha_hash: HASH_FDV,
    },
    {
      id: VEN,
      nome: 'Maria Vendas',
      email: 'maria.vendas@thathyany.macuxifdv.com.br',
      perfil: 'vendedor',
      filial_ids: [FILIAL],
      ativo: true,
      external_id: null,
      acessa_sistema: true,
      telefone: null,
      superior_id: null,
      ultimo_acesso_em: null,
      updated_at: AGORA,
      senha_hash: HASH_FDV,
    },
  );
  const auditoria = new AuditoriaMemoria();
  const outbox = new OutboxMemoria();
  const fila = new FilaDeTrabalhosMemoria();
  const contas = contasDeTeste();
  let seq = 0;
  const plugin = criarPluginCore({
    ...contas.deps,
    repo,
    identidadesRemotas,
    hashSenha: async (s) => `$argon2id$teste$${s.length}`,
    leitorPfx: { abrir: async () => { throw new Error('x'); } },
    chaveA1: lerChaveA1(randomBytes(32).toString('hex')),
    armazenamento: armazenamentoIndisponivel,
    novoId: () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(++seq).padStart(12, '0')}`,
  });

  async function chamar(
    metodo: string,
    caminho: string,
    o: { corpo?: unknown; params?: Record<string, string>; perfil?: Perfil } = {},
  ): Promise<RespostaRota> {
    const rota = plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (!rota) throw new Error(`rota inexistente ${metodo} ${caminho}`);
    const tx = { consultar: async () => [] };
    const c: ContextoRota = {
      sessao: { usuario_id: ADM, tenant_id: TENANT, perfil: (o.perfil ?? 'administrador') as never, filial_ids: [FILIAL] } as ContextoRota['sessao'],
      tx,
      request_id: 'req-t0238',
      agora: AGORA,
      publicar: async (e) => {
        const ev = criarEvento({ ...e, tenant_id: TENANT, ator: ADM, request_id: 'req-t0238' }, AGORA);
        await outbox.gravar(tx, ev);
        return ev;
      },
      auditar: async (e) => {
        await auditar(auditoria, tx, { tenant_id: TENANT, usuario_id: ADM, request_id: 'req-t0238' }, e, AGORA);
      },
      enfileirar: async (e) => fila.enfileirar(tx, { ...e, tenant_id: TENANT }),
      fuso: 'America/Manaus',
    };
    const corpo = rota.corpo ? rota.corpo.parse(o.corpo) : undefined;
    return rota.executar(c, { corpo, consulta: undefined, params: o.params ?? {}, cabecalhos: {} });
  }

  return { repo, chamar };
}

describe('T-0238: subdomínio, anti-duplicidade e liberação de acesso no core ERP', () => {
  it('GET /usuarios/contexto-subdominio retorna slug e domínio completo da empresa', async () => {
    const porta: PortaIdentidadesRemotasCore = {
      consultarPorEmail: vi.fn(async () => ({ encontrada: false })),
      sincronizar: vi.fn(async () => ({ ok: true })),
    };
    const { chamar } = montar(porta, 'thathyany');
    const res = await chamar('GET', '/usuarios/contexto-subdominio');
    expect(res.corpo).toEqual({
      slug_subdominio: 'thathyany',
      dominio_completo: 'thathyany.macuxifdv.com.br',
    });
  });

  it('POST /usuarios/verificar-identidade encontra conta no FDV sem vazar senha_hash_argon2id', async () => {
    const porta: PortaIdentidadesRemotasCore = {
      consultarPorEmail: vi.fn(async () => ({
        encontrada: true,
        sistema: 'fdv' as const,
        nome: 'Carlos Silva',
        cargo: 'vendedor',
        slug_subdominio: 'thathyany',
        senha_hash_argon2id: HASH_FDV,
        sistemas_ativos: ['fdv' as const],
      })),
      sincronizar: vi.fn(async () => ({ ok: true })),
    };
    const { chamar } = montar(porta, 'thathyany');
    const res = await chamar('POST', '/usuarios/verificar-identidade', {
      corpo: { email: 'carlos.silva@thathyany.macuxifdv.com.br' },
    });
    expect(res.corpo).toMatchObject({
      encontrada: true,
      sistema: 'fdv',
      nome: 'Carlos Silva',
      mensagem: 'Conta já cadastrada no Macuxi FDV (Carlos Silva). Selecione perfil e módulos para liberar o acesso.',
    });
    expect(JSON.stringify(res.corpo)).not.toContain('argon2id');
  });

  it('POST /usuarios bloqueia com 409 CONTA_EXISTENTE_OUTRO_SISTEMA quando conta já existe no FDV', async () => {
    const porta: PortaIdentidadesRemotasCore = {
      consultarPorEmail: vi.fn(async () => ({
        encontrada: true,
        sistema: 'fdv' as const,
        nome: 'Carlos Silva',
        slug_subdominio: 'thathyany',
        senha_hash_argon2id: HASH_FDV,
      })),
      sincronizar: vi.fn(async () => ({ ok: true })),
    };
    const { chamar } = montar(porta, 'thathyany');
    await expect(
      chamar('POST', '/usuarios', {
        corpo: {
          nome: 'Carlos Silva',
          email: 'carlos.silva@thathyany.macuxifdv.com.br',
          perfil: 'vendedor',
          filial_ids: [FILIAL],
        },
      }),
    ).rejects.toMatchObject({
      status: 409,
      codigo: 'CONTA_EXISTENTE_OUTRO_SISTEMA',
    });
  });

  it('POST /usuarios recusa e-mail sob .macuxifdv.com.br de outro subdomínio (422 RN-CORE-61)', async () => {
    const porta: PortaIdentidadesRemotasCore = {
      consultarPorEmail: vi.fn(async () => ({ encontrada: false })),
      sincronizar: vi.fn(async () => ({ ok: true })),
    };
    const { chamar } = montar(porta, 'thathyany');
    await expect(
      chamar('POST', '/usuarios', {
        corpo: {
          nome: 'Outro',
          email: 'outro@outraempresa.macuxifdv.com.br',
          perfil: 'vendedor',
          filial_ids: [FILIAL],
        },
      }),
    ).rejects.toBeInstanceOf(ErroApi);
  });

  it('POST /usuarios/liberar-acesso provisiona conta no ERP reaproveitando senha_hash Argon2id do FDV', async () => {
    const porta: PortaIdentidadesRemotasCore = {
      consultarPorEmail: vi.fn(async () => ({
        encontrada: true,
        sistema: 'fdv' as const,
        nome: 'Carlos Silva',
        slug_subdominio: 'thathyany',
        senha_hash_argon2id: HASH_FDV,
      })),
      sincronizar: vi.fn(async () => ({ ok: true })),
    };
    const { repo, chamar } = montar(porta, 'thathyany');
    const res = await chamar('POST', '/usuarios/liberar-acesso', {
      corpo: {
        email: 'carlos.silva@thathyany.macuxifdv.com.br',
        perfil: 'vendedor',
        filial_ids: [FILIAL],
      },
    });
    expect(res.status).toBe(201);
    const salvo = repo.usuarios.find((u) => u.email === 'carlos.silva@thathyany.macuxifdv.com.br');
    expect(salvo).toBeDefined();
    expect(salvo?.senha_hash).toBe(HASH_FDV);
    expect(salvo?.nome).toBe('Carlos Silva');
  });

  it('POST /usuarios/:id/inativar sincroniza inativação com o FDV via Hub HMAC', async () => {
    const sincronizar = vi.fn(async () => ({ ok: true }));
    const porta: PortaIdentidadesRemotasCore = {
      consultarPorEmail: vi.fn(async () => ({ encontrada: false })),
      sincronizar,
    };
    const { chamar } = montar(porta, 'thathyany');
    await chamar('POST', '/usuarios/:id/inativar', { params: { id: VEN } });
    expect(sincronizar).toHaveBeenCalledWith({
      email: 'maria.vendas@thathyany.macuxifdv.com.br',
      ativa: false,
    });
  });
});
