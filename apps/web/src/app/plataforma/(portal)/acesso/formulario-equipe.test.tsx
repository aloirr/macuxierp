import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));

import { permissoesEquipe, type UsuarioEquipe } from '@/lib/config/acesso';
import { TabelaAuditoria } from './auditoria/tabela-auditoria';
import { FormularioEquipe } from './formulario-equipe';

const luana: UsuarioEquipe = { id: '22222222-2222-4222-8222-222222222222', nome: 'Luana Exemplo', email: 'luana@example.com', situacao: 'ativo', perfil: 'consulta_equipe', ultimo_acesso_em: '2026-11-28T13:16:00.000Z' };
const admin = permissoesEquipe('administrador');
const botoesDoRodape = (h: string) => [...h.slice(h.indexOf('class="rodape-pagina"')).matchAll(/<(?:a|button)[^>]*>([^<]*)<\/(?:a|button)>/g)].map((m) => m[1]);

describe('cadastro (Novo usuário)', () => {
  const h = renderToStaticMarkup(<FormularioEquipe permissoes={admin} />);
  it('Nome 6, E-mail 6 e Perfil 6 colunas; Perfil só com Administrador e Analista (nunca Master), sem padrão escolhido', () => {
    expect(h).toContain('<h1>Novo usuário</h1>');
    expect(h).toMatch(/campo campo-col-6"><span>Nome.*mx-obrigatorio-ast/);
    expect(h).toMatch(/campo campo-col-6"><span>E-mail<span class="mx-obrigatorio-ast" aria-hidden="true">\*?<\/span><\/span><input type="email"/);
    expect(h).toMatch(/campo campo-col-6"><span>Perfil.*mx-obrigatorio-ast/);
    expect(h).toContain('>Administrador<');
    expect(h).toContain('>Analista<');
    expect(h).toContain('>Selecione<');
    expect(h).not.toMatch(/>Master<|value="superadmin"/);
  });
  it('uma barra de botões só: Salvar e Cancelar; sem senha na tela nem campo "Sua senha"', () => {
    expect(botoesDoRodape(h)).toEqual(['Salvar', 'Cancelar']);
    expect(h.match(/class="rodape-pagina"/g)).toHaveLength(1);
    expect(h).not.toMatch(/Sua senha|Senha provisória|senha-provisoria|Enviar senha/);
    expect(h).not.toContain('@example.com');
  });
});

describe('edição', () => {
  const h = renderToStaticMarkup(<FormularioEquipe usuario={luana} permissoes={admin} />);
  it('Nome e E-mail 6 colunas, Perfil e Situação 4; "Sua senha" só aparece quando o e-mail muda', () => {
    expect(h).toContain('<h1>Editar usuário</h1>');
    expect(h).toMatch(/campo campo-col-6"><span>Nome<span class="mx-obrigatorio-ast" aria-hidden="true">\*?<\/span><\/span><input [^>]*value="Luana Exemplo"/);
    expect(h).toMatch(/campo campo-col-6"><span>E-mail<span class="mx-obrigatorio-ast" aria-hidden="true">\*?<\/span><\/span><input type="email"[^>]*value="luana@example.com"/);
    expect(h).toMatch(/campo campo-col-4"><span>Perfil/);
    expect(h).toMatch(/campo campo-col-4"><span>Situação/);
    expect(h).toMatch(/<option value="consulta_equipe" selected="">Analista</);
    expect(h).toMatch(/<option value="ativo" selected="">Ativo</);
    expect(h).not.toContain('Sua senha');
  });
  it('barra do rodapé: Salvar, Cancelar e Enviar senha temporária, juntos; nenhum botão vermelho', () => {
    expect(botoesDoRodape(h)).toEqual(['Salvar', 'Cancelar', 'Enviar senha temporária']);
    expect(h).not.toContain('mx-botao-destrutivo');
  });
  it('usuário inativo: sem "Enviar senha temporária"; sem permissão de enviar, também não', () => {
    expect(botoesDoRodape(renderToStaticMarkup(<FormularioEquipe usuario={{ ...luana, situacao: 'inativo' }} permissoes={admin} />))).toEqual(['Salvar', 'Cancelar']);
    expect(botoesDoRodape(renderToStaticMarkup(<FormularioEquipe usuario={luana} permissoes={{ ...admin, senha: false }} />))).toEqual(['Salvar', 'Cancelar']);
  });
  it('a caixa de erro fica oculta até haver mensagem (403 HIERARQUIA e 409 e-mail divergente a preenchem sem fechar a janela)', () => {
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
        { ...evento, id: '66666666-6666-4666-8666-666666666666', acao: 'plataforma.equipe.editar', antes: { perfil: 'consulta_equipe', ativo: true }, depois: { perfil: 'administrador', ativo: true } },
        { ...evento, id: '77777777-7777-4777-8777-777777777777', ator_id: null, acao: 'plataforma.equipe.migrar_perfil', antes: { perfil: 'consulta_equipe', ativo: null }, depois: null },
      ]}
    />,
  );
  it('Quando, Quem, Ação e Alvo; horário de Manaus; nome da lista ou início do identificador; botão Atualizar único no rodapé fixo; depois nulo não quebra', () => {
    expect([...h.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1])).toEqual(['Quando', 'Quem', 'Ação', 'Alvo']);
    expect(h).toContain('28/11/2026 11:05');
    expect(h).toContain('Luana Exemplo');
    expect(h).toContain('Conta 44444444');
    expect(h).toContain('Inativou usuário');
    expect(h).toContain('Criou usuário');
    expect(h).toContain('Alterou perfil');
    expect(h).toContain('Migrou perfil');
    expect(h).not.toContain('@');
    expect(h.match(/<button/g)).toHaveLength(1);
    expect(h).toMatch(/class="rodape-pagina"[^>]*><button[^>]*data-botao-atualizar=""[^>]*>Atualizar<\/button><\/div>/);
  });
});
