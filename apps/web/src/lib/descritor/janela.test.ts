/** Janela do cadastro (T-0147): o estado vive na URL, junto dos filtros; parte pura. */
import { describe, expect, it } from 'vitest';
import { NOVA_FILIAL, NOVO_CLIENTE } from '../telas/cadastros';
import { NOVA_CONDICAO } from '../telas/cadastros-outros/condicoes';
import { acoesDoCadastro } from './cadastro';
import { janelaDoLink, alvoDaUrl, classeDoFormulario, rotaDoFormulario, tamanhoDaJanela, tituloDaJanela, urlDaJanela } from './janela';
import type { CadastroDaLista } from './tipos';

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const OUTRO = '7a9c1e22-1b0e-4a52-9d3c-4a6b8e2f1c71';
const q = (s: string) => new URLSearchParams(s);

describe('alvoDaUrl', () => {
  it('?editar=<uuid> edita; ?novo=1 abre em branco; ?novo=1&de=<uuid> duplica', () => {
    expect(alvoDaUrl(q(`editar=${ID}`))).toEqual({ editar: ID });
    expect(alvoDaUrl(q('novo=1'))).toEqual({ novo: true });
    expect(alvoDaUrl(q(`novo=1&de=${ID}`))).toEqual({ novo: true, de: ID });
  });

  it('valor inválido não abre janela: editar sem UUID inteiro, novo diferente de 1, de que não é UUID (abre o novo em branco)', () => {
    expect(alvoDaUrl(q('editar=x'))).toBeUndefined();
    expect(alvoDaUrl(q(`editar=${ID}/..`))).toBeUndefined();
    expect(alvoDaUrl(q('editar='))).toBeUndefined();
    expect(alvoDaUrl(q('novo=0'))).toBeUndefined();
    expect(alvoDaUrl(q('novo=true'))).toBeUndefined();
    expect(alvoDaUrl(q(`de=${ID}`))).toBeUndefined(); // `de` sozinho não abre nada
    expect(alvoDaUrl(q('novo=1&de=../../x'))).toEqual({ novo: true });
    expect(alvoDaUrl(q(''))).toBeUndefined();
  });

  it('editar vence novo quando vêm os dois', () => {
    expect(alvoDaUrl(q(`novo=1&editar=${ID}`))).toEqual({ editar: ID });
  });
});

describe('urlDaJanela', () => {
  it('abre na própria lista e preserva os filtros (ordem estável das chaves)', () => {
    expect(urlDaJanela('/cadastros/clientes', { busca: 'bar', inativos: 'true' }, { editar: ID })).toBe(`/cadastros/clientes?busca=bar&editar=${ID}&inativos=true`);
    expect(urlDaJanela('/cadastros/clientes', {}, { novo: true })).toBe('/cadastros/clientes?novo=1');
    expect(urlDaJanela('/cadastros/clientes', { busca: 'bar' }, { novo: true, de: ID })).toBe(`/cadastros/clientes?busca=bar&de=${ID}&novo=1`);
  });

  it('sem alvo é a lista sem a janela: fechar tira só os parâmetros dela, os filtros ficam', () => {
    expect(urlDaJanela('/cadastros/clientes', { busca: 'bar' })).toBe('/cadastros/clientes?busca=bar');
    expect(urlDaJanela('/cadastros/clientes', {})).toBe('/cadastros/clientes');
  });
});

describe('classe do formulário em grade', () => {
  it('só a condição de pagamento ganha formulario--alinhar-base', () => {
    expect(classeDoFormulario(NOVA_CONDICAO)).toBe('formulario formulario--alinhar-base');
    expect(classeDoFormulario(NOVA_FILIAL)).toBe('formulario');
    expect(classeDoFormulario(NOVO_CLIENTE)).toBe('formulario');
  });
});

describe('rota, tamanho e título', () => {
  const c: CadastroDaLista = { editar: (l) => `/cadastros/clientes/${String(l.id)}`, permissoes: {}, janela: { nome: 'cliente', salvo: 'Cliente salvo.' } };
  it('a rota do formulário é a da página antiga: editar(linha) ou a do "+ Novo"', () => {
    expect(rotaDoFormulario(c, '/cadastros/clientes/novo', { editar: ID })).toBe(`/cadastros/clientes/${ID}`);
    expect(rotaDoFormulario(c, '/cadastros/clientes/novo', { novo: true, de: OUTRO })).toBe('/cadastros/clientes/novo');
    expect(rotaDoFormulario({ permissoes: {} }, '/x/novo', { editar: ID })).toBeUndefined();
    expect(rotaDoFormulario(c, undefined, { editar: ID })).toBe(`/cadastros/clientes/${ID}`); // o Editar não precisa do "+ Novo"
  });

  it('média (640 px) até 6 campos; grande (960 px) com mais: Condição é grande só pela opção explícita, Cliente e Filial são grandes', () => {
    const campos = (n: number) => Array.from({ length: n }, (_, i) => ({ nome: `c${i}`, rotulo: 'C', tipo: 'texto' as const }));
    expect(tamanhoDaJanela({ campos: campos(6) }, 'gerente')).toBe('media');
    expect(tamanhoDaJanela({ campos: campos(7) }, 'gerente')).toBe('grande');
    expect(tamanhoDaJanela(NOVA_CONDICAO, 'administrador')).toBe('grande'); // `tamanho: 'grande'` do descritor
    expect(tamanhoDaJanela({ campos: campos(3), tamanho: 'grande' }, 'gerente')).toBe('grande');
    expect(tamanhoDaJanela(NOVO_CLIENTE, 'administrador')).toBe('grande');
    expect(tamanhoDaJanela(NOVA_FILIAL, 'administrador')).toBe('grande');
  });

  it('os campos que valem são os do perfil (camposDoPerfil), não os do perfil menos privilegiado', () => {
    const t = { campos: [], camposDoPerfil: (p: string) => Array.from({ length: p === 'administrador' ? 9 : 2 }, (_, i) => ({ nome: `c${i}`, rotulo: 'C', tipo: 'texto' as const })) };
    expect(tamanhoDaJanela(t, 'administrador')).toBe('grande');
    expect(tamanhoDaJanela(t, 'leitura')).toBe('media');
  });

  it('título: "Editar <cadastro>" na edição e o rótulo da lista no novo (o gênero vem do descritor)', () => {
    expect(tituloDaJanela({ editar: ID }, 'cliente', 'Novo cliente')).toBe('Editar cliente');
    expect(tituloDaJanela({ novo: true }, 'filial', 'Nova filial')).toBe('Nova filial');
  });
});

describe('Editar e Duplicar da linha abrem a janela (acoesDoCadastro)', () => {
  const cadastro: CadastroDaLista = {
    editar: (l) => `/cadastros/clientes/${String(l.id)}`, duplicar: (l) => `/cadastros/clientes/novo?de=${String(l.id)}`,
    excluir: { caminho: '/v1/cadastros/clientes/:id' }, permissoes: {}, janela: { nome: 'cliente', salvo: 'Cliente salvo.' },
  };
  const daJanela = (a: Parameters<typeof urlDaJanela>[2]) => urlDaJanela('/cadastros/clientes', { busca: 'bar' }, a);

  it('com `janela` declarada, Editar e Duplicar vão à própria lista, com os filtros', () => {
    const { principal, menu } = acoesDoCadastro(cadastro, { id: ID }, 'gerente', daJanela);
    expect(principal?.rota).toBe(`/cadastros/clientes?busca=bar&editar=${ID}`);
    expect(menu.find((a) => a.rotulo === 'Duplicar')?.rota).toBe(`/cadastros/clientes?busca=bar&de=${ID}&novo=1`);
  });

  it('sem `janela` no cadastro (ou sem a URL da lista) as ações vão à página, como antes', () => {
    const { janela: _j, ...semJanela } = cadastro;
    expect(acoesDoCadastro(semJanela, { id: ID }, 'gerente', daJanela).principal?.rota).toBe(`/cadastros/clientes/${ID}`);
    expect(acoesDoCadastro(cadastro, { id: ID }, 'gerente').principal?.rota).toBe(`/cadastros/clientes/${ID}`);
  });
});

describe('links de cadastro antigos (ERP-UX-03)', () => {
  it.each(['clientes', 'filiais', 'produtos', 'tabelas-preco', 'condicoes-pagamento'])('abre %s em popup e preserva a busca', (recurso) => {
    const lista = '/cadastros/' + recurso;
    const busca = new URLSearchParams('q=a+b&novo=1&de=' + OUTRO);
    expect(janelaDoLink(lista + '/:id', ID, busca)).toBe(lista + '?q=a+b&editar=' + ID);
    expect(janelaDoLink(lista + '/novo', undefined, busca)).toBe(lista + '?q=a+b&novo=1&de=' + OUTRO);
    expect(janelaDoLink(lista + '/:id', 'invalido', busca)).toBeUndefined();
  });
  it('abre inclusões e preserva consultas e documentos', () => {
    const busca = new URLSearchParams('editar=' + ID);
    expect(janelaDoLink('/pedido/pedidos/novo', undefined, busca)).toBe('/pedido/pedidos?novo=1');
    expect(janelaDoLink('/acesso/usuarios/novo', undefined, busca)).toBe('/acesso/usuarios?novo=1');
    expect(janelaDoLink('/pedido/pedidos/:id/editar', ID, busca)).toBe('/pedido/pedidos?editar=' + ID);
    expect(janelaDoLink('/pedido/pedidos/:id', ID, busca)).toBeUndefined();
    expect(janelaDoLink('/faturamento/notas/:id', ID, busca)).toBeUndefined();
    expect(janelaDoLink('/fiscal/regras-fiscais/:id', ID, busca)).toBe('/fiscal/regras-fiscais?editar=' + ID);
    expect(janelaDoLink('/fiscal/regras-fiscais/nova', undefined, busca)).toBe('/fiscal/regras-fiscais?novo=1');
  });
});
