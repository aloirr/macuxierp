/** Janela do usuário e "Transferir carteira" na lista de Usuários (T-0151, ADR 0025; padrão T-0147): abre pela URL, abas, hierarquia, sem acesso e quem vê o quê. */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Perfil } from '@macuxierp/platform-sdk';
import { LISTA_USUARIOS } from '@/lib/telas/core';
import { JanelaDoUsuario } from './janela-do-usuario';

const api = vi.hoisted(() => ({ get: vi.fn(), registro: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); }, notFound: () => { throw new Error('404'); } }));
vi.mock('@/lib/acoes-cliente', () => ({ escrever: vi.fn(), ler: vi.fn() }));
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), getValidado: api.get, buscarRegistro: api.registro }));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const FILIAL = '8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d';
const SUP = '11111111-1111-4111-8111-111111111111';
const GER = '22222222-2222-4222-8222-222222222222';
const vendedor = {
  id: ID, nome: 'Fulano de Tal', email: 'fulano@exemplo.com.br', perfil: 'vendedor', filial_ids: [FILIAL], ativo: true, situacao: 'ativo', acessa_sistema: true,
  superior: { id: SUP, nome: 'Carlos Pereira' }, gerente: { id: GER, nome: 'Renato Campos' }, updated_at: '2026-11-30T12:00:00.000Z',
};

async function abrir(busca: string, perfil: Perfil = 'administrador'): Promise<string> {
  const el = await JanelaDoUsuario({ tela: LISTA_USUARIOS, rota: '/core/usuarios', busca: new URLSearchParams(busca), perfil, acesso: 't', fuso: 'America/Manaus' });
  return el ? renderToStaticMarkup(el) : '';
}

beforeEach(() => {
  api.get.mockReset().mockResolvedValue({ itens: [{ id: FILIAL, nome: 'Matriz' }], proximo_cursor: null });
  api.registro.mockReset().mockResolvedValue(vendedor);
});

describe('?editar=<id>: e-mail e senha temporária (T-0165, RN-CORE-56, RN-CORE-57)', () => {
  it('E-mail editável e sem "Sua senha" enquanto o e-mail não muda (a barra do rodapé é portal: o envio é coberto em usuario-janela.test.ts e nos prints)', async () => {
    const h = await abrir(`editar=${ID}`);
    expect(h).toMatch(/<input id="campo-email" type="email"[^>]*value="fulano@exemplo.com.br"/);
    expect(h).not.toContain('disabled=""'.concat(' id="campo-email"'));
    expect(h).not.toContain('Sua senha');
    expect(h).not.toContain('Senha provisória');
  });
  it('sem acesso ao sistema ou inativo, não há envio de senha temporária', async () => {
    api.registro.mockResolvedValue({ ...vendedor, acessa_sistema: false });
    expect(await abrir(`editar=${ID}`)).not.toContain('Enviar senha temporária');
  });
});

describe('?editar=<id>: janela grande com as abas Dados cadastrais e Carteira', () => {
  it('título "Editar usuário · Nome", janela grande, duas abas e o usuário lido pelo GET de hoje', async () => {
    const h = await abrir(`editar=${ID}`);
    expect(h).toContain('role="dialog"');
    expect(h).toContain('>Editar usuário · Fulano de Tal</h2>');
    expect(h).toContain('data-janela="grande"');
    expect(h).toContain('>Dados cadastrais</button>');
    expect(h).toContain('>Carteira</button>');
    expect(api.registro.mock.calls[0]?.[0]).toBe(`/v1/core/usuarios/${ID}`);
  });
  it('Dados cadastrais: nome, e-mail, perfil (com Supervisor e Administrativo), filial e "Acessa o sistema" com a ajuda "Usa 1 licença." (RN-CORE-46)', async () => {
    const h = await abrir(`editar=${ID}`);
    expect(h).toContain('value="Fulano de Tal"');
    expect(h).toContain('value="fulano@exemplo.com.br"');
    expect(h).toMatch(/<option value="vendedor" selected="">Vendedor<\/option>/);
    expect(h).toContain('>Supervisor</option>');
    expect(h).toContain('>Administrativo</option>');
    expect(h).toMatch(/<option value="[^"]*FILIAL|<option value="8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d" selected="">Matriz/);
    expect(h).toContain('Acessa o sistema');
    expect(h).toContain('Usa 1 licença.');
  });
  it('Hierarquia: superior imediato em seletor e gerente herdado só em texto, nunca em campo (RN-CORE-43, RN-CORE-45)', async () => {
    const h = await abrir(`editar=${ID}`);
    expect(h).toContain('Hierarquia');
    expect(h).toContain('Superior imediato');
    expect(h).toContain('Carlos Pereira');
    expect(h).toMatch(/data-testid="gerente-herdado">Renato Campos</);
    expect(h).not.toMatch(/<(input|select)[^>]*gerente/);
    expect(h).toContain('Histórico');
  });
  it('a grade é a de 12 colunas, com os campos curtos lado a lado (regra 11): nenhum campo ocupa a linha inteira', async () => {
    const h = await abrir(`editar=${ID}`);
    expect(h).toContain('campo-col-6'); // nome e e-mail
    expect(h).toContain('campo-col-4'); // perfil e filial
    expect(h).toContain('campo-col-2'); // acessa o sistema e situação
    expect(h).not.toContain('campo-largo');
    expect(h).not.toContain('campo-col-12');
  });
  it('supervisor não tem carteira: só a aba Dados cadastrais, sem barra de abas (T-0151, RN-CAD-21)', async () => {
    api.registro.mockResolvedValue({ ...vendedor, perfil: 'supervisor', superior: { id: GER, nome: 'Renato Campos' }, gerente: null });
    const h = await abrir(`editar=${ID}`);
    expect(h).toContain('>Editar usuário · Fulano de Tal</h2>');
    expect(h).not.toContain('>Carteira</button>');
    expect(h).not.toContain('role="tablist"');
  });
  it('gerente: sem Hierarquia (não tem superior) e sem aba Carteira', async () => {
    api.registro.mockResolvedValue({ ...vendedor, perfil: 'gerente', superior: null, gerente: null });
    const h = await abrir(`editar=${ID}`);
    expect(h).not.toContain('Superior imediato');
    expect(h).not.toContain('>Carteira</button>');
  });
  it('vendedor sem acesso (veio da integração): "Não", sem e-mail e sem asterisco no E-mail (RN-CORE-46)', async () => {
    api.registro.mockResolvedValue({ ...vendedor, email: null, acessa_sistema: false });
    const h = await abrir(`editar=${ID}`);
    expect(h).toMatch(/<option value="false" selected="">Não<\/option>/);
    expect(h).not.toContain('value="fulano@exemplo.com.br"');
    expect(h).toMatch(/<span>E-mail<\/span>/); // sem " *"
    expect(h).not.toContain('Usa 1 licença.');
  });
});

describe('?novo=1: a mesma janela com os campos vazios', () => {
  it('título "Novo usuário", sem aba Carteira (o usuário ainda não existe) e sem ler usuário nenhum', async () => {
    const h = await abrir('novo=1');
    expect(h).toContain('>Novo usuário</h2>');
    expect(h).not.toContain('>Carteira</button>');
    expect(api.registro).not.toHaveBeenCalled();
    expect(h).toContain('Acessa o sistema');
    expect(h).toMatch(/<option value="true" selected="">Sim<\/option>/);
  });
});

describe('quem não abre a janela (a API revalida de qualquer jeito)', () => {
  it('perfil sem `core.usuario.gerir` não abre a janela pela URL, nem lê nada', async () => {
    for (const perfil of ['gerente', 'faturista', 'leitura', 'vendedor'] as const) {
      expect(await abrir(`editar=${ID}`, perfil), perfil).toBe('');
      expect(await abrir('novo=1', perfil), perfil).toBe('');
      expect(await abrir(`transferir=${ID}`, perfil), perfil).toBe('');
    }
    expect(api.registro).not.toHaveBeenCalled();
  });
  it('alvo inválido, usuário que não existe ou erro de leitura: só a lista, sem janela', async () => {
    expect(await abrir('editar=nao-e-uuid')).toBe('');
    expect(await abrir('novo=2')).toBe('');
    api.registro.mockResolvedValueOnce(null);
    expect(await abrir(`editar=${ID}`)).toBe('');
    api.registro.mockRejectedValueOnce(new Error('5xx'));
    expect(await abrir(`editar=${ID}`)).toBe('');
  });
});

describe('?transferir=<id>: "Transferir carteira" do Ações ▾ (RN-CAD-21)', () => {
  it('vendedor ativo: janela média "Transferir a carteira de Fulano de Tal para", sem escolher clientes (carteira inteira)', async () => {
    const h = await abrir(`transferir=${ID}`);
    expect(h).toContain('role="dialog"');
    expect(h).toContain('data-janela="media"');
    expect(h).toContain('>Transferir a carteira de Fulano de Tal para</h2>');
    expect(h).toContain('Carteira inteira');
    expect(h).toContain('Buscar vendedor');
  });
  it('não abre para quem não tem carteira (supervisor, gerente) nem para o vendedor inativo; id inválido também não', async () => {
    api.registro.mockResolvedValue({ ...vendedor, perfil: 'supervisor' });
    expect(await abrir(`transferir=${ID}`)).toBe('');
    api.registro.mockResolvedValue({ ...vendedor, ativo: false });
    expect(await abrir(`transferir=${ID}`)).toBe('');
    expect(await abrir('transferir=abc')).toBe('');
  });
});
