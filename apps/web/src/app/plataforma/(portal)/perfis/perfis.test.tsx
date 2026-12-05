import { MATRIZ_PADRAO_PLATAFORMA, paresTravadosPlataforma, type PerfilPlataformaMatriz } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ perfil: 'superadmin' as string, redirecionou: [] as string[] }));
vi.mock('next/navigation', () => ({
  redirect: (d: string) => {
    estado.redirecionou.push(d);
    throw new Error(`REDIRECT ${d}`);
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/plataforma/perfis',
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'tok' }), delete: vi.fn() }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const analista: PerfilPlataformaMatriz = { perfil: 'consulta_equipe', permissoes: structuredClone(MATRIZ_PADRAO_PLATAFORMA.consulta_equipe), travados: paresTravadosPlataforma('consulta_equipe') };
const admin: PerfilPlataformaMatriz = { perfil: 'administrador', permissoes: structuredClone(MATRIZ_PADRAO_PLATAFORMA.administrador), travados: [] };
vi.mock('@/lib/config/api', () => ({
  euPlataforma: async () => ({ superadmin: { id: '1', nome: 'Op', perfil: estado.perfil } }),
  lerPerfis: async () => ({ perfis: [admin, analista] }),
  listarEquipe: async () => ({ usuarios: [{ id: 'a', nome: 'A', situacao: 'ativo', perfil: 'superadmin', ultimo_acesso_em: null }, { id: 'b', nome: 'B', situacao: 'ativo', perfil: 'consulta_equipe', ultimo_acesso_em: null }, { id: 'c', nome: 'C', situacao: 'ativo', perfil: 'consulta_equipe', ultimo_acesso_em: null }] }),
}));
vi.mock('@/components/descritor/janela-cadastro', () => ({
  JanelaCadastro: ({ titulo, children }: { titulo: string; children: unknown }) => <div data-janela={titulo}>{children as never}</div>,
  useJanela: () => null,
}));

import Perfis from './page';
import { JanelaPerfil } from './janela-perfil';

const abrir = async (sp: Record<string, string>) => renderToStaticMarkup((await Perfis({ searchParams: Promise.resolve(sp) })) as never);
afterEach(() => { estado.redirecionou.length = 0; });
beforeEach(() => { estado.perfil = 'superadmin'; });

describe('Plataforma > Perfis (T-0165)', () => {
  it('lista: Nome, Descrição, Usuários e a coluna de ações (cabeçalho só para o leitor); Master em "Somente leitura"; sem "+ Novo"', async () => {
    const h = await abrir({});
    expect([...h.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1])).toEqual(['Nome', 'Descrição', 'Usuários', 'Ações']);
    expect(h).toContain('<h1>Perfis</h1>');
    expect(h.match(/Somente leitura/g)).toHaveLength(1);
    expect(h.match(/aria-haspopup="menu"/g)).toHaveLength(2);
    expect(h).not.toContain('+ Novo');
    expect(h).not.toContain('>Editar</button>');
    expect(h).toMatch(/Analista<small[^>]*>[^<]*<\/small><\/td><td[^>]*>[^<]*<\/td><td[^>]*>2<\/td>/); // 2 analistas
  });
  it('?editar=<perfil> abre a janela "Editar perfil: Analista"; perfil desconhecido ou Master: só a lista', async () => {
    expect(await abrir({ editar: 'consulta_equipe' })).toContain('data-janela="Editar perfil: Analista"');
    expect(await abrir({ editar: 'administrador' })).toContain('data-janela="Editar perfil: Administrador"');
    for (const e of ['superadmin', 'x']) expect(await abrir({ editar: e })).not.toContain('data-janela');
  });
  it('só o Master: Administrador e Analista voltam a Usuários', async () => {
    for (const p of ['administrador', 'consulta_equipe']) {
      estado.perfil = p;
      await expect(abrir({})).rejects.toThrow('REDIRECT /plataforma/acesso');
    }
  });
});

describe('janela da matriz (T-0165)', () => {
  const h = renderToStaticMarkup(<JanelaPerfil perfil={analista} />);
  it('assunto × verbo, em ordem alfabética, com "—", os pares fixos desabilitados e os selos "Só o Master" e "Fixo"', () => {
    expect([...h.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((m) => m[1])).toEqual(['Assunto', 'Ver', 'Criar', 'Editar', 'Inativar']);
    expect([...h.matchAll(/<th scope="row">([^<]*)</g)].map((m) => m[1])).toEqual(['Auditoria', 'Empresas', 'Integração', 'Notificações', 'Perfis', 'Usuários da plataforma', 'Usuários dos clientes']);
    expect(h.match(/nao-se-aplica/g)).toHaveLength(6); // 3 de Auditoria + 2 de Integração + 1 de Notificações (Inativar; Criar = publicar tem caixa)
    expect(h).toContain('<span class="selo-matriz">Só o Master</span>');
    expect(h).toContain('Exclusivo do perfil Master');
    expect(h).toContain('<span class="selo-matriz">Fixo</span>');
    expect(h.match(/ disabled=""/g)).toHaveLength(4); // Usuários da plataforma (4); Perfis exibe texto fixo sem checkboxes travados
    expect(h.match(/checked=""/g)).toHaveLength(9); // ver de Auditoria, Empresas, Integração, Notificações e Usuários da plataforma + os 4 de Usuários dos clientes
  });
  it('uma barra só no rodapé: Salvar e Cancelar; sem texto explicativo', () => {
    const rodape = h.slice(h.indexOf('class="rodape-pagina"'));
    expect([...rodape.matchAll(/<(?:a|button)[^>]*>([^<]*)<\/(?:a|button)>/g)].map((m) => m[1])).toEqual(['Salvar', 'Cancelar']);
    expect(h).not.toMatch(/<p(?![^>]*class="erro)/);
  });
  it('o Administrador tem tudo marcado, menos Perfis', () => {
    const a = renderToStaticMarkup(<JanelaPerfil perfil={admin} />);
    expect(a.match(/checked=""/g)).toHaveLength(18); // Auditoria 1, Empresas 4, Integração 2, Notificações 3 (ver, criar = publicar, editar), Usuários da plataforma 4, dos clientes 4
  });
});
