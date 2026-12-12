import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Resultado } from '@macuxierp/ui';
import { textoTodos } from '@/lib/descritor/lista';
import { LISTA_CLIENTES } from '@/lib/telas/cadastros';
import { FormularioGenerico } from './formulario-generico';
import { TabelaVista } from './ui-cliente';

// Resultado do envio fixado por teste: renderToStaticMarkup não envia o formulário.
const envio = vi.hoisted(() => ({ resultado: null as Resultado | null }));
vi.mock('@macuxierp/ui', async (original) => {
  const m = await original<typeof import('@macuxierp/ui')>();
  return { ...m, useResultado: () => [envio.resultado, 1, vi.fn(), vi.fn()] as ReturnType<typeof m.useResultado> };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/app/(shell)/[modulo]/[...pagina]/acoes', () => ({ escrever: vi.fn() }));

describe('formulário do novo pedido (T-0021 rodada 2)', () => {
  it('mostra o total do pedido logo acima do botão "Lançar pedido"', () => {
    const h = renderToStaticMarkup(<FormularioGenerico rota="/pedido/pedidos/novo" opcoes={{}} produtos={[]} />);
    const total = h.indexOf('data-testid="total-pedido"');
    expect(total).toBeGreaterThan(-1);
    expect(h).toMatch(/Total do pedido:[^]*R\$.0,00/);
    expect(total).toBeLessThan(h.indexOf('Lançar pedido'));
    expect(h.indexOf('Lançar pedido') - total).toBeLessThan(400);
  });
  it('os itens têm a legenda "Itens do pedido" e os botões usam as classes do botoes.css', () => {
    const h = renderToStaticMarkup(<FormularioGenerico rota="/pedido/pedidos/novo" opcoes={{}} produtos={[]} />);
    expect(h).toMatch(/<caption[^>]*>Itens do pedido<\/caption>/);
    expect(h).toContain('class="mx-botao"');
    expect(h).toContain('mx-botao-secundario');
    expect(h).not.toContain('btn');
  });
});

describe('editar pedido (T-0126)', () => {
  it('abre com os valores e os itens do pedido, botão "Salvar alterações" e Cancelar volta ao detalhe', () => {
    const P = '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
    const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
    const h = renderToStaticMarkup(
      <FormularioGenerico rota="/pedido/pedidos/:id/editar" opcoes={{}} produtos={[{ valor: P, rotulo: 'Água' }]} aberto={{ id: ID, valores: { observacao: 'Entregar cedo' }, original: {}, versao: 'v1', itens: [{ produto_id: P, quantidade: '2', preco: '5,00', desconto: '' }] }} />,
    );
    expect(h).toContain('Entregar cedo');
    expect(h).toContain('Salvar alterações');
    expect(h).toContain(`href="/pedido/pedidos/${ID}"`);
    expect(h).toMatch(/Total do pedido:[^]*10,00/);
  });
});

describe('filtros e selo da lista', () => {
  it('"Todas" para filtro feminino e "Todos" para os demais', () => {
    expect(textoTodos('Filial')).toBe('Todas');
    expect(textoTodos('Status')).toBe('Todos');
    expect(textoTodos('Cliente')).toBe('Todos');
  });
  it('SYS-07: a situação normal fica em texto limpo e só a exceção (Inativo) vira selo', () => {
    const selos = LISTA_CLIENTES.selos?.({ inativo: false }, 'America/Manaus');
    expect(selos?.inativo).toEqual([]);
    expect(LISTA_CLIENTES.selos?.({ inativo: true }, 'America/Manaus')?.inativo?.[0]).toEqual({ texto: 'Inativo', tom: 'neutro' });
  });
  it('dinheiro e número ficam sem quebra de linha', () => {
    const h = renderToStaticMarkup(<TabelaVista colunas={[{ id: 't', rotulo: 'Total', tipo: 'dinheiro' }]} vazio="" linhas={[{ chave: '1', celulas: { t: 'R$ 1.234,56' } }]} />);
    expect(h).toContain('class="sem-quebra"');
  });
});

describe('grade de 12 colunas do formulário (T-0121, regra 11)', () => {
  it('campo curto, médio, longo e largo; contêiner sem teto e h1 em azul-noite', async () => {
    const { larguraDoCampo } = await import('./formulario-generico');
    const { readFileSync } = await import('node:fs');
    expect(larguraDoCampo({ nome: 'cep', tipo: 'texto' })).toBe(' campo-curto');
    expect(larguraDoCampo({ nome: 'validade', tipo: 'data' })).toBe(' campo-curto');
    expect(larguraDoCampo({ nome: 'filial_id', tipo: 'cadastro' })).toBe(' campo-medio');
    expect(larguraDoCampo({ nome: 'razao_social', tipo: 'texto' })).toBe('');
    expect(larguraDoCampo({ nome: 'observacao', tipo: 'area' })).toBe(' campo-largo');
    expect(larguraDoCampo({ nome: 'nfe_serie', tipo: 'texto' })).toBe(' campo-medio');
    expect(larguraDoCampo({ nome: 'nfe_numero_inicial', tipo: 'texto' })).toBe(' campo-medio');
    expect(larguraDoCampo({ nome: 'serie', tipo: 'texto' })).toBe(' campo-curto');
    expect(larguraDoCampo({ nome: 'end_numero', tipo: 'texto' })).toBe(' campo-curto');
    expect(larguraDoCampo({ nome: 'numeroso', tipo: 'texto' })).toBe('');
    expect(larguraDoCampo({ nome: 'cep', tipo: 'texto', colunas: 3 })).toBe(' campo-col-3');
    const css = readFileSync(`${__dirname}/../../app/globals.css`, 'utf8');
    expect(css).not.toMatch(/\.conteudo \{[^}]*max-width/);
    expect(css).toMatch(/\.conteudo h1 \{[^}]*azul-noite[^}]*margin: 0 0 4px/);
    expect(css).toMatch(/\.formulario \{ display: grid; grid-template-columns: repeat\(12/);
  });
});

describe('erro de campo que não está no formulário (v0.3.32)', () => {
  it('cliente_ids (campo que o formulário não tem) sobe ao topo do formulário, em alerta, no lugar de "Dados inválidos"', () => {
    const h = renderToStaticMarkup(<FormularioGenerico rota="/cadastros/condicoes-pagamento/novo" opcoes={{}} produtos={[]} errosIniciais={{ cliente_ids: 'Nenhum cliente para transferir' }} />);
    expect(h).toMatch(/role="alert"[^]*Nenhum cliente para transferir/);
    expect(h).not.toContain('Dados inválidos');
    expect(h).not.toContain('erro-campo');
    expect(h.indexOf('Nenhum cliente para transferir')).toBeLessThan(h.indexOf('barra-acoes'));
  });
  it('erro de campo oculto por mostrarSe sobe ao topo (não há campo para mostrá-lo)', () => {
    const campos = [
      { nome: 'observacao', rotulo: 'Observação', tipo: 'texto' as const },
      { nome: 'escondido', rotulo: 'Escondido', tipo: 'texto' as const, mostrarSe: () => false },
    ];
    const h = renderToStaticMarkup(<FormularioGenerico rota="/pedido/pedidos/novo" opcoes={{}} produtos={[]} campos={campos} errosIniciais={{ escondido: 'Informe o escondido', observacao: 'Texto longo demais' }} />);
    expect(h).toMatch(/role="alert"[^]*Informe o escondido/);
    expect(h).toMatch(/class="erro-campo"[^>]*>Texto longo demais/);
    expect(h).not.toMatch(/class="erro-campo"[^>]*>Informe o escondido/);
  });
  it('erro de campo que existe continua embaixo do campo', () => {
    const h = renderToStaticMarkup(<FormularioGenerico rota="/pedido/pedidos/novo" opcoes={{}} produtos={[]} errosIniciais={{ observacao: 'Texto longo demais' }} />);
    expect(h).toMatch(/class="erro-campo"[^>]*>Texto longo demais/);
    expect(h.indexOf('Texto longo demais')).toBeGreaterThan(h.indexOf('<label'));
  });
});

describe('erro órfão com resultado do envio (v0.3.33)', () => {
  const erros = { cliente_ids: 'Nenhum cliente para transferir.' };
  const conta = (h: string, t: string) => h.split(t).length - 1;
  it('órfão + 422 genérico "Dados inválidos": um erro só, o do topo', () => {
    envio.resultado = { tom: 'erro', texto: 'Dados inválidos' };
    const h = renderToStaticMarkup(<FormularioGenerico rota="/cadastros/condicoes-pagamento/novo" opcoes={{}} produtos={[]} errosIniciais={erros} />);
    expect(conta(h, 'Nenhum cliente para transferir.')).toBe(1);
    expect(h).not.toContain('Dados inválidos');
  });
  it('órfão + mensagem geral específica: as duas aparecem', () => {
    envio.resultado = { tom: 'erro', texto: 'Outra pessoa alterou o registro.' };
    const h = renderToStaticMarkup(<FormularioGenerico rota="/cadastros/condicoes-pagamento/novo" opcoes={{}} produtos={[]} errosIniciais={erros} />);
    expect(h).toContain('Nenhum cliente para transferir.');
    expect(h).toContain('Outra pessoa alterou o registro.');
    envio.resultado = null;
  });
});

describe('botão Buscar CEP no FormularioGenerico (BKO)', () => {
  it('exibe Buscar CEP em formulários com end_cep + campos de endereço, desabilitado sem 8 dígitos e habilitado com 8 dígitos', () => {
    const hVazio = renderToStaticMarkup(<FormularioGenerico rota="/cadastros/clientes/novo" opcoes={{}} produtos={[]} perfil="gerente" />);
    expect(hVazio).toContain('class="campo-cep-linha"');
    expect(hVazio).toMatch(/<button type="button" class="mx-botao-secundario botao-buscar-cep" disabled="">Buscar CEP<\/button>/);

    const hComCep = renderToStaticMarkup(
      <FormularioGenerico
        rota="/cadastros/clientes/novo"
        opcoes={{}}
        produtos={[]}
        perfil="gerente"
        copia={{ end_cep: '69005-010' }}
      />,
    );
    expect(hComCep).toMatch(/<button type="button" class="mx-botao-secundario botao-buscar-cep">Buscar CEP<\/button>/);
  });

  it('não exibe Buscar CEP em formulários sem campos de endereço', () => {
    const h = renderToStaticMarkup(<FormularioGenerico rota="/pedido/pedidos/novo" opcoes={{}} produtos={[]} />);
    expect(h).not.toContain('Buscar CEP');
  });
});

describe('IE + checkbox Isento e Tipo de empresa (Porte) no FormularioGenerico (BKO)', () => {
  it('exibe checkbox Isento na linha da IE em Clientes, iniciando marcado e input desabilitado quando ie=ISENTO ou ind_ie_dest=2', () => {
    const hContribuinte = renderToStaticMarkup(
      <FormularioGenerico
        rota="/cadastros/clientes/novo"
        opcoes={{}}
        produtos={[]}
        perfil="gerente"
        copia={{ tipo_pessoa: 'PJ', ie: '012345679', ind_ie_dest: '1' }}
      />,
    );
    expect(hContribuinte).toContain('class="campo-ie-linha"');
    expect(hContribuinte).toContain('id="campo-ie-isento"');
    expect(hContribuinte).not.toMatch(/id="campo-ie-isento"[^>]*checked=""/);
    expect(hContribuinte).toContain('Tipo de empresa (Porte)');
    expect(hContribuinte).toContain('Selecione...');
    expect(hContribuinte).toContain('MEI — Microempreendedor Individual');

    const hIsentoPorInd = renderToStaticMarkup(
      <FormularioGenerico
        rota="/cadastros/clientes/novo"
        opcoes={{}}
        produtos={[]}
        perfil="gerente"
        copia={{ tipo_pessoa: 'PJ', ie: '', ind_ie_dest: '2' }}
      />,
    );
    expect(hIsentoPorInd).toMatch(/id="campo-ie-isento"[^>]*checked=""/);
    expect(hIsentoPorInd).toMatch(/id="campo-ie"[^>]*placeholder="—"/);
    expect(hIsentoPorInd).toMatch(/id="campo-ie"[^>]*value=""[^>]*disabled=""|id="campo-ie"[^>]*disabled=""[^>]*value=""/);
    expect(hIsentoPorInd).not.toMatch(/id="campo-ie"[^>]*value="ISENTO"/);
  });

  it('oculta Tipo de empresa (Porte) para cliente PF e não exibe checkbox Isento em Filial (RN-CAD-02)', () => {
    const hPf = renderToStaticMarkup(
      <FormularioGenerico
        rota="/cadastros/clientes/novo"
        opcoes={{}}
        produtos={[]}
        perfil="gerente"
        copia={{ tipo_pessoa: 'PF', ind_ie_dest: '9' }}
      />,
    );
    expect(hPf).not.toContain('Tipo de empresa (Porte)');
    expect(hPf).toContain('id="campo-ie-isento"');

    const hFilial = renderToStaticMarkup(
      <FormularioGenerico rota="/cadastros/filiais/novo" opcoes={{}} produtos={[]} perfil="administrador" />,
    );
    expect(hFilial).not.toContain('campo-ie-isento');
  });
});


describe('ERP-UX-08 · abas de cadastro', () => {
  it('exibe o endereço com erro e mantém os demais painéis montados', () => {
    const h = renderToStaticMarkup(<FormularioGenerico rota="/cadastros/clientes/novo" perfil="administrador" opcoes={{}} produtos={[]} errosIniciais={{ end_cep: 'CEP inválido' }} />);
    expect(h.match(/role="tabpanel"/g)).toHaveLength(3);
    expect(h).toMatch(/<button[^>]*aria-selected="true"[^>]*>Endereço<\/button>/);
    expect(h).toContain('Dados cadastrais');
    expect(h).toContain('Comercial');
    expect(h.match(/id="campo-end_cep"/g)).toHaveLength(1);
    expect(h).toContain('CEP inválido');
  });

  it('abre a aba do campo de unidade com erro e conserva os dados e o fiscal', () => {
    const h = renderToStaticMarkup(<FormularioGenerico rota="/cadastros/produtos/novo" perfil="administrador" opcoes={{}} produtos={[]} errosIniciais={{ ean: 'EAN inválido' }} />);
    expect(h.match(/role="tabpanel"/g)).toHaveLength(3);
    expect(h).toMatch(/<button[^>]*aria-selected="true"[^>]*>Unidades<\/button>/);
    expect(h).toContain('Fiscal');
    expect(h.match(/id="campo-ean"/g)).toHaveLength(1);
    expect(h).toContain('EAN inválido');
  });
});
