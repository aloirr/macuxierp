import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  perfil: 'administrador' as string,
  modulos: [{ id: 'core' }, { id: 'cadastros' }] as { id: string }[],
  acesso: 'token' as string | undefined,
  ler: vi.fn(),
  escrever: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (m.acesso ? { value: m.acesso } : undefined) }) }));
vi.mock('next/navigation', () => ({ redirect: (p: string) => { throw new Error(`REDIRECT ${p}`); } }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), getValidado: (...a: unknown[]) => m.ler(...a), escreverJson: (...a: unknown[]) => m.escrever(...a) }));
vi.mock('@/lib/sessao', async (orig) => ({
  ...(await orig<typeof import('@/lib/sessao')>()),
  contexto: async () => ({ eu: { usuario: { perfil: m.perfil }, modulos: m.modulos }, filial: null }),
}));

import { ApiIndisponivel, NaoAutenticado, SemPermissao } from '@/lib/api';
import { lerClientesDaCarteira, lerClientesParaAcrescentar, lerHistoricoDaCarteira, lerResumoDaCarteira, lerVendedores, mexerNaCarteira } from './acoes';

const U = '11111111-1111-4111-8111-111111111111';
const V = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const pagina = { itens: [], proximo_cursor: null };

beforeEach(() => {
  m.perfil = 'administrador';
  m.modulos = [{ id: 'core' }, { id: 'cadastros' }];
  m.acesso = 'token';
  m.ler.mockReset().mockResolvedValue(pagina);
  m.escrever.mockReset().mockResolvedValue({ ok: true, status: 200, corpo: { lote_id: V, quantidade: 3 } });
});

describe('T-0152 PR 10b: leituras da carteira pelo shell', () => {
  it('a busca de vendedor chama o resumo do core com perfil=vendedor e valida a resposta no contrato', async () => {
    m.ler.mockResolvedValue({ itens: [{ id: U, nome: 'Fulano de Tal', perfil: 'vendedor', acessa_sistema: false, situacao: 'ativo' }], proximo_cursor: null });
    const r = await lerVendedores('ful');
    expect(r.ok && r.dados.itens[0]?.acessa_sistema).toBe(false);
    expect(m.ler.mock.calls[0]?.[0]).toBe('/v1/core/usuarios/resumo?perfil=vendedor&busca=ful&limite=20');
    expect(m.ler.mock.calls[0]?.[3]).toBe('vendedores');
  });

  it('clientes, resumo e histórico usam a rota do usuário vendedor, com o token do cookie', async () => {
    m.ler.mockResolvedValueOnce(pagina).mockResolvedValueOnce({ total: 14, encontrados: 6, bloqueados: 1 }).mockResolvedValueOnce(pagina);
    expect((await lerClientesDaCarteira({ usuario_id: U, busca: 'rio' })).ok).toBe(true);
    expect((await lerResumoDaCarteira({ usuario_id: U, busca: 'rio' })).ok).toBe(true);
    expect((await lerHistoricoDaCarteira({ usuario_id: U })).ok).toBe(true);
    expect(m.ler.mock.calls.map((c) => [c[0], c[2]])).toEqual([[`/v1/cadastros/carteira/${U}?busca=rio&limite=50`, 'token'], [`/v1/cadastros/carteira/${U}/resumo?busca=rio`, 'token'], [`/v1/cadastros/carteira/${U}/historico?limite=20`, 'token']]);
  });

  it('o 403 da API (fora da equipe) chega com a mensagem dela, sem filtro no cliente', async () => {
    m.ler.mockRejectedValue(new SemPermissao('Este vendedor não é da sua equipe.'));
    expect(await lerClientesDaCarteira({ usuario_id: U })).toEqual({ ok: false, mensagem: 'Este vendedor não é da sua equipe.' });
    m.ler.mockRejectedValue(new SemPermissao());
    expect((await lerResumoDaCarteira({ usuario_id: U })).ok).toBe(false);
  });

  it('API fora do ar e sessão vencida viram texto, nunca o erro cru', async () => {
    m.ler.mockRejectedValue(new ApiIndisponivel('x'));
    expect(await lerHistoricoDaCarteira({ usuario_id: U })).toMatchObject({ ok: false, mensagem: expect.stringMatching(/Sem resposta/) });
    m.ler.mockRejectedValue(new NaoAutenticado());
    expect(await lerHistoricoDaCarteira({ usuario_id: U })).toMatchObject({ ok: false, mensagem: expect.stringMatching(/expirou/) });
    m.acesso = undefined;
    expect(await lerVendedores('')).toMatchObject({ ok: false, mensagem: expect.stringMatching(/expirou/) });
  });

  it('id que não é UUID inteiro não chega à API', async () => {
    for (const id of ['', 'abc', `${U}/../x`]) expect((await lerClientesDaCarteira({ usuario_id: id })).ok).toBe(false);
    expect(m.ler).not.toHaveBeenCalled();
  });

  it('sem a licença do cadastros a leitura é recusada antes da API (RN-CORE-02)', async () => {
    m.modulos = [{ id: 'core' }];
    expect(await lerClientesDaCarteira({ usuario_id: U })).toMatchObject({ ok: false });
    expect(m.ler).not.toHaveBeenCalled();
  });

  it('clientes para acrescentar: só busca de 2 letras em diante e o CPF não sobe (LGPD)', async () => {
    expect(await lerClientesParaAcrescentar('a')).toEqual({ ok: true, dados: [] });
    expect(m.ler).not.toHaveBeenCalled();
    m.ler.mockResolvedValue({ itens: [{ id: C, razao_social: 'Mini Box Compensa Ltda', nome_fantasia: 'Mini Box Compensa', tipo_pessoa: 'PF', documento: '12345678901', vendedor_id: null, outro: 'x' }, { id: V, razao_social: 'Bar do Zé Ltda', tipo_pessoa: 'PJ', documento: '12345678000190', vendedor_id: U }], proximo_cursor: null });
    expect(await lerClientesParaAcrescentar('mini')).toEqual({ ok: true, dados: [{ id: C, nome: 'Mini Box Compensa', documento: null, comVendedor: false }, { id: V, nome: 'Bar do Zé Ltda', documento: '12345678000190', comVendedor: true }] });
  });
});

describe('T-0152 PR 10b: transferir, acrescentar e retirar pelo shell', () => {
  const pedido = (movimento: 'transferir' | 'acrescentar' | 'retirar', corpo: unknown) => ({ movimento, usuario_id: U, corpo, idempotencia: 'chave-de-teste-1' });

  it('transferir: POST na rota do vendedor, com Idempotency-Key e a quantidade que a API devolveu', async () => {
    const r = await mexerNaCarteira(pedido('transferir', { para_usuario_id: V, cliente_ids: [C] }));
    expect(r).toMatchObject({ ok: true, quantidade: 3 });
    expect(m.escrever).toHaveBeenCalledWith('POST', `/v1/cadastros/carteira/${U}/transferir`, { para_usuario_id: V, cliente_ids: [C] }, 'token', { idempotencia: 'chave-de-teste-1' });
  });

  it('acrescentar e retirar levam só cliente_ids', async () => {
    await mexerNaCarteira(pedido('acrescentar', { cliente_ids: [C] }));
    await mexerNaCarteira(pedido('retirar', { cliente_ids: [C] }));
    expect(m.escrever.mock.calls.map((c) => [c[1], c[2]])).toEqual([[`/v1/cadastros/carteira/${U}/acrescentar`, { cliente_ids: [C] }], [`/v1/cadastros/carteira/${U}/retirar`, { cliente_ids: [C] }]]);
  });

  it('corpo fora do contrato, movimento desconhecido, id ruim e chave curta não chegam à API', async () => {
    const ruins = [
      pedido('transferir', {}), pedido('retirar', { cliente_ids: [] }), pedido('retirar', { cliente_ids: ['x'] }), pedido('acrescentar', { cliente_ids: [C], extra: 1 }), pedido('retirar', null),
      { ...pedido('retirar', { cliente_ids: [C] }), usuario_id: 'x' },
      { ...pedido('retirar', { cliente_ids: [C] }), idempotencia: 'curta' },
      { ...pedido('retirar', { cliente_ids: [C] }), movimento: 'apagar' as 'retirar' },
    ];
    for (const p of ruins) expect((await mexerNaCarteira(p)).ok, JSON.stringify(p)).toBe(false);
    expect(m.escrever).not.toHaveBeenCalled();
  });

  it('perfil sem cadastros.carteira.transferir e módulo sem licença são recusados antes da API', async () => {
    m.perfil = 'vendedor';
    expect((await mexerNaCarteira(pedido('retirar', { cliente_ids: [C] }))).ok).toBe(false);
    m.perfil = 'gerente';
    m.modulos = [{ id: 'core' }];
    expect((await mexerNaCarteira(pedido('retirar', { cliente_ids: [C] }))).ok).toBe(false);
    expect(m.escrever).not.toHaveBeenCalled();
  });

  it('403 da API (fora da equipe) volta com a mensagem dela e como resposta definitiva (chave nova no próximo corpo)', async () => {
    m.escrever.mockResolvedValue({ ok: false, status: 403, corpo: { mensagem: 'Este vendedor não é da sua equipe.' } });
    expect(await mexerNaCarteira(pedido('retirar', { cliente_ids: [C] }))).toMatchObject({ ok: false, mensagem: 'Este vendedor não é da sua equipe.', definitivo: true });
  });

  it('sem cookie, API fora do ar e sessão vencida na escrita viram texto', async () => {
    m.acesso = undefined;
    expect(await mexerNaCarteira(pedido('retirar', { cliente_ids: [C] }))).toMatchObject({ ok: false, mensagem: expect.stringMatching(/expirou/) });
    m.acesso = 'token';
    m.escrever.mockRejectedValue(new ApiIndisponivel('x'));
    expect(await mexerNaCarteira(pedido('retirar', { cliente_ids: [C] }))).toMatchObject({ ok: false, mensagem: expect.stringMatching(/Sem resposta/) });
    m.escrever.mockRejectedValue(new NaoAutenticado());
    expect(await mexerNaCarteira(pedido('retirar', { cliente_ids: [C] }))).toMatchObject({ ok: false, mensagem: expect.stringMatching(/expirou/) });
  });
});
