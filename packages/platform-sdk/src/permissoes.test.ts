import { describe, expect, it } from 'vitest';
import { MODULOS, PERFIS, PERFIS_V1, ROTULOS_PERFIL, type Perfil } from './modulo';
import { moduloDaAcao, pode, PERMISSOES, type Acao } from './permissoes';

const quem = (acao: Acao) => PERFIS.filter((p) => pode(p, acao));

describe('PERMISSOES (matriz do doc 03, D3)', () => {
  it('RN-CORE-01, RN-CORE-05 e RN-CAD-09: empresa, usuários, licenças, A1, filial, troca do external_id e desativar condições recusadas só o administrador', () => {
    for (const a of ['core.empresa.editar', 'core.usuario.gerir', 'core.licenca.ver', 'core.certificado.gerir', 'cadastros.filial.editar', 'cadastros.external_id.trocar', 'cadastros.condicao_pagamento.desativar_recusadas'] as const) {
      expect(quem(a)).toEqual(['administrador']);
    }
  });

  it('clientes e produtos: administrador, gerente, faturista e administrativo (ADR 0025 §4); preços e crédito: administrador e gerente', () => {
    expect(quem('cadastros.cliente.editar')).toEqual(['administrador', 'gerente', 'faturista', 'administrativo']);
    expect(quem('cadastros.produto.editar')).toEqual(['administrador', 'gerente', 'faturista', 'administrativo']);
    expect(quem('cadastros.estoque.movimentar')).toEqual(['administrador', 'gerente', 'faturista', 'administrativo']);
    expect(quem('cadastros.preco.editar')).toEqual(['administrador', 'gerente']);
    expect(quem('cadastros.cliente.credito')).toEqual(['administrador', 'gerente']);
  });

  it('carga de CSV (T-0026, D8; T-0058): administrador e gerente; o arquivo de filial ainda pede cadastros.filial.editar', () => {
    expect(quem('cadastros.carga.executar')).toEqual(['administrador', 'gerente']);
    expect(pode('gerente', 'cadastros.carga.executar') && !pode('gerente', 'cadastros.filial.editar')).toBe(true);
    for (const p of ['analista_implantacao', 'supervisor', 'faturista', 'fiscal', 'administrativo', 'vendedor', 'leitura'] as const) expect(pode(p, 'cadastros.carga.executar')).toBe(false);
  });

  it('RN-CAD-07: saldo negativo só administrador e gerente', () => {
    expect(quem('cadastros.estoque.negativo')).toEqual(['administrador', 'gerente']);
  });

  it('regras fiscais, aprovar pedido e emitir nota seguem a matriz', () => {
    expect(quem('fiscal.regra.editar')).toEqual(['administrador', 'fiscal']);
    expect(quem('pedido.pedido.aprovar')).toEqual(['administrador', 'gerente']);
    expect(quem('faturamento.nota.emitir')).toEqual(['administrador', 'faturista', 'fiscal']);
  });

  it('pedido manual (T-0013 §4.1, ADR 0025 §4): lançar com administrador, gerente, faturista e administrativo; cancelar com administrador e gerente', () => {
    expect(quem('pedido.pedido.lancar')).toEqual(['administrador', 'gerente', 'faturista', 'administrativo']);
    expect(quem('pedido.pedido.cancelar')).toEqual(['administrador', 'gerente']);
  });

  it('RN-FAT-06: baixar título com administrador, gerente, faturista e administrativo (matriz do doc 03, ADR 0025 §4); supervisor, fiscal, vendedor e leitura não', () => {
    expect(quem('faturamento.titulo.baixar')).toEqual(['administrador', 'gerente', 'faturista', 'administrativo']);
    expect(moduloDaAcao('faturamento.titulo.baixar')).toBe('faturamento');
  });

  it('RN-FAT-04: configurar o faturamento da filial (bandeira "faturamento real com NF-e simulada") só o administrador', () => {
    expect(quem('faturamento.configurar')).toEqual(['administrador']);
    expect(moduloDaAcao('faturamento.configurar')).toBe('faturamento');
  });

  it('RN-CORE-08: trocar ambiente fiscal só o administrador (o recado do Alexandre é conferido no core)', () => {
    expect(quem('core.ambiente.trocar')).toEqual(['administrador']);
  });

  it('"ver tudo" vale para todos os perfis da empresa, menos o analista de implantação (o vendedor é filtrado pela carteira no módulo)', () => {
    for (const a of ['pedido.ver', 'fiscal.ver', 'faturamento.ver', 'core.empresa.ver', 'core.perfil.ver'] as const) {
      expect(quem(a)).toEqual([...PERFIS_V1]);
    }
    expect(quem('cadastros.ver')).toEqual([...PERFIS]);
  });

  it('RN-CORE-09: perfil fora dos 8 da v1 (hoje só o analista de implantação) só tem as ações listadas para ele: comunicados (RN-CORE-50) e consulta dos cadastros (a carga saiu na T-0058); nada herdado de "ver tudo"', () => {
    const V1: readonly Perfil[] = PERFIS_V1;
    const EXPLICITAS: Partial<Record<Perfil, readonly Acao[]>> = {
      analista_implantacao: ['core.notificacao.ver', 'cadastros.ver'],
    };
    const fora = PERFIS.filter((p) => !V1.includes(p));
    expect(fora.length).toBeGreaterThan(0);
    for (const p of fora) {
      const acoes = (Object.keys(PERMISSOES) as Acao[]).filter((a) => pode(p, a));
      expect(EXPLICITAS[p], `perfil ${p} sem lista explícita de ações neste teste`).toBeDefined();
      expect(acoes).toEqual(EXPLICITAS[p]);
    }
  });

  it('RN-CORE-50 (T-0153): ver os comunicados da empresa e marcar como lido vale para todos os perfis, inclusive o analista de implantação', () => {
    expect(quem('core.notificacao.ver')).toEqual([...PERFIS]);
    expect(moduloDaAcao('core.notificacao.ver')).toBe('core');
  });

  it('RN-CAD-21 (ADR 0025 §10, H5): transferir carteira com administrador, gerente e supervisor; o escopo da equipe (RN-CORE-47) é do módulo', () => {
    expect(quem('cadastros.carteira.transferir')).toEqual(['administrador', 'gerente', 'supervisor']);
    for (const p of ['faturista', 'fiscal', 'vendedor', 'administrativo', 'leitura', 'analista_implantacao'] as const) expect(pode(p, 'cadastros.carteira.transferir')).toBe(false);
  });

  it('ADR 0025 §4 (RN-CORE-01, RN-CORE-47): supervisor vê (escopo da equipe no módulo) e transfere carteira na equipe; administrativo vê e opera cadastro, pedido manual e título', () => {
    const acoesDe = (p: Perfil) => (Object.keys(PERMISSOES) as Acao[]).filter((a) => pode(p, a));
    expect(acoesDe('supervisor')).toEqual(['core.empresa.ver', 'core.perfil.ver', 'core.notificacao.ver', 'cadastros.ver', 'cadastros.carteira.transferir', 'pedido.ver', 'fiscal.ver', 'faturamento.ver']);
    expect(acoesDe('administrativo')).toEqual([
      'core.empresa.ver', 'core.perfil.ver', 'core.notificacao.ver', 'cadastros.ver', 'cadastros.cliente.editar', 'cadastros.produto.editar', 'cadastros.estoque.movimentar',
      'pedido.ver', 'pedido.pedido.lancar', 'fiscal.ver', 'faturamento.ver', 'faturamento.titulo.baixar',
    ]);
    expect(ROTULOS_PERFIL.supervisor).toBe('Supervisor');
    expect(ROTULOS_PERFIL.administrativo).toBe('Administrativo');
  });

  it('RN-CORE-01: todo perfil tem rótulo para pessoas', () => {
    for (const p of PERFIS) expect(ROTULOS_PERFIL[p].length).toBeGreaterThan(1);
    expect(ROTULOS_PERFIL.analista_implantacao).toBe('Analista de implantação');
  });

  it('integração FDV (T-0011, T-0056): no BKO ver (administrador, gerente e leitura) e os parâmetros do tenant (ADR 0026); o resto da escrita é do portal (ADR 0013)', () => {
    expect(quem('integracao-fdv.ver')).toEqual(['administrador', 'gerente', 'leitura']);
    expect(Object.keys(PERMISSOES).filter((a) => a.startsWith('integracao-fdv.'))).toEqual(['integracao-fdv.ver', 'integracao-fdv.parametro.gerir']);
  });

  it('parâmetros por seção (ADR 0026, T-0152): uma ação `<módulo>.parametro.gerir` por módulo dono, só o administrador', () => {
    const acoes = ['core.parametro.gerir', 'cadastros.parametro.gerir', 'pedido.parametro.gerir', 'faturamento.parametro.gerir', 'integracao-fdv.parametro.gerir'] as const;
    expect((Object.keys(PERMISSOES) as Acao[]).filter((a) => a.endsWith('.parametro.gerir')).sort()).toEqual([...acoes].sort());
    for (const a of acoes) {
      expect(quem(a), a).toEqual(['administrador']);
      expect(`${moduloDaAcao(a)}.parametro.gerir`).toBe(a);
    }
  });

  it('toda ação começa com um módulo conhecido e só lista perfis da RN-CORE-01', () => {
    for (const [acao, perfis] of Object.entries(PERMISSOES)) {
      expect(MODULOS).toContain(moduloDaAcao(acao as Acao));
      for (const p of perfis) expect(PERFIS).toContain(p as Perfil);
    }
  });
});
