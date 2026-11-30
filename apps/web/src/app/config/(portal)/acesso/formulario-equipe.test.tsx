import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));

import type { UsuarioEquipe } from '@/lib/config/acesso';
import { TabelaAuditoria } from './auditoria/tabela-auditoria';
import { FormularioEquipe } from './formulario-equipe';

const luana: UsuarioEquipe = { id: '22222222-2222-4222-8222-222222222222', nome: 'Luana Exemplo', email: 'luana@example.com', situacao: 'ativo', perfil: 'consulta_equipe', ultimo_acesso_em: '2026-11-28T13:16:00.000Z' };
const botoesDoRodape = (h: string) => [...h.slice(h.indexOf('class="rodape-pagina"')).matchAll(/<(?:a|button)[^>]*>([^<]*)<\/(?:a|button)>/g)].map((m) => m[1]);

describe('cadastro (Novo usuário)', () => {
  const h = renderToStaticMarkup(<FormularioEquipe />);
  it('Nome 5, E-mail 4 e Perfil 3 colunas na mesma linha da grade de 12, com os dois perfis predefinidos', () => {
    expect(h).toContain('<h1>Novo usuário</h1>');
    expect(h).toMatch(/campo campo-col-5"><span>Nome/);
    expect(h).toMatch(/campo campo-col-4"><span>E-mail<\/span><input type="email"/);
    expect(h).toMatch(/campo campo-col-3"><span>Perfil/);
    expect(h).toContain('>Administrador da plataforma<');
    expect(h).toContain('>Consulta de equipe<');
    expect(h).toMatch(/<option value="consulta_equipe" selected="">/); // o padrão é o perfil de menor poder
  });
  it('uma barra de botões só, no rodapé da página: Cancelar e Criar usuário', () => {
    expect(botoesDoRodape(h)).toEqual(['Cancelar', 'Criar usuário']);
    expect(h.match(/class="rodape-pagina"/g)).toHaveLength(1);
    expect(h).not.toContain('Inativar');
  });
  it('sem senha nem dado pessoal pré-preenchido na página', () => {
    expect(h).not.toMatch(/senha-provisoria|Senha provisória/);
    expect(h).not.toContain('@example.com');
  });
});

describe('edição (e-mail fixo)', () => {
  const h = renderToStaticMarkup(<FormularioEquipe usuario={luana} />);
  it('e-mail só leitura como texto (sem campo), nome e perfil editáveis; situação e último acesso no cabeçalho do bloco', () => {
    expect(h).toContain('<h1>Editar usuário</h1>');
    expect(h).toMatch(/<p class="dado-leitura">luana@example.com<\/p>/);
    expect(h).not.toMatch(/type="email"/);
    expect(h).toContain('value="Luana Exemplo"');
    expect(h).toContain('<span class="selo selo-ativo">Ativo</span>');
    expect(h).toContain('Último acesso: 28/11/2026 09:16');
  });
  it('barra do rodapé: Descartar, Salvar e, por último e à direita, "Inativar usuário" em vermelho', () => {
    expect(botoesDoRodape(h)).toEqual(['Descartar', 'Salvar', 'Inativar usuário']);
    expect(h).toMatch(/class="mx-botao-destrutivo rodape-destrutivo"[^>]*>Inativar usuário</);
  });
  it('usuário inativo: "Reativar usuário" (sem vermelho) e nada de Inativar', () => {
    const i = renderToStaticMarkup(<FormularioEquipe usuario={{ ...luana, situacao: 'inativo' }} />);
    expect(botoesDoRodape(i)).toEqual(['Descartar', 'Salvar', 'Reativar usuário']);
    expect(i).not.toContain('mx-botao-destrutivo');
  });
  it('a caixa de erro fica oculta até haver mensagem (a recusa do último administrador a preenche sem fechar o cadastro)', () => {
    expect(h).toMatch(/<p class="erro erro-pagina" role="alert" tabindex="-1" hidden=""><\/p>/);
  });
});

describe('auditoria', () => {
  const evento = { id: '33333333-3333-4333-8333-333333333333', request_id: 'req-1', ator_id: luana.id, alvo_id: '44444444-4444-4444-8444-444444444444', ocorrido_em: '2026-11-28T15:05:00.000Z' };
  const h = renderToStaticMarkup(
    <TabelaAuditoria
      nomes={{ [luana.id]: 'Luana Exemplo' }}
      eventos={[
        { ...evento, acao: 'plataforma.equipe.situacao', antes: { perfil: 'consulta_equipe', ativo: true }, depois: { perfil: 'consulta_equipe', ativo: false } },
        { ...evento, id: '55555555-5555-4555-8555-555555555555', acao: 'plataforma.equipe.criar', antes: null, depois: { perfil: 'consulta_equipe', ativo: true } },
        { ...evento, id: '66666666-6666-4666-8666-666666666666', acao: 'plataforma.equipe.editar', antes: { perfil: 'consulta_equipe', ativo: true }, depois: { perfil: 'superadmin', ativo: true } },
      ]}
    />,
  );
  it('Quando, Quem, Ação e Alvo; horário de Manaus; nome da lista ou início do identificador; sem botão', () => {
    expect([...h.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1])).toEqual(['Quando', 'Quem', 'Ação', 'Alvo']);
    expect(h).toContain('28/11/2026 11:05');
    expect(h).toContain('Luana Exemplo');
    expect(h).toContain('Conta 44444444');
    expect(h).toContain('Inativou usuário');
    expect(h).toContain('Criou usuário');
    expect(h).toContain('Alterou perfil');
    expect(h).not.toMatch(/<button|@/);
  });
});
