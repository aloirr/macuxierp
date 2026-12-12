import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ perfil: 'superadmin' as string }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/plataforma/acesso' }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'tok' }), delete: vi.fn() }) }));
const luana = { id: '22222222-2222-4222-8222-222222222222', nome: 'Luana Exemplo', email: 'luana@example.com', situacao: 'ativo', perfil: 'consulta_equipe', ultimo_acesso_em: null };
vi.mock('@/lib/config/api', () => ({
  euPlataforma: async () => ({ superadmin: { id: '1', nome: 'Op', perfil: estado.perfil } }),
  listarEquipe: async () => ({ usuarios: [luana] }),
}));
vi.mock('@/components/descritor/janela-cadastro', () => ({
  JanelaCadastro: ({ titulo, urlDaLista, children }: { titulo: string; urlDaLista: string; children: unknown }) => <div data-janela={titulo} data-lista={urlDaLista}>{children as never}</div>,
}));
vi.mock('./formulario-equipe', () => ({ FormularioEquipe: ({ usuario }: { usuario?: { nome: string } }) => <span data-form={usuario?.nome ?? 'novo'} /> }));

import Usuarios from './page';

const abrir = async (sp: Record<string, string>) => renderToStaticMarkup((await Usuarios({ searchParams: Promise.resolve(sp) })) as never);

describe('T-0159: Plataforma > Usuários abre o cadastro em janela sobre a lista', () => {
  beforeEach(() => { estado.perfil = 'superadmin'; });
  it('?editar=<id> abre a janela "Editar usuário" com o usuário, e a lista fica por baixo', async () => {
    const h = await abrir({ editar: luana.id });
    expect(h).toContain('data-janela="Editar usuário · Luana Exemplo"');
    expect(h).toContain('data-lista="/plataforma/acesso"');
    expect(h).toContain('data-form="Luana Exemplo"');
    expect(h).toContain('<table');
  });
  it('?novo=1 abre a janela "Novo usuário"', async () => {
    const h = await abrir({ novo: '1' });
    expect(h).toContain('data-janela="Novo usuário"');
    expect(h).toContain('data-form="novo"');
  });
  it('sem alvo, id desconhecido ou inválido: só a lista, sem janela', async () => {
    for (const sp of [{} as Record<string, string>,{ editar: '33333333-3333-4333-8333-333333333333' }, { editar: 'x' }, { novo: '0' }]) expect(await abrir(sp)).not.toContain('data-janela');
  });
  it('a Consulta de equipe não abre a janela pela URL', async () => {
    estado.perfil = 'consulta_equipe';
    expect(await abrir({ editar: luana.id })).not.toContain('data-janela');
    expect(await abrir({ novo: '1' })).not.toContain('data-janela');
  });
});
