import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/config/acesso', useRouter: () => ({ push: vi.fn() }) }));

import type { UsuarioEquipe } from '@/lib/config/acesso';
import { ListaEquipe } from './lista-equipe';

const base = { id: '11111111-1111-4111-8111-111111111111', nome: 'Ana Souza', email: 'ana@exemplo.test', situacao: 'ativo', ultimo_acesso_em: '2026-11-28T14:05:00.000Z' } as const;
const equipe: UsuarioEquipe[] = [
  base,
  { ...base, id: '22222222-2222-4222-8222-222222222222', nome: 'Bruno Lima', email: 'bruno@exemplo.test', situacao: 'troca_de_senha', ultimo_acesso_em: null },
  { ...base, id: '33333333-3333-4333-8333-333333333333', nome: 'Carla Dias', email: 'carla@exemplo.test', situacao: 'bloqueado' },
  { ...base, id: '44444444-4444-4444-8444-444444444444', nome: 'Davi Reis', email: 'davi@exemplo.test', situacao: 'inativo' },
];
const colunas = (h: string) => [...h.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);

describe('Acesso: lista da equipe (decisão 144 B)', () => {
  const h = renderToStaticMarkup(<ListaEquipe usuarios={equipe} />);
  it('colunas Nome, E-mail, Situação e Último acesso; título com a contagem; tabela na largura toda', () => {
    expect(colunas(h)).toEqual(['Nome', 'E-mail', 'Situação', 'Último acesso']);
    expect(h).toContain('<h1>Acesso <span class="contagem">· 4</span></h1>');
    expect(h).toContain('cartao-tabela');
  });
  it('selo com texto e tom por situação; data no fuso de Manaus e travessão para nulo', () => {
    expect(h).toContain('<span class="selo selo-ativo">Ativo</span>');
    expect(h).toContain('<span class="selo selo-aviso">Troca de senha pendente</span>');
    expect(h).toContain('<span class="selo selo-erro">Bloqueado</span>');
    expect(h).toContain('<span class="selo selo-inativo">Inativo</span>');
    expect(h).toContain('28/11/2026 10:05');
    expect(h).toContain('—');
  });
  it('só leitura: sem botão, link, "em breve" nem MFA', () => {
    expect(h).not.toMatch(/<button|<a /);
    expect(h).not.toMatch(/em breve|MFA/i);
  });
  it('sem e-mail na resposta (outro perfil), a coluna E-mail some', () => {
    const semEmail = renderToStaticMarkup(<ListaEquipe usuarios={equipe.map(({ email: _e, ...r }) => r)} />);
    expect(colunas(semEmail)).toEqual(['Nome', 'Situação', 'Último acesso']);
  });
  it('estado vazio: só a frase, sem ação', () => {
    const v = renderToStaticMarkup(<ListaEquipe usuarios={[]} />);
    expect(v).toContain('Nenhum usuário encontrado.');
    expect(v).not.toMatch(/<button|<a |em breve/);
  });
});
