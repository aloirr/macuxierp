import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FilialConfig, UsuarioConfig } from '@macuxierp/core/contracts';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));
vi.mock('@/lib/acoes-cliente', () => ({
  criarUsuarioAcao: vi.fn(), editarUsuarioAcao: vi.fn(), excluirUsuarioAcao: vi.fn(), inativarUsuarioAcao: vi.fn(), reativarUsuarioAcao: vi.fn(), redefinirSenhaUsuarioAcao: vi.fn(),
}));

import { ChavesIdempotencia } from '@/lib/config/chaves';
import { BlocoUsuarios, FormularioUsuario, MenuDoUsuario } from './usuarios';

const EMP = '11111111-1111-4111-8111-111111111111';
const u = (id: string, extra: Partial<UsuarioConfig> = {}): UsuarioConfig => ({
  id, nome: 'Ana Exemplo', email_mascarado: 'an****@exemplo.com', perfil: 'administrador', filial_ids: [], situacao: 'ativo', ultimo_acesso_em: '2026-11-27T20:42:00.000Z',
  deve_trocar_senha: false, ultimo_admin_ativo: false, acoes: ['editar', 'redefinir_senha', 'inativar', 'excluir'], ...extra,
});
const ANA = u('3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70', { ultimo_admin_ativo: true, acoes: ['editar', 'redefinir_senha', 'inativar'] }); // acoesDoUsuario do domain do core
const BRUNO = u('8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d', { nome: 'Bruno Exemplo', email_mascarado: 'br****@exemplo.com', perfil: 'faturista' });
const ELISA = u('9b3c5d7e-2f40-4b6c-8d8e-1f2a3b4c5d6e', { nome: 'Elisa Exemplo', perfil: 'fiscal', situacao: 'inativo', acoes: ['editar', 'reativar', 'excluir'] });
const bloco = (itens: UsuarioConfig[] | null) => renderToStaticMarkup(<BlocoUsuarios empresaId={EMP} itens={itens} fuso="America/Manaus" />);
const aberto = (x: UsuarioConfig) => renderToStaticMarkup(<MenuDoUsuario usuario={x} aoAcionar={() => undefined} abertoInicial />);

describe('Bloco Usuários da aba Empresa (Config v4, MC-0212)', () => {
  it('tabela com Nome, E-mail, Perfil, Situação, Último acesso e Ações ▾ por linha; e-mail só mascarado; contagem no título', () => {
    const h = bloco([ANA, BRUNO, ELISA]);
    for (const t of ['Nome', 'E-mail', 'Perfil', 'Situação', 'Último acesso']) expect(h).toContain(t);
    expect(h).toContain('· 3');
    expect(h).toContain('an****@exemplo.com');
    expect(h.match(/aria-label="Ações de /g)).toHaveLength(3);
    expect(h).toContain('>Ativo<');
    expect(h).toContain('>Inativo<');
  });
  it('etiqueta "último administrador" só na linha dele, ao lado do perfil', () => {
    const h = bloco([ANA, BRUNO]);
    expect(h.match(/último administrador/g)).toHaveLength(1);
    expect(h).toMatch(/Administrador<span class="etiqueta-ultimo-admin">último administrador<\/span>/);
  });
  it('barra do bloco: "Adicionar usuário" embaixo da tabela; nenhum diálogo nem senha na saída inicial', () => {
    const h = bloco([ANA]);
    expect(h.indexOf('>Adicionar usuário</button>')).toBeGreaterThan(h.lastIndexOf('</table>'));
    expect(h).not.toContain('role="dialog"');
    expect(h).not.toContain('senha-provisoria');
  });
  it('lista vazia: convida a adicionar o primeiro administrador; falha de leitura: erro com "Recarregar"', () => {
    expect(bloco([])).toContain('Nenhum usuário. Adicione o primeiro administrador.');
    const f = bloco(null);
    expect(f).toContain('Não foi possível carregar os usuários.');
    expect(f).toContain('>Recarregar<');
  });
  it('menu da linha: acoes[] na ordem, com Excluir por último; ativo tem Inativar, inativo tem Reativar', () => {
    const h = aberto(BRUNO);
    const pos = ['Editar', 'Redefinir senha', 'Enviar senha temporária', 'Inativar', 'Excluir'].map((t) => h.indexOf(`>${t}<`));
    expect(pos.every((p) => p > 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    expect(aberto(ELISA)).toContain('>Reativar<');
    expect(aberto(ELISA)).not.toContain('>Inativar<');
  });
  it('último administrador: sem Excluir no menu; o Inativar fica e a API recusa (RN-CORE-01, MXU01); sem ações, sem menu', () => {
    const h = aberto(ANA);
    expect(h).toContain('>Editar<');
    expect(h).not.toContain('>Excluir<');
    expect(h).toContain('>Inativar<');
    expect(renderToStaticMarkup(<MenuDoUsuario usuario={u(ANA.id, { acoes: [] })} aoAcionar={() => undefined} />)).toBe('');
  });
  it('RN-CORE-46: usuário sem acesso (email_mascarado nulo) exibe "Sem acesso" e não oferece senha temporária', () => {
    const semAcesso = u('7c4d6e8f-1a2b-4c3d-9e5f-0a1b2c3d4e5f', {
      nome: 'Carlos Vendedor',
      email_mascarado: null,
      perfil: 'vendedor',
      acoes: ['editar', 'inativar', 'excluir'],
    });
    const h = bloco([ANA, semAcesso]);
    expect(h).toContain('Carlos Vendedor');
    expect(h).toContain('>Sem acesso<');
    const menu = aberto(semAcesso);
    expect(menu).not.toContain('Redefinir senha');
    expect(menu).not.toContain('Enviar senha temporária');
    const formHtml = renderToStaticMarkup(
      <FormularioUsuario empresaId={EMP} filiais={[]} formulario={{ tipo: 'editar', usuario: semAcesso }} primeiro={false} chaves={new ChavesIdempotencia()} aoFechar={() => undefined} aoSalvar={() => undefined} aoEnviarSenha={() => undefined} />,
    );
    expect(formHtml).toContain('Sem e-mail cadastrado.');
    expect(formHtml).not.toContain('Enviar senha temporária');
  });
});

describe('Entrega da senha por e-mail', () => {
  it('o bloco não mostra nem guarda senha (RN-CORE-58): sem painel de senha; a "Sua senha" do e-mail fica só no estado e é limpa depois do envio', () => {
    const fonte = readFileSync(join(__dirname, 'usuarios.tsx'), 'utf8');
    expect(fonte).not.toMatch(/localStorage|sessionStorage|console\.|document\.cookie|history\.|router\.(push|replace)/);
    expect(fonte).not.toMatch(/<DialogoSenha|senha_provisoria/);
    expect(fonte).toContain("setSenha('')");
  });
});

describe('Campo Filiais do formulário de usuário (T-0130)', () => {
  const MATRIZ = '44444444-4444-4444-8444-444444444444';
  const NORTE = '55555555-5555-4555-8555-555555555555';
  const filiais: FilialConfig[] = [{ id: MATRIZ, nome: 'Matriz', padrao: true }, { id: NORTE, nome: 'Filial Norte', padrao: false }];
  const form = (f: FilialConfig[] | null, formulario: Parameters<typeof FormularioUsuario>[0]['formulario'] = { tipo: 'criar' }) =>
    renderToStaticMarkup(<FormularioUsuario empresaId={EMP} filiais={f} formulario={formulario} primeiro={false} chaves={new ChavesIdempotencia()} aoFechar={() => undefined} aoSalvar={() => undefined} aoEnviarSenha={() => undefined} />);
  const marcada = (h: string, nome: string) => new RegExp(`<input type="checkbox"[^>]*checked=""[^>]*/><span>${nome}`).test(h);
  it('editar: o E-mail é campo (em branco = manter), "Sua senha" só aparece com e-mail novo, e "Enviar senha temporária" fica na barra do rodapé (RN-CORE-56, RN-CORE-57)', () => {
    const usuario = u(ANA.id, { acoes: ['editar', 'redefinir_senha', 'inativar'] });
    const h = form(filiais, { tipo: 'editar', usuario });
    expect(h).toContain('<span>E-mail</span>');
    expect(h).toContain('Deixe em branco para manter an****@exemplo.com.');
    expect(h).not.toContain('Sua senha');
    expect(h).toContain('>Enviar senha temporária</button>');
    expect(h.indexOf('>Enviar senha temporária<')).toBeGreaterThan(h.indexOf('>Cancelar<'));
    expect(form(filiais, { tipo: 'editar', usuario: u(ANA.id, { acoes: ['editar', 'reativar', 'excluir'] }) })).not.toContain('Enviar senha temporária');
  });
  it('usuário novo: campo Filiais com a padrão já marcada e a outra livre; campos curtos na grade de 12 colunas', () => {
    const h = form(filiais);
    expect(h).toContain('<legend>Filiais</legend>');
    expect(h).toContain('Matriz (principal)');
    expect(h).not.toContain('(padrão)');
    expect(marcada(h, 'Matriz')).toBe(true);
    expect(marcada(h, 'Filial Norte')).toBe(false);
    expect(h).toContain('campo-col-4');
    expect(h).toContain('campo-col-8');
  });
  it('edição: vêm marcadas as filiais do usuário, não a padrão', () => {
    const h = form(filiais, { tipo: 'editar', usuario: u('3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70', { filial_ids: [NORTE] }) });
    expect(marcada(h, 'Filial Norte')).toBe(true);
    expect(marcada(h, 'Matriz')).toBe(false);
  });
  it('sem a lista da API ou sem filial: aviso no campo, sem texto técnico', () => {
    expect(form(null)).toContain('Não foi possível carregar as filiais.');
    expect(form([])).toContain('Nenhuma filial cadastrada.');
  });
});
