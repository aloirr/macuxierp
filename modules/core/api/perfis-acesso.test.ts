import { randomBytes } from 'node:crypto';
import {
  ArmazenamentoMemoria,
  erros,
  pode,
  type ContextoRota,
  type Perfil,
  type RespostaRota,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { MATRIZ_PADRAO_POR_BASE } from '../domain';
import { lerChaveA1 } from './index';
import { PfxInvalido, type LeitorPfx } from './portas';
import { RepositorioCoreMemoria } from './repositorio-memoria';
import { criarPluginCore } from './rotas';

const TENANT = '00000000-0000-4000-8000-000000000001';
const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
const AGORA = new Date('2026-12-04T00:00:00.000Z');
const leitor: LeitorPfx = { abrir: async () => { throw new PfxInvalido('x'); } };

function criarAmbiente() {
  const repo = new RepositorioCoreMemoria();
  const plugin = criarPluginCore({
    repo,
    hashSenha: async () => '$argon2id$hash',
    leitorPfx: leitor,
    chaveA1: lerChaveA1(randomBytes(32).toString('hex')),
    armazenamento: new ArmazenamentoMemoria(),
  });

  const chamar = async (
    metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    caminho: string,
    opcoes: { perfil?: Perfil; params?: Record<string, string>; consulta?: Record<string, unknown>; corpo?: unknown } = {},
  ): Promise<{ res: RespostaRota; auditorias: unknown[] }> => {
    const rota = plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (!rota) throw new Error(`Rota não encontrada: ${metodo} ${caminho}`);
    const perfil = opcoes.perfil ?? 'administrador';
    if (!pode(perfil, rota.acao)) throw erros.perfilSemPermissao();
    const auditorias: unknown[] = [];
    const c = {
      sessao: { usuario_id: ADMIN_ID, tenant_id: TENANT, perfil, filial_ids: [] },
      tx: { consultar: async () => [] } as unknown as Transacao,
      request_id: 'req-p2',
      agora: AGORA,
      auditar: async (a: unknown) => { auditorias.push(a); },
    } as unknown as ContextoRota;
    const consulta = rota.consulta ? rota.consulta.parse(opcoes.consulta ?? {}) : undefined;
    const corpo = rota.corpo ? rota.corpo.parse(opcoes.corpo) : undefined;
    const res = await rota.executar(c, {
      corpo,
      consulta,
      params: opcoes.params ?? {},
      cabecalhos: {},
      arquivos: {},
    });
    return { res, auditorias };
  };

  return { repo, chamar };
}

describe('P2 (RN-CORE-60): rotas /v1/core/perfis-acesso', () => {
  it('lista os 8 perfis padrão em ordem alfabética pt-BR e bloqueia perfil sem core.usuario.gerir', async () => {
    const { chamar } = criarAmbiente();
    const { res } = await chamar('GET', '/perfis-acesso', { consulta: { situacao: 'ativos' } });
    const itens = (res.corpo as { itens: { codigo: string; origem: string }[] }).itens;
    expect(itens).toHaveLength(8);
    expect(itens.map((x) => x.codigo)).toEqual([
      'administrador',
      'administrativo',
      'faturista',
      'fiscal',
      'gerente',
      'leitura',
      'supervisor',
      'vendedor',
    ]);

    await expect(chamar('GET', '/perfis-acesso', { perfil: 'vendedor' })).rejects.toMatchObject({ status: 403 });
  });

  it('cria perfil personalizado, edita matriz, alterna situação e exclui quando sem usuários', async () => {
    const { chamar } = criarAmbiente();
    const matriz = structuredClone(MATRIZ_PADRAO_POR_BASE.faturista);
    matriz.precos_credito.editar = true;

    const { res: criadoRes, auditorias: audCriar } = await chamar('POST', '/perfis-acesso', {
      corpo: { nome: 'Faturista Sênior', base_perfil: 'faturista', permissoes: matriz },
    });
    expect(criadoRes.status).toBe(201);
    const criado = criadoRes.corpo as { id: string; origem: string; ativo: boolean; permissoes: typeof matriz };
    expect(criado.origem).toBe('personalizado');
    expect(criado.ativo).toBe(true);
    expect(criado.permissoes.precos_credito).toEqual({ ver: true, criar: false, editar: true, inativar: false });
    expect(audCriar).toHaveLength(1);

    // Duplicidade de nome retorna 409
    await expect(
      chamar('POST', '/perfis-acesso', {
        corpo: { nome: 'faturista sênior', base_perfil: 'faturista', permissoes: matriz },
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Inativar e listar inativos
    const { res: inat } = await chamar('PATCH', '/perfis-acesso/:id/situacao', {
      params: { id: criado.id },
      corpo: { ativo: false },
    });
    expect((inat.corpo as { ativo: boolean }).ativo).toBe(false);

    const { res: soInativos } = await chamar('GET', '/perfis-acesso', { consulta: { situacao: 'inativos' } });
    expect((soInativos.corpo as { itens: { id: string }[] }).itens.map((x) => x.id)).toEqual([criado.id]);

    // Excluir personalizado sem usuários
    const { res: del } = await chamar('DELETE', '/perfis-acesso/:id', { params: { id: criado.id } });
    expect(del.corpo).toEqual({ id: criado.id, excluido: true });
  });

  it('RN-CORE-60: marca perfil padrão editado como personalizado e bloqueia redução/inativação/exclusão do Administrador', async () => {
    const { repo, chamar } = criarAmbiente();
    const admin = repo.perfisAcessoLinhas.find((p) => p.codigo === 'administrador')!;
    const fat = repo.perfisAcessoLinhas.find((p) => p.codigo === 'faturista')!;

    // Editar Faturista → origem passa a 'personalizado' e auditoria grava escopo e permissoes
    const matrizFat = structuredClone(MATRIZ_PADRAO_POR_BASE.faturista);
    matrizFat.pedidos.inativar = true;
    const { res: editFat, auditorias: audEdit } = await chamar('PUT', '/perfis-acesso/:id', {
      params: { id: fat.id },
      corpo: { nome: 'Faturista', base_perfil: 'faturista', escopo: 'Faturamento ampliado', permissoes: matrizFat },
    });
    expect((editFat.corpo as { origem: string }).origem).toBe('personalizado');
    expect(audEdit[0]).toMatchObject({
      acao: 'core.perfil_acesso.alterado',
      antes: { escopo: 'Cadastros, pedidos e emissão de NF-e' },
      depois: { escopo: 'Faturamento ampliado', permissoes: matrizFat },
    });

    // Perfil personalizado com usuário vinculado via perfil_acesso_id → DELETE retorna 409
    const { res: pNovoRes } = await chamar('POST', '/perfis-acesso', {
      corpo: { nome: 'Com Usuário', base_perfil: 'faturista', permissoes: MATRIZ_PADRAO_POR_BASE.faturista },
    });
    const pNovo = pNovoRes.corpo as { id: string };
    repo.usuarios.push({
      id: '00000000-0000-4000-8000-000000000099',
      nome: 'Usuário Vinculado',
      email: 'vinc@empresa.teste',
      perfil: 'faturista',
      perfil_acesso_id: pNovo.id,
      filial_ids: [],
      ativo: true,
      external_id: null,
      ultimo_acesso_em: null,
      updated_at: AGORA,
      senha_hash: '$argon2id$x',
    });
    await expect(chamar('DELETE', '/perfis-acesso/:id', { params: { id: pNovo.id } })).rejects.toMatchObject({ status: 409 });

    // Administrador não pode ser inativado, nem excluído, nem ter permissões reduzidas
    await expect(
      chamar('PATCH', '/perfis-acesso/:id/situacao', { params: { id: admin.id }, corpo: { ativo: false } }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(chamar('DELETE', '/perfis-acesso/:id', { params: { id: admin.id } })).rejects.toMatchObject({ status: 422 });

    const matrizReduzida = structuredClone(MATRIZ_PADRAO_POR_BASE.administrador);
    matrizReduzida.fiscal.editar = false;
    await expect(
      chamar('PUT', '/perfis-acesso/:id', {
        params: { id: admin.id },
        corpo: { nome: 'Administrador', base_perfil: 'administrador', permissoes: matrizReduzida },
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('valida UUID inválido', async () => {
    const { chamar } = criarAmbiente();
    await expect(chamar('DELETE', '/perfis-acesso/:id', { params: { id: 'invalido' } })).rejects.toMatchObject({
      status: erros.validacao({ id: 'x' }).status,
    });
  });
});
