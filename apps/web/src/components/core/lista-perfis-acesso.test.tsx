import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MatrizPerfisAcesso, PerfilAcessoItem } from '@macuxierp/core/contracts';
import {
  ListaPerfisAcesso,
  alternarPermissaoMatriz,
  ehPerfilPadraoBase,
  filtrarPerfisAcesso,
  matrizVazia,
  rotuloOpcaoBase,
  verboAplicavel,
} from './lista-perfis-acesso';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/app/(shell)/acesso/perfis/acoes', () => ({
  criarPerfilAcessoAcao: vi.fn(),
  editarPerfilAcessoAcao: vi.fn(),
  alterarSituacaoPerfilAcessoAcao: vi.fn(),
  excluirPerfilAcessoAcao: vi.fn(),
}));

const MATRIZ_TOTAL: MatrizPerfisAcesso = {
  empresa: { ver: true, criar: true, editar: true, inativar: true },
  cadastros: { ver: true, criar: true, editar: true, inativar: true },
  precos_credito: { ver: true, criar: false, editar: true, inativar: false },
  pedidos: { ver: true, criar: true, editar: true, inativar: true },
  faturamento: { ver: true, criar: true, editar: true, inativar: true },
  fiscal: { ver: true, criar: true, editar: true, inativar: true },
  integracao_fdv: { ver: true, criar: false, editar: true, inativar: false },
};

const MATRIZ_FATURISTA: MatrizPerfisAcesso = {
  empresa: { ver: true, criar: false, editar: false, inativar: false },
  cadastros: { ver: true, criar: true, editar: true, inativar: false },
  precos_credito: { ver: true, criar: false, editar: false, inativar: false },
  pedidos: { ver: true, criar: true, editar: true, inativar: false },
  faturamento: { ver: true, criar: true, editar: true, inativar: false },
  fiscal: { ver: true, criar: false, editar: false, inativar: false },
  integracao_fdv: { ver: true, criar: false, editar: false, inativar: false },
};

const PERFIS: PerfilAcessoItem[] = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    codigo: 'administrador',
    nome: 'Administrador',
    origem: 'padrao',
    base_perfil: 'administrador',
    escopo: 'Acesso total na empresa',
    permissoes: MATRIZ_TOTAL,
    ativo: true,
    usuarios: 2,
    updated_at: '2026-12-03T12:00:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    codigo: 'faturista',
    nome: 'Faturista',
    origem: 'personalizado',
    base_perfil: 'faturista',
    escopo: 'Cadastros, pedidos e emissão de NF-e',
    permissoes: MATRIZ_FATURISTA,
    ativo: true,
    usuarios: 5,
    updated_at: '2026-12-03T12:00:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    codigo: 'conferente_jr',
    nome: 'Conferente Jr',
    origem: 'personalizado',
    base_perfil: 'leitura',
    escopo: 'Conferência de pedidos',
    permissoes: matrizVazia(),
    ativo: false,
    usuarios: 0,
    updated_at: '2026-12-03T12:00:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000004',
    codigo: 'analista_venda',
    nome: 'Analista Venda',
    origem: 'personalizado',
    base_perfil: 'vendedor',
    escopo: 'Pedidos regionais',
    permissoes: matrizVazia(),
    ativo: true,
    usuarios: 3,
    updated_at: '2026-12-03T12:00:00.000Z',
  },
];

describe('P2-3: Acesso › Perfis de acesso (RN-CORE-60, prints 04..06 e 08)', () => {
  it('renderiza tabela com busca, filtro Situação: Ativos, coluna Usuários alinhada à direita, selo só na exceção, Ações ▾ e rodapé único + Novo', () => {
    const html = renderToStaticMarkup(<ListaPerfisAcesso perfis={PERFIS} podeGerir />);
    expect(html).toContain('placeholder="Buscar perfil..."');
    expect(html).toContain('Situação: Ativos');
    expect(html).toContain('3 perfis');
    expect(html).toContain('Administrador');
    expect(html).toContain('Faturista');
    expect(html).toContain('Analista Venda');
    expect(html).not.toContain('Conferente Jr'); // inativo fica oculto quando filtro é Ativos
    expect(html).toContain('Padrão');
    expect(html).toContain('Personalizado');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).not.toContain('>Editar</button>');
    expect(html).toContain('+ Novo');
    // Coluna Usuários com tipo: 'numero' alinha cabeçalho e célula à direita
    expect(html).toMatch(/<th[^>]*text-align:right[^>]*>Usuários<\/th>/);
    // Selo só na exceção: "Padrão" e "Ativo" não viram selo
    expect(html).not.toMatch(/class="selo[^"]*">Padrão</);
    expect(html).not.toMatch(/class="selo[^"]*">Ativo</);
  });

  it('em modo somente leitura não exibe Ações nem + Novo', () => {
    const html = renderToStaticMarkup(<ListaPerfisAcesso perfis={PERFIS} podeGerir={false} />);
    expect(html).toContain('Administrador');
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).not.toContain('+ Novo');
  });

  it('filtrarPerfisAcesso filtra por situação (ativos, inativos, todos) e busca sem acento', () => {
    expect(filtrarPerfisAcesso(PERFIS, '', 'ativos').map((p) => p.codigo)).toEqual(['administrador', 'faturista', 'analista_venda']);
    expect(filtrarPerfisAcesso(PERFIS, '', 'inativos').map((p) => p.codigo)).toEqual(['conferente_jr']);
    expect(filtrarPerfisAcesso(PERFIS, '', 'todos').map((p) => p.codigo)).toEqual(['administrador', 'faturista', 'conferente_jr', 'analista_venda']);
    expect(filtrarPerfisAcesso(PERFIS, 'emissao', 'ativos').map((p) => p.codigo)).toEqual(['faturista']);
    expect(filtrarPerfisAcesso(PERFIS, 'conferente', 'todos').map((p) => p.codigo)).toEqual(['conferente_jr']);
  });

  it('rotuloOpcaoBase distingue perfil base padrão de perfil já personalizado na empresa', () => {
    expect(rotuloOpcaoBase(PERFIS, 'administrador')).toBe('Administrador (padrão)');
    expect(rotuloOpcaoBase(PERFIS, 'faturista')).toBe('Faturista (atual da empresa)');
    expect(rotuloOpcaoBase(PERFIS, 'leitura')).toBe('Leitura (padrão)');
  });

  it('RN-CORE-60: alternarPermissaoMatriz liga Ver ao marcar escrita, desliga escrita ao desmarcar Ver e ignora verbos não aplicáveis', () => {
    const vazia = matrizVazia();
    const comEditar = alternarPermissaoMatriz(vazia, 'pedidos', 'editar', true);
    expect(comEditar.pedidos).toEqual({ ver: true, criar: false, editar: true, inativar: false });

    const semVer = alternarPermissaoMatriz(comEditar, 'pedidos', 'ver', false);
    expect(semVer.pedidos).toEqual({ ver: false, criar: false, editar: false, inativar: false });

    expect(verboAplicavel('precos_credito', 'criar')).toBe(false);
    expect(verboAplicavel('precos_credito', 'inativar')).toBe(false);
    expect(verboAplicavel('integracao_fdv', 'criar')).toBe(false);
    expect(verboAplicavel('integracao_fdv', 'inativar')).toBe(false);
    expect(alternarPermissaoMatriz(vazia, 'precos_credito', 'criar', true)).toBe(vazia);
  });

  it('ehPerfilPadraoBase distingue os 8 códigos padrão dos personalizados', () => {
    expect(ehPerfilPadraoBase('administrador')).toBe(true);
    expect(ehPerfilPadraoBase('faturista')).toBe(true);
    expect(ehPerfilPadraoBase('conferente_jr')).toBe(false);
    expect(ehPerfilPadraoBase('analista_venda')).toBe(false);
  });
});
