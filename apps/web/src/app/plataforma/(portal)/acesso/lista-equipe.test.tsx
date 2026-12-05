import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/plataforma/acesso', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { permissoesEquipe, type UsuarioEquipe } from '@/lib/config/acesso';
import { ListaEquipe } from './lista-equipe';

const base = { id: '11111111-1111-4111-8111-111111111111', nome: 'Ricardo Alves', email: 'ricardo@example.com', situacao: 'ativo', ultimo_acesso_em: '2026-11-28T14:05:00.000Z' } as const;
const ANA = '55555555-5555-4555-8555-555555555555';
const equipe: UsuarioEquipe[] = [
  { ...base, perfil: 'superadmin' },
  { ...base, id: ANA, nome: 'Ana Souza', email: 'ana@example.com', perfil: 'administrador' },
  { ...base, id: '22222222-2222-4222-8222-222222222222', nome: 'Bruno Lima', email: 'bruno@example.com', situacao: 'troca_de_senha', ultimo_acesso_em: null, perfil: 'consulta_equipe' },
  { ...base, id: '33333333-3333-4333-8333-333333333333', nome: 'Carla Dias', email: 'carla@example.com', situacao: 'bloqueado', perfil: 'consulta_equipe' },
  { ...base, id: '44444444-4444-4444-8444-444444444444', nome: 'Davi Reis', email: 'davi@example.com', situacao: 'inativo', perfil: 'consulta_equipe' },
];
const colunas = (h: string) => [...h.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);
const comoAdmin = { ator: { id: ANA, perfil: 'administrador' as const }, permissoes: permissoesEquipe('administrador') };
const comoMaster = { ator: { id: base.id, perfil: 'superadmin' as const }, permissoes: permissoesEquipe('superadmin') };

describe('Plataforma > Usuários para o Master (T-0165)', () => {
  const h = renderToStaticMarkup(<ListaEquipe usuarios={equipe} {...comoMaster} />);
  it('colunas Nome, E-mail, Perfil, Situação e a de Ações (cabeçalho só para o leitor de tela); sem contagem e sem busca; tabela na largura toda', () => {
    expect(colunas(h)).toEqual(['Nome', 'E-mail', 'Perfil', 'Situação', 'Ações']);
    expect(h).toContain('<h1>Usuários</h1>');
    expect(h).not.toMatch(/type="search"|contagem/);
    expect(h).toContain('cartao-tabela');
    expect(h).toContain('cabeca-acoes-so-leitor');
    expect(h).toContain('>Master<');
    expect(h).toContain('>Administrador<');
    expect(h).toContain('>Analista<');
    expect(h).not.toMatch(/Administrador da plataforma|Consulta de equipe/);
  });
  it('em 390 px o perfil e a situação descem para baixo do nome (o mesmo texto da linha, escondido na tela larga)', () => {
    expect(h).toMatch(/Ana Souza<small class="equipe-sub">Administrador <span class="situacao-ativa-texto">Ativo<\/span><\/small>/);
  });
  it('a linha do Master mostra "Somente leitura", sem Editar nem Ações', () => {
    const linhaMaster = h.slice(h.indexOf('Ricardo Alves'), h.indexOf('Ana Souza'));
    expect(linhaMaster).toContain('<span class="leitura">Somente leitura</span>');
    expect(linhaMaster).not.toMatch(/<button/);
  });
  it('"+ Novo" abre a janela e fica na barra do rodapé, abaixo da tabela; o nome é texto simples', () => {
    expect(h).not.toMatch(/<a [^>]*href="\/plataforma\/acesso\/11111111/);
    expect(h).toMatch(/class="barra-acoes barra-rodape-lista"><a class="mx-botao" href="\/plataforma\/acesso\?novo=1">\+ Novo<\/a><\/div>/);
    expect(h.indexOf('+ Novo')).toBeGreaterThan(h.indexOf('</table>'));
  });
  it('cada linha com permissão traz o "Ações ▾" único (Editar dentro do menu, T-0173); nenhum botão solto', () => {
    expect(h).not.toContain('>Editar</button>');
    expect(h.match(/aria-haspopup="menu"/g)).toHaveLength(4);
    expect(h).toContain('aria-label="Ações de Ana Souza"');
    expect(h.match(/<button/g)).toHaveLength(4);
  });
  it('selo só na exceção (SYS-07); Ativo em texto limpo e sem coluna de último acesso', () => {
    expect(h).toContain('<span class="situacao-ativa-texto">Ativo</span>');
    expect(h).not.toContain('selo-ativo');
    expect(h).toContain('<span class="selo selo-aviso">Troca de senha pendente</span>');
    expect(h).toContain('<span class="selo selo-erro">Bloqueado</span>');
    expect(h).toContain('<span class="selo selo-inativo">Inativo</span>');
    expect(h).not.toMatch(/Último acesso|28\/11\/2026/);
  });
});

describe('Plataforma > Usuários para o Administrador: a própria conta é só leitura (hierarquia, RN-CORE-54)', () => {
  const h = renderToStaticMarkup(<ListaEquipe usuarios={equipe} {...comoAdmin} />);
  it('Master e a própria conta em "Somente leitura"; os Analistas com Ações ▾', () => {
    expect(h.match(/Somente leitura/g)).toHaveLength(2);
    expect(h.match(/aria-haspopup="menu"/g)).toHaveLength(3);
  });
});

describe('Plataforma > Usuários para o Analista (só leitura)', () => {
  const h = renderToStaticMarkup(<ListaEquipe usuarios={equipe} ator={{ id: ANA, perfil: 'consulta_equipe' }} permissoes={permissoesEquipe('consulta_equipe')} />);
  it('Nome, E-mail, Perfil e Situação, sem coluna Ações, sem botão, sem link e sem "+ Novo"', () => {
    expect(colunas(h)).toEqual(['Nome', 'E-mail', 'Perfil', 'Situação']);
    expect(h).not.toMatch(/<button|<a |\+ Novo|barra-acoes|Somente leitura/);
    expect(h).toContain('Ana Souza');
  });
  it('a API não manda o perfil ao Analista: sem coluna Perfil e sem travessão no 390 px', () => {
    const semPerfil = renderToStaticMarkup(
      <ListaEquipe usuarios={equipe.map(({ perfil: _p, ...r }) => r)} ator={{ id: ANA, perfil: 'consulta_equipe' }} permissoes={permissoesEquipe('consulta_equipe')} />,
    );
    expect(colunas(semPerfil)).toEqual(['Nome', 'E-mail', 'Situação']);
    expect(semPerfil).toMatch(/Ana Souza<small class="equipe-sub"><span class="situacao-ativa-texto">Ativo<\/span>/);
  });
  it('estado vazio: só a frase, sem ação', () => {
    const v = renderToStaticMarkup(<ListaEquipe usuarios={[]} ator={{ id: ANA, perfil: 'consulta_equipe' }} permissoes={permissoesEquipe('consulta_equipe')} />);
    expect(v).toContain('Nenhum usuário encontrado.');
    expect(v).not.toMatch(/<button|<a |em breve/);
  });
});
