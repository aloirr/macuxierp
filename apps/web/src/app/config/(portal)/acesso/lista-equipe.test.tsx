import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/config/acesso', useRouter: () => ({ push: vi.fn() }) }));

import type { UsuarioEquipe } from '@/lib/config/acesso';
import { ListaEquipe } from './lista-equipe';

const base = { id: '11111111-1111-4111-8111-111111111111', nome: 'Ana Souza', email: 'ana@example.com', situacao: 'ativo', ultimo_acesso_em: '2026-11-28T14:05:00.000Z' } as const;
const equipe: UsuarioEquipe[] = [
  { ...base, perfil: 'superadmin' },
  { ...base, id: '22222222-2222-4222-8222-222222222222', nome: 'Bruno Lima', email: 'bruno@example.com', situacao: 'troca_de_senha', ultimo_acesso_em: null, perfil: 'consulta_equipe' },
  { ...base, id: '33333333-3333-4333-8333-333333333333', nome: 'Carla Dias', email: 'carla@example.com', situacao: 'bloqueado', perfil: 'consulta_equipe' },
  { ...base, id: '44444444-4444-4444-8444-444444444444', nome: 'Davi Reis', email: 'davi@example.com', situacao: 'inativo', perfil: 'consulta_equipe' },
];
const colunas = (h: string) => [...h.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);

describe('Acesso > Usuários para o Administrador (T-0140-B)', () => {
  const h = renderToStaticMarkup(<ListaEquipe usuarios={equipe} gerir />);
  it('colunas Nome, E-mail, Perfil, Situação e Último acesso; título com a contagem e a busca no título; tabela na largura toda', () => {
    expect(colunas(h)).toEqual(['Nome', 'E-mail', 'Perfil', 'Situação', 'Último acesso', '']); // a última é a coluna Ações, sem título
    expect(h).toContain('<h1>Usuários <span class="contagem">· 4</span></h1>');
    expect(h.indexOf('type="search"')).toBeLessThan(h.indexOf('<table'));
    expect(h.match(/type="search"/g)).toHaveLength(1);
    expect(h).toContain('cartao-tabela');
    expect(h).toContain('Administrador da plataforma');
    expect(h).toContain('Consulta de equipe');
  });
  it('o nome abre a edição; "+ Novo" fica na barra do rodapé, abaixo da tabela, com o nome acessível "Novo usuário"', () => {
    expect(h).toMatch(/<a [^>]*href="\/config\/acesso\/11111111-1111-4111-8111-111111111111"[^>]*>Ana Souza<\/a>/);
    expect(h).toMatch(/class="barra-acoes barra-rodape-lista"><a class="mx-botao" aria-label="Novo usuário" title="Novo usuário" href="\/config\/acesso\/novo">\+ Novo<\/a><\/div>/);
    expect(h.indexOf('+ Novo')).toBeGreaterThan(h.indexOf('</table>'));
  });
  it('T-0147: cada linha traz "Editar" à vista e o "Ações" do menu (Inativar ou Reativar); nenhum outro botão solto', () => {
    expect(h.match(/>Editar<\/button>/g)).toHaveLength(4);
    expect(h.match(/aria-haspopup="menu"/g)).toHaveLength(4);
    expect(h).toContain('aria-label="Ações de Ana Souza"');
    expect(h.match(/<button/g)).toHaveLength(8); // Editar + Ações por linha
  });
  it('selo com texto e tom por situação; data no fuso de Manaus e travessão para nulo', () => {
    expect(h).toContain('<span class="selo selo-ativo">Ativo</span>');
    expect(h).toContain('<span class="selo selo-aviso">Troca de senha pendente</span>');
    expect(h).toContain('<span class="selo selo-erro">Bloqueado</span>');
    expect(h).toContain('<span class="selo selo-inativo">Inativo</span>');
    expect(h).toContain('28/11/2026 10:05');
    expect(h).toContain('—');
  });
});

describe('Acesso > Usuários para a Consulta de equipe (só leitura)', () => {
  const h = renderToStaticMarkup(<ListaEquipe usuarios={equipe.map(({ perfil: _p, ...r }) => r)} />);
  it('Nome, E-mail, Situação e Último acesso, sem link, sem botão e sem "Novo usuário"', () => {
    expect(colunas(h)).toEqual(['Nome', 'E-mail', 'Situação', 'Último acesso']);
    expect(h).not.toMatch(/<button|<a |Novo usuário|\+ Novo|barra-acoes/);
    expect(h).toContain('Ana Souza');
  });
  it('sem e-mail na resposta, a coluna E-mail some', () => {
    const semEmail = renderToStaticMarkup(<ListaEquipe usuarios={equipe.map(({ email: _e, perfil: _p, ...r }) => r)} />);
    expect(colunas(semEmail)).toEqual(['Nome', 'Situação', 'Último acesso']);
  });
  it('estado vazio: só a frase, sem ação', () => {
    const v = renderToStaticMarkup(<ListaEquipe usuarios={[]} />);
    expect(v).toContain('Nenhum usuário encontrado.');
    expect(v).not.toMatch(/<button|<a |em breve/);
  });
});
