import { describe, expect, it } from 'vitest';
import {
  avaliarTrocaDePerfilComCarteira, avaliarSaidaDoVendedorComCarteira, escopoDeLeitura, veClienteSemVendedor, movimentoDaTroca, planejarMovimentoCarteira, podeMexerNaCarteira, planejarTransferencia, vendedorExternoFdv, vincularVendedorFdv,
} from './carteira';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const C2 = '00000000-0000-4000-8000-0000000000c2';

describe('carteira', () => {
  it('D7: transfere a carteira inteira quando não há lista', () => {
    expect(planejarTransferencia({ de: A, para: B, cliente_ids: undefined, carteira_de: [C1, C2] })).toEqual({ ok: true, cliente_ids: [C1, C2] });
  });
  it('D7: transfere só os clientes pedidos, se estiverem na carteira de origem', () => {
    expect(planejarTransferencia({ de: A, para: B, cliente_ids: [C2], carteira_de: [C1, C2] })).toEqual({ ok: true, cliente_ids: [C2] });
    const r = planejarTransferencia({ de: A, para: B, cliente_ids: [C1], carteira_de: [C2] });
    expect(r.ok).toBe(false);
  });
  it('D7: origem igual ao destino ou carteira vazia é recusado', () => {
    expect(planejarTransferencia({ de: A, para: A, cliente_ids: undefined, carteira_de: [C1] }).ok).toBe(false);
    expect(planejarTransferencia({ de: A, para: B, cliente_ids: undefined, carteira_de: [] }).ok).toBe(false);
  });
});

describe('carteira do cliente vindo do FDV (T-0105 item 2)', () => {
  const ativo = { inativo: false };
  it('RN-INF-09 (T-0105): sem vendedor indicado o cliente nasce sem carteira e sem recusa; o código é normalizado', () => {
    expect(vendedorExternoFdv(undefined)).toBeNull();
    expect(vendedorExternoFdv('  ')).toBeNull();
    expect(vendedorExternoFdv(' V01 ')).toBe('V01');
    expect(vincularVendedorFdv(null, null, null)).toEqual({ resultado: 'sem_vinculo' });
  });
  it('RN-INF-09 (T-0105): sem a porta do espelho (não consultado) não há vínculo nem recusa', () => {
    expect(vincularVendedorFdv('V01', undefined, null)).toEqual({ resultado: 'sem_vinculo' });
  });
  it('RN-INF-09 (T-0105): vendedor ativo no espelho e no ERP entra na carteira dele', () => {
    expect(vincularVendedorFdv('V01', { vendedor_id: A, ativo: true }, ativo)).toEqual({ resultado: 'vinculo', vendedor_id: A });
  });
  it('RN-INF-09 (T-0105): vendedor inexistente (espelho ou ERP) recusa com vendedor_fdv_nao_encontrado', () => {
    const r = { resultado: 'recusa', codigo: 'vendedor_fdv_nao_encontrado' };
    expect(vincularVendedorFdv('V99', { vendedor_id: null, ativo: false }, null)).toEqual(r);
    expect(vincularVendedorFdv('V99', null, null)).toEqual(r);
    expect(vincularVendedorFdv('V98', { vendedor_id: A, ativo: true }, null)).toEqual(r);
  });
  it('RN-INF-09 (T-0105): vendedor inativo no espelho ou no ERP recusa com vendedor_fdv_inativo', () => {
    const r = { resultado: 'recusa', codigo: 'vendedor_fdv_inativo' };
    expect(vincularVendedorFdv('V02', { vendedor_id: A, ativo: false }, ativo)).toEqual(r);
    expect(vincularVendedorFdv('V03', { vendedor_id: A, ativo: true }, { inativo: true })).toEqual(r);
  });
});

describe('hierarquia da carteira (ADR 0025)', () => {
  const adm = { id: 'u-adm', perfil: 'administrador' };
  const ger = { id: 'u-ger', perfil: 'gerente' };
  const sup = { id: 'u-sup', perfil: 'supervisor' };
  const equipe = new Set([A, B]);
  const fora = '00000000-0000-4000-8000-0000000000ff';

  it('RN-CAD-21: o administrador mexe em qualquer carteira', () => {
    expect(podeMexerNaCarteira(adm, new Set(), A, fora)).toBe(true);
    expect(podeMexerNaCarteira(adm, new Set(), null, fora)).toBe(true);
  });
  it('RN-CAD-21: gerente e supervisor só com origem e destino na própria equipe; fora dela é recusado (403)', () => {
    for (const ator of [ger, sup]) {
      expect(podeMexerNaCarteira(ator, equipe, A, B)).toBe(true);
      expect(podeMexerNaCarteira(ator, equipe, A, fora)).toBe(false);
      expect(podeMexerNaCarteira(ator, equipe, fora, B)).toBe(false);
      expect(podeMexerNaCarteira(ator, equipe, null, B)).toBe(true);
      expect(podeMexerNaCarteira(ator, equipe, A, null)).toBe(true);
      expect(podeMexerNaCarteira(ator, equipe, null, fora)).toBe(false);
    }
  });
  it('RN-CAD-21: os demais perfis não mexem na carteira', () => {
    for (const perfil of ['vendedor', 'faturista', 'fiscal', 'administrativo', 'leitura']) {
      expect(podeMexerNaCarteira({ id: 'x', perfil }, equipe, A, B)).toBe(false);
    }
  });
  it('RN-CORE-47: administrador e perfis sem equipe veem tudo; vendedor, a própria carteira; gerente e supervisor, a equipe', () => {
    for (const perfil of ['administrador', 'faturista', 'fiscal', 'administrativo', 'leitura']) {
      expect(escopoDeLeitura({ id: 'x', perfil })).toBe('tudo');
    }
    expect(escopoDeLeitura({ id: 'x', perfil: 'vendedor' })).toBe('carteira_propria');
    expect(escopoDeLeitura(ger)).toBe('equipe');
    expect(escopoDeLeitura(sup)).toBe('equipe');
  });
  it('RN-CORE-47 (H6): cliente sem vendedor é visível para administrador e gerente; supervisor e vendedor não', () => {
    expect(veClienteSemVendedor({ id: 'x', perfil: 'administrador' })).toBe(true);
    expect(veClienteSemVendedor(ger)).toBe(true);
    expect(veClienteSemVendedor(sup)).toBe(false);
    expect(veClienteSemVendedor({ id: 'x', perfil: 'vendedor' })).toBe(false);
  });
  it('RN-CAD-21: o movimento sai de (de, para): acrescentar, retirar ou transferir; de igual a para é recusado', () => {
    expect(movimentoDaTroca(null, B)).toEqual({ ok: true, movimento: 'acrescentar' });
    expect(movimentoDaTroca(A, null)).toEqual({ ok: true, movimento: 'retirar' });
    expect(movimentoDaTroca(A, B)).toEqual({ ok: true, movimento: 'transferir' });
    expect(movimentoDaTroca(A, A).ok).toBe(false);
    expect(movimentoDaTroca(null, null).ok).toBe(false);
  });
  it('RN-CAD-21: o destino precisa ser usuário de perfil vendedor', () => {
    expect(movimentoDaTroca(A, B, 'vendedor').ok).toBe(true);
    const r = movimentoDaTroca(A, B, 'gerente');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.violacao.rn).toBe('RN-CAD-21');
  });
  it('RN-CAD-21: trocar o perfil de vendedor com carteira é recusado com 422', () => {
    const r = avaliarTrocaDePerfilComCarteira({ perfil_atual: 'vendedor', perfil_novo: 'supervisor', clientes_na_carteira: 3 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.violacao.rn).toBe('RN-CAD-21');
      expect(r.violacao.mensagem).toBe('Transfira a carteira antes de trocar o perfil.');
    }
    expect(avaliarTrocaDePerfilComCarteira({ perfil_atual: 'vendedor', perfil_novo: 'supervisor', clientes_na_carteira: 0 }).ok).toBe(true);
    expect(avaliarTrocaDePerfilComCarteira({ perfil_atual: 'vendedor', perfil_novo: 'vendedor', clientes_na_carteira: 3 }).ok).toBe(true);
    expect(avaliarTrocaDePerfilComCarteira({ perfil_atual: 'gerente', perfil_novo: 'leitura', clientes_na_carteira: 3 }).ok).toBe(true);
  });
});

describe('plano do movimento da carteira (ADR 0025 §5.3.1, RN-CAD-21)', () => {
  const atuais = new Map<string, string | null>([[C1, A], [C2, A], ['c3', B], ['c4', null]]);
  const base = { vendedor: A, carteira: [C1, C2], atuais };
  it('RN-CAD-21: transferir sem lista leva a carteira inteira de origem para o destino', () => {
    expect(planejarMovimentoCarteira({ ...base, movimento: 'transferir', destino: B })).toEqual({
      ok: true, movimento: 'transferir', para: B, itens: [{ cliente_id: C1, de: A }, { cliente_id: C2, de: A }],
    });
  });
  it('RN-CAD-21: transferir cliente que não está na carteira de origem é recusado', () => {
    const r = planejarMovimentoCarteira({ ...base, movimento: 'transferir', destino: B, cliente_ids: ['c3'] });
    expect(r).toMatchObject({ ok: false, violacao: { rn: 'RN-CAD-21', campo: 'cliente_ids' } });
  });
  it('RN-CAD-21: o destino é a própria carteira, ou a carteira de origem está vazia, é recusado', () => {
    expect(planejarMovimentoCarteira({ ...base, movimento: 'transferir', destino: A })).toMatchObject({ ok: false, violacao: { rn: 'RN-CAD-21', campo: 'para' } });
    expect(planejarMovimentoCarteira({ ...base, carteira: [], movimento: 'transferir', destino: B })).toMatchObject({ ok: false, violacao: { rn: 'RN-CAD-21', campo: 'cliente_ids' } });
  });
  it('RN-CAD-21: retirar deixa o cliente sem vendedor; só sai quem está na carteira', () => {
    expect(planejarMovimentoCarteira({ ...base, movimento: 'retirar', cliente_ids: [C2] })).toEqual({
      ok: true, movimento: 'retirar', para: null, itens: [{ cliente_id: C2, de: A }],
    });
    expect(planejarMovimentoCarteira({ ...base, movimento: 'retirar', cliente_ids: ['c4'] }).ok).toBe(false);
  });
  it('RN-CAD-21: acrescentar guarda o vendedor de antes (ou nulo) e ignora quem já é da carteira', () => {
    expect(planejarMovimentoCarteira({ ...base, movimento: 'acrescentar', cliente_ids: ['c3', 'c4', C1, 'c3'] })).toEqual({
      ok: true, movimento: 'acrescentar', para: A, itens: [{ cliente_id: 'c3', de: B }, { cliente_id: 'c4', de: null }],
    });
  });
  it('RN-CAD-21: acrescentar cliente inexistente é recusado', () => {
    expect(planejarMovimentoCarteira({ ...base, movimento: 'acrescentar', cliente_ids: ['nao-existe'] })).toMatchObject({ ok: false, violacao: { rn: 'RN-CAD-21', campo: 'cliente_ids' } });
  });
});

describe('RN-CAD-21: excluir ou inativar vendedor com carteira', () => {
  it('RN-CAD-21: excluir vendedor com clientes na carteira é recusado com a mensagem de exclusão', () => {
    const r = avaliarSaidaDoVendedorComCarteira({ excluido: true, clientes_na_carteira: 2 });
    expect(r).toMatchObject({ ok: false, violacao: { rn: 'RN-CAD-21', campo: 'excluido', mensagem: 'Transfira a carteira antes de excluir o vendedor.' } });
  });
  it('RN-CAD-21: inativar vendedor com clientes na carteira é recusado', () => {
    const r = avaliarSaidaDoVendedorComCarteira({ excluido: false, clientes_na_carteira: 1 });
    expect(r).toMatchObject({ ok: false, violacao: { rn: 'RN-CAD-21', campo: 'ativo', mensagem: 'Transfira a carteira antes de inativar o vendedor.' } });
  });
  it('RN-CAD-21: sem clientes na carteira, excluir e inativar passam', () => {
    expect(avaliarSaidaDoVendedorComCarteira({ excluido: true, clientes_na_carteira: 0 }).ok).toBe(true);
    expect(avaliarSaidaDoVendedorComCarteira({ excluido: false, clientes_na_carteira: 0 }).ok).toBe(true);
  });
});
