import { describe, expect, it, vi } from 'vitest';
import { EVENTO_EMPRESA } from '@macuxierp/core/contracts';
import type { EnvelopeEvento, Transacao } from '@macuxierp/platform-sdk';
import { criarConsumidorEmpresaAlterada } from './consumidor-empresa-alterada';
import type { Repositorios } from './portas';

const TENANT = '11111111-1111-4111-8111-111111111111';
const FILIAL_ID = '22222222-2222-4222-8222-222222222222';
const tx = {} as Transacao;

function montar(filialAtual: { id: string; inativo: boolean; razao_social: string; ie: string | null } | null) {
  let estado = filialAtual
    ? {
        ...filialAtual,
        external_id: 'FIL-1',
        cnpj: '45723174000110',
        nome_fantasia: 'Matriz',
        padrao: true,
        crt: '1',
        endereco: { uf: 'AM', municipio_ibge: '1302603', cep: '69000000', logradouro: 'Rua A', numero: '1', bairro: 'Centro', complemento: null },
        regime_pis_cofins: null,
        updated_at: new Date('2026-12-06T12:00:00Z'),
      }
    : null;
  const atualizacoes: Array<Record<string, unknown>> = [];
  const publicados: Array<{ nome: string; payload: unknown }> = [];
  const auditorias: Array<Record<string, unknown>> = [];

  const repos = {
    filiais: {
      padrao: async () => estado,
      atualizar: async (_id: string, patch: Record<string, unknown>) => {
        atualizacoes.push(patch);
        if (!estado) return null;
        estado = { ...estado, ...patch };
        return estado;
      },
    },
    oficiais: {
      nomesMunicipios: async () => new Map([['1302603', 'Manaus']]),
    },
  } as unknown as Repositorios;

  const consumidor = criarConsumidorEmpresaAlterada({
    repositorios: () => repos,
    outbox: {
      gravar: async (_tx, ev) => {
        publicados.push({ nome: ev.nome, payload: ev.payload });
        return publicados.length;
      },
    },
    auditoria: {
      inserir: async (_tx, reg) => {
        auditorias.push(reg as unknown as Record<string, unknown>);
      },
    },
    agora: () => new Date('2026-12-06T12:00:00Z'),
    log: { warn: vi.fn() },
  });

  const disparar = (payload: unknown) =>
    consumidor.tratar(
      {
        id: '33333333-3333-4333-8333-333333333333',
        nome: EVENTO_EMPRESA,
        tenant_id: TENANT,
        agregado_id: TENANT,
        versao: 1,
        ocorrido_em: '2026-12-06T12:00:00.000Z',
        ator: 'sistema',
        request_id: 'req-t0113',
        payload,
      } as EnvelopeEvento,
      tx,
    );

  return { consumidor, disparar, atualizacoes, publicados, auditorias };
}

describe('T-0113 [A]: propagação de Razão Social e IE de core.empresa para a filial padrão', () => {
  const payloadBase = {
    id: TENANT,
    razao_social: 'EMPRESA ATUALIZADA LTDA',
    nome_fantasia: 'ATUALIZADA',
    cnpj: '45723174000110',
    ie: '041234561',
    updated_at: '2026-12-06T12:00:00.000Z',
    fuso: 'America/Manaus',
  };

  it('atualiza razao_social e ie na filial padrão viva, audita e publica cadastros.filial.alterada@1', async () => {
    const t = montar({ id: FILIAL_ID, inativo: false, razao_social: 'ANTIGA LTDA', ie: 'ISENTO' });
    await t.disparar(payloadBase);
    expect(t.atualizacoes).toEqual([{ razao_social: 'EMPRESA ATUALIZADA LTDA', ie: '041234561' }]);
    expect(t.auditorias).toHaveLength(1);
    expect(t.publicados.map((p) => p.nome)).toEqual(['cadastros.filial.alterada@1']);
  });

  it('é idempotente: quando razao_social e ie já coincidem, não grava nem republica', async () => {
    const t = montar({ id: FILIAL_ID, inativo: false, razao_social: 'EMPRESA ATUALIZADA LTDA', ie: '041234561' });
    await t.disparar(payloadBase);
    expect(t.atualizacoes).toEqual([]);
    expect(t.publicados).toEqual([]);
  });

  it('ignora sem erro quando não há filial padrão viva', async () => {
    const t = montar(null);
    await t.disparar(payloadBase);
    expect(t.atualizacoes).toEqual([]);
    expect(t.publicados).toEqual([]);
  });
});
