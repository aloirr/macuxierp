/** Janela do cadastro (T-0147): `?editar=` e `?novo=1` desenham o formulário que já existe dentro da janela, sobre a lista. */
import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Perfil } from '@macuxierp/platform-sdk';
import type { GrupoMenu } from '@/lib/menu';
import { PAGINAS_REGISTRADAS } from '@/lib/paginas';
import { LISTA_CONDICOES } from '@/lib/telas/cadastros-outros/condicoes';
import { LISTA_USUARIOS } from '@/lib/telas/core';
import { LISTA_FILIAIS, LISTA_PRODUTOS, LISTA_TABELAS_PRECO } from '@/lib/telas/cadastros';
import { LISTA_PEDIDOS } from '@/lib/telas/pedido';
import { JanelaDoCadastro } from './janela-do-cadastro';

const api = vi.hoisted(() => ({ get: vi.fn(), registro: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); }, notFound: () => { throw new Error('404'); } }));
vi.mock('@/lib/acoes-cliente', () => ({ escrever: vi.fn() }));
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), getValidado: api.get, buscarRegistro: api.registro }));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const OUTRO = '7a9c1e22-1b0e-4a52-9d3c-4a6b8e2f1c71';
const condicao = { id: ID, codigo: 'C30', descricao: 'Boleto 30/60', forma_tpag: '15', prazos_dias: [30, 60], prazo_medio_dias: 45, inativo: false, external_id: 'FDV-9' };
const menu = (): GrupoMenu[] => ['cadastros', 'pedido'].map((modulo) => ({
  modulo: modulo as GrupoMenu['modulo'],
  itens: [...new Set(PAGINAS_REGISTRADAS.filter((p) => p.modulo === modulo).map((p) => p.menu))].map((rotulo) => ({ rotulo, href: '/' })),
}));
/** O servidor resolve o filho assíncrono (`TelaGenerica`); o render estático não, então o teste o resolve antes de desenhar a janela. */
async function janela(tela: Parameters<typeof JanelaDoCadastro>[0]['tela'], rota: string, busca: string, perfil: Perfil = 'administrador'): Promise<string> {
  const el = await JanelaDoCadastro({ tela, menu: menu(), rota, busca: new URLSearchParams(busca), perfil, acesso: 't', fuso: 'America/Manaus' });
  if (!el) return '';
  const filho = (el.props as { children: ReactElement<Record<string, unknown>, (p: Record<string, unknown>) => Promise<ReactNode>> }).children;
  return renderToStaticMarkup(cloneElement(el, {}, await filho.type(filho.props)));
}
const condicoes = (busca: string, perfil?: Perfil) => janela(LISTA_CONDICOES, '/cadastros/condicoes-de-pagamento', busca, perfil);

beforeEach(() => { api.get.mockReset().mockResolvedValue({ itens: [], proximo_cursor: null }); api.registro.mockReset().mockResolvedValue(condicao); });

describe('janela do cadastro: abre direto pela URL', () => {
  it('?editar=<id>: diálogo "Editar condição de pagamento" com o formulário de edição já preenchido, pelo GET de hoje', async () => {
    const h = await condicoes(`editar=${ID}`);
    expect(h).toContain('role="dialog"');
    expect(h).toContain('>Editar condição</h2>');
    expect(api.registro.mock.calls[0]?.[0]).toBe(`/v1/cadastros/condicoes-pagamento/${ID}`);
    expect(h).toContain('value="Boleto 30/60"');
    expect(h).toContain('Salvar alterações');
    expect(h).toContain('href="/cadastros/condicoes-de-pagamento">Cancelar</a>'); // Cancelar é link para a lista (funciona sem JS)
  });

  it('?novo=1: diálogo com o rótulo da lista e o formulário em branco, sem ler nada', async () => {
    const h = await condicoes('novo=1');
    expect(h).toContain('>Nova condição</h2>');
    expect(api.registro).not.toHaveBeenCalled();
    expect(h).not.toContain('value="Boleto 30/60"');
    expect(h).toContain('>Cancelar</a>');
    expect(h).toContain('data-janela="grande"');
  });

  it('Duplicar (?novo=1&de=<id>) abre a janela do "novo" com a cópia, sem o campo único', async () => {
    const h = await condicoes(`novo=1&de=${ID}`);
    expect(h).toContain('>Nova condição</h2>');
    expect(api.registro.mock.calls[0]?.[0]).toBe(`/v1/cadastros/condicoes-pagamento/${ID}`);
    expect(h).toContain('value="Boleto 30/60"');
    expect(h).not.toContain('value="C30"');
    expect(h).not.toContain('FDV-9');
  });

  it('trocar a origem remonta o formulário (a key leva o id)', async () => {
    api.registro.mockResolvedValue({ ...condicao, id: OUTRO, descricao: 'Outra' });
    expect(await condicoes(`novo=1&de=${OUTRO}`)).toContain('value="Outra"');
  });

  it('?editar= de registro que não existe (ou de outro tenant: a API devolve 404) não derruba a página: a janela mostra o aviso e se fecha', async () => {
    api.registro.mockResolvedValue(null);
    const h = await condicoes(`editar=${ID}`);
    expect(h).toContain('Registro não encontrado.');
    expect(h).toContain('href="/cadastros/condicoes-de-pagamento"'); // sem JS: volta à lista
  });

  it('o tamanho vem do formulário: Condição grande (tamanho explícito do descritor); Filial (mais de 6 campos) grande', async () => {
    expect(await condicoes('novo=1')).toContain('data-janela="grande"');
    expect(await janela(LISTA_FILIAIS, '/cadastros/filiais', 'novo=1')).toContain('data-janela="grande"');
    expect(await janela(LISTA_PRODUTOS, '/cadastros/produtos', 'novo=1')).toContain('data-janela="grande"'); // Produtos na janela (T-0155)
  });
});

describe('janela do cadastro: quando não abre', () => {
  it('lista sem parâmetros, ou com parâmetro inválido: nada', async () => {
    for (const b of ['', 'editar=x', `editar=${ID}x`, 'novo=0', `de=${ID}`, 'busca=a']) expect(await condicoes(b)).toBe('');
    expect(api.registro).not.toHaveBeenCalled();
  });

  it('perfil sem a permissão do cadastro não abre a janela pela URL (a lista nem mostra Editar nem + Novo)', async () => {
    expect(await condicoes(`editar=${ID}`, 'leitura')).toBe('');
    expect(await condicoes('novo=1', 'leitura')).toBe('');
    expect(api.registro).not.toHaveBeenCalled();
  });

  it('listas sem `cadastro.janela` ficam inalteradas, mesmo com `?editar=`/`?novo=1`: documentos (Pedidos) e Usuários (janela própria, T-0151)', async () => {
    expect(LISTA_PEDIDOS.cadastro?.janela).toBeUndefined();
    expect(LISTA_USUARIOS.cadastro?.janelaPropria).toBe(true); // a janela do usuário é a `JanelaDoUsuario`, não o formulário do descritor
    expect(await janela(LISTA_PEDIDOS, '/pedido/pedidos', 'novo=1')).toBe('');
    expect(await janela(LISTA_USUARIOS, '/core/usuarios', `editar=${ID}`)).toBe('');
    expect(api.registro).not.toHaveBeenCalled();
  });
});

describe('cadastros com janela (opt-in no descritor)', () => {
  it('Clientes, Filiais e Condições declaram o nome e o aviso, com o gênero certo', async () => {
    const { LISTA_CLIENTES } = await import('@/lib/telas/cadastros');
    expect(LISTA_CLIENTES.cadastro?.janela).toEqual({ nome: 'cliente', salvo: 'Cliente salvo.' });
    expect(LISTA_FILIAIS.cadastro?.janela).toEqual({ nome: 'filial', salvo: 'Filial salva.' });
    expect(LISTA_TABELAS_PRECO.cadastro?.janela).toEqual({ nome: 'tabela de preço', salvo: 'Tabela de preço salva.' });
    expect(LISTA_TABELAS_PRECO.cadastro?.janelaPropria).toBe(true); // janela própria em abas (Dados cadastrais + Itens de preço)
    expect(LISTA_CONDICOES.cadastro?.janela).toEqual({ nome: 'condição', salvo: 'Condição salva.' }); // um nome só: "Editar condição", "Nova condição", "Condição salva."
    expect(LISTA_CONDICOES.novo?.rotulo).toBe('Nova condição');
  });

  it('Editar a filial abre "Editar filial" (a rota do formulário vem do descritor, igual à página)', async () => {
    api.registro.mockResolvedValue({ id: ID, cnpj: '11222333000181', razao_social: 'Matriz Ltda', nome_fantasia: null, ie: '1', crt: '3', regime_pis_cofins: 'nao_cumulativo', industrial_ipi: false, endereco: { logradouro: 'Rua A', numero: '10', bairro: 'Centro', municipio_ibge: '1302603', uf: 'AM', cep: '69000000' }, padrao: true, emissora: true, nfe_serie: 1, nfe_numero_inicial: 77, external_id: null, inativo: false });
    const h = await janela(LISTA_FILIAIS, '/cadastros/filiais', `editar=${ID}`);
    expect(h).toContain('>Editar filial</h2>');
    expect(h).toContain('value="Matriz Ltda"');
  });
});
