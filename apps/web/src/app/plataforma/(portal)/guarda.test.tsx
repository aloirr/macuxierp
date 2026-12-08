import { CODIGO_TROCAR_SENHA, MATRIZ_PADRAO_PLATAFORMA } from '@macuxierp/platform-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ jar: {} as Record<string, string>, eu: undefined as unknown, falha: undefined as unknown }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (n: string) => (estado.jar[n] ? { value: estado.jar[n] } : undefined), delete: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  redirect: (d: string) => {
    throw new Error(`REDIRECT ${d}`);
  },
}));
const bko = vi.hoisted(() => ({ eu: { usuario: { email: 'a@macuxi.com' }, empresa: { slug: 'macuxifdv' }, acesso_config: true } as Record<string, unknown> }));
vi.mock('@/lib/sessao', () => ({
  contexto: async () => ({ eu: bko.eu }),
  temSessaoBko: async () => Boolean(estado.jar.mx_acesso || estado.jar.mx_refresh),
  temRefreshBko: async () => Boolean(estado.jar.mx_refresh),
}));
vi.mock('@/lib/config/api', () => ({
  euPlataforma: async () => {
    if (estado.falha) throw estado.falha;
    return estado.eu;
  },
  sairPlataforma: vi.fn(),
  listarEquipe: async () => ({ usuarios: [] }),
  auditoriaEquipe: async () => ({ eventos: [] }),
}));

import { ConfigNaoAutenticado, ConfigSemPermissao, ErroPlataforma } from '@/lib/config/erros';
import CascaPlataforma from './layout';

const EU = { superadmin: { id: '1', nome: 'Operação' }, deve_trocar_senha: false, sessao_expira_em: '2026-11-23T20:00:00.000Z' };
const abrir = () => CascaPlataforma({ children: null });

beforeEach(() => {
  estado.jar = {};
  estado.eu = EU;
  estado.falha = undefined;
  bko.eu = { usuario: { email: 'a@macuxi.com' }, empresa: { slug: 'macuxifdv' }, acesso_config: true };
});

describe('guarda do grupo /config (layout)', () => {
  it('sem sessão nenhuma: redireciona ao login (caminho relativo)', async () => {
    await expect(abrir()).rejects.toThrow('REDIRECT /');
  });
  it('usuário comum do BKO (sem mx_config) tentando acessar /plataforma/*: bloqueia com AcessoIndisponivel sem derrubar sessão BKO', async () => {
    estado.jar = { mx_acesso: 'a', mx_refresh: 'r' };
    const { renderToStaticMarkup } = await import('react-dom/server');
    const h = renderToStaticMarkup((await abrir()) as never);
    expect(h).toContain('Acesso indisponível');
    expect(h).not.toMatch(/<nav|Usuários|Empresas/);
  });
  it('token recusado pela API (401): limpa o cookie pela rota de encerramento', async () => {
    estado.jar = { mx_config: 'velho' };
    estado.falha = new ConfigNaoAutenticado();
    await expect(abrir()).rejects.toThrow('REDIRECT /plataforma/sessao/encerrar');
  });
  it('token do portal vencido com a sessão do BKO viva: a casca abre com o aviso "Entrar de novo" (POST), sem redirecionar (T-0159)', async () => {
    estado.jar = { mx_config: 'velho', mx_refresh: 'r' };
    estado.falha = new ConfigNaoAutenticado();
    const el = (await abrir()) as { type: unknown; props: { children: { type: { name: string } } } };
    expect(el.props.children.type.name).toBe('SessaoVencida');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { VisaoSessaoVencida } = await import('./sessao-vencida');
    const h = renderToStaticMarkup(<VisaoSessaoVencida acao={() => undefined} />);
    expect(h).toContain('Entrar de novo');
    expect(h).toContain('type="submit"');
    expect(h).toContain('name="destino" value="empresas"');
  });
  it('e-mail do portal diferente do da sessão do BKO (normalizado): encerra o portal (§2-A.1 do ADR 0012)', async () => {
    estado.jar = { mx_config: 'tok', mx_refresh: 'r' };
    estado.eu = { ...EU, superadmin: { ...EU.superadmin, email: 'outra@macuxi.com' } };
    await expect(abrir()).rejects.toThrow('REDIRECT /plataforma/sessao/encerrar');
    estado.eu = { ...EU, superadmin: { ...EU.superadmin, email: ' A@Macuxi.com ' } };
    await expect(abrir()).resolves.toBeTruthy();
  });
  it('usuário do BKO sem acesso_config: encerra o portal (vale a permissão mais restrita)', async () => {
    estado.jar = { mx_config: 'tok', mx_refresh: 'r' };
    bko.eu = { usuario: { email: 'a@macuxi.com' }, empresa: { slug: 'macuxifdv' } };
    await expect(abrir()).rejects.toThrow('REDIRECT /plataforma/sessao/encerrar');
  });
  it('usuário de cliente (empresa que não é a da equipe) com acesso_config e mx_config: encerra o portal (§2-B.2)', async () => {
    estado.jar = { mx_config: 'tok', mx_refresh: 'r' };
    bko.eu = { usuario: { email: 'a@macuxi.com' }, empresa: { slug: 'acme' }, acesso_config: true };
    await expect(abrir()).rejects.toThrow('REDIRECT /plataforma/sessao/encerrar');
  });
  it('senha provisória do operador ainda não trocada: só a tela de troca', async () => {
    estado.jar = { mx_config: 'tok' };
    estado.eu = { ...EU, deve_trocar_senha: true };
    await expect(abrir()).rejects.toThrow('REDIRECT /plataforma/senha');
    estado.eu = EU;
    estado.falha = new ErroPlataforma(403, CODIGO_TROCAR_SENHA);
    await expect(abrir()).rejects.toThrow('REDIRECT /plataforma/senha');
  });
  it('Superadmin unificado (mx_config sem mx_refresh, mesmo com mx_acesso efêmero de empresa cliente): abre a Casca única com operador', async () => {
    estado.jar = { mx_config: 'tok', mx_acesso: 'efemero' };
    bko.eu = undefined as never; // `contexto()` não é chamado na guarda quando não há mx_refresh
    const el = (await abrir()) as { props: { plataforma: { operador?: { nome: string; fotoDataUrl?: string | null } } } };
    expect(el.props.plataforma.operador).toEqual({ nome: 'Operação', fotoDataUrl: null });
  });
  it('SEM sessão do BKO e token recusado (401): encerra o portal', async () => {
    estado.jar = { mx_config: 'velho' };
    estado.falha = new ConfigNaoAutenticado();
    await expect(abrir()).rejects.toThrow('REDIRECT /plataforma/sessao/encerrar');
  });
  it('COM sessão do BKO própria (mx_refresh): casca do BKO, sem operador de plataforma', async () => {
    estado.jar = { mx_config: 'tok', mx_refresh: 'r' };
    const el = (await abrir()) as { props: { plataforma: { operador?: unknown } } };
    expect(el.props.plataforma.operador).toBeUndefined();
  });
  it('com sessão válida abre o portal', async () => {
    estado.jar = { mx_config: 'tok' };
    await expect(abrir()).resolves.toBeTruthy();
  });
  it('identidade sem vínculo de plataforma (403): "Acesso indisponível", sem menu nem lista (T-0140-B)', async () => {
    estado.jar = { mx_config: 'tok' };
    estado.falha = new ConfigSemPermissao();
    const { renderToStaticMarkup } = await import('react-dom/server');
    const h = renderToStaticMarkup((await abrir()) as never);
    expect(h).toContain('Acesso indisponível');
    expect(h).toContain('Use uma conta da equipe Macuxi ERP para acessar a Plataforma.');
    expect(h).not.toMatch(/<nav|Usuários|Empresas/);
  });
});

describe('páginas do portal têm guarda própria', () => {
  it('criar empresa sem sessão: redireciona ao login, sem depender do layout', async () => {
    const { default: NovaEmpresa } = await import('./empresas/nova/page');
    await expect(NovaEmpresa()).rejects.toThrow('REDIRECT /');
    estado.jar = { mx_config: 'tok' };
    await expect(NovaEmpresa()).rejects.toThrow('REDIRECT /plataforma?novo=1');
  });
  it('a Consulta de equipe (sem plataforma.empresas) não abre Empresas nem criar empresa: vai ao Acesso', async () => {
    estado.jar = { mx_config: 'tok' };
    estado.eu = { ...EU, superadmin: { ...EU.superadmin, perfil: 'consulta_equipe' }, permissoes: ['plataforma.acesso'] };
    const { default: NovaEmpresa } = await import('./empresas/nova/page');
    await expect(NovaEmpresa()).rejects.toThrow('REDIRECT /plataforma/acesso');
    const { default: Empresas } = await import('./page');
    await expect(Empresas({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT /plataforma/acesso');
  });
  it('Auditoria só abre com o "ver" de Auditoria na matriz; os endereços antigos de Novo e Editar usuário levam à lista com a janela', async () => {
    estado.jar = { mx_config: 'tok' };
    const semAuditoria = { ...MATRIZ_PADRAO_PLATAFORMA.consulta_equipe, auditoria: { ver: false, criar: false, editar: false, inativar: false } };
    estado.eu = { ...EU, superadmin: { ...EU.superadmin, perfil: 'consulta_equipe' }, permissoes: ['plataforma.acesso'], matriz: semAuditoria };
    const { default: Novo } = await import('./acesso/novo/page');
    expect(() => Novo()).toThrow('REDIRECT /plataforma/acesso?novo=1'); // T-0159: abre a janela sobre a lista, que confere o perfil
    const { default: Auditoria } = await import('./acesso/auditoria/page');
    await expect(Auditoria()).rejects.toThrow('REDIRECT /plataforma/acesso');
    const { default: Editar } = await import('./acesso/[id]/page');
    await expect(Editar({ params: Promise.resolve({ id: '11111111-1111-4111-8111-111111111111' }) })).rejects.toThrow('REDIRECT /plataforma/acesso?editar=11111111-1111-4111-8111-111111111111');
  });
});
