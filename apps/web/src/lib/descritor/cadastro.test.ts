import { describe, expect, it } from 'vitest';
import type { CadastroDaLista } from './tipos';
import { acoesDoCadastro, executorDoCadastro, unirExecutores } from './cadastro';

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const linha = { id: ID, razao_social: 'Bar do Zé Ltda' };
const completo: CadastroDaLista = {
  editar: (l) => `/cadastros/clientes/${String(l.id)}`,
  duplicar: (l) => `/cadastros/clientes/novo?copiar=${String(l.id)}`,
  excluir: { caminho: '/v1/cadastros/clientes/:id' },
  permissoes: { editar: 'cadastros.cliente.editar', duplicar: 'cadastros.cliente.editar', excluir: 'cadastros.cliente.editar' },
};

describe('padrão de cadastro: Editar + Ações (T-0147)', () => {
  it('Editar é a principal à vista; o menu leva Duplicar e, por último, Excluir (perigo)', () => {
    const { principal, menu } = acoesDoCadastro(completo, linha, 'gerente');
    expect(principal).toMatchObject({ rotulo: 'Editar', rota: `/cadastros/clientes/${ID}`, entrada: 'nenhum' });
    expect(menu.map((a) => a.rotulo)).toEqual(['Duplicar', 'Excluir']);
    expect(menu[0]).toMatchObject({ rota: `/cadastros/clientes/novo?copiar=${ID}` });
    expect(menu[0]?.destrutivo).toBeFalsy();
    expect(menu[1]).toMatchObject({ metodo: 'DELETE', caminho: `/v1/cadastros/clientes/${ID}`, destrutivo: true, entrada: 'confirmar', rotuloConfirmar: 'Excluir ou inativar' });
  });

  it('sem Duplicar declarado, o item some (não fica desabilitado)', () => {
    const { duplicar: _, ...semDuplicar } = completo;
    const { menu } = acoesDoCadastro(semDuplicar, linha, 'gerente');
    expect(menu.map((a) => a.rotulo)).toEqual(['Excluir']);
    expect(menu.some((a) => a.desabilitada)).toBe(false);
  });

  it('o diálogo do Excluir explica que o registro com movimento é inativado, não apagado; a linha não diz se tem movimento, então o botão cobre os dois desfechos', () => {
    const excluir = acoesDoCadastro(completo, linha, 'gerente').menu.at(-1)!;
    expect(excluir.aviso).toMatch(/pedidos ou notas/);
    expect(excluir.aviso).toBe('Tem pedidos ou notas: será inativado, não apagado.');
    expect(excluir.rotuloConfirmar).toBe('Excluir ou inativar');
    expect(excluir.textoCarregando).toBe('Processando…');
  });

  it('o título do diálogo pode vir do módulo, com o nome da linha', () => {
    const c: CadastroDaLista = { ...completo, excluir: { caminho: '/v1/cadastros/clientes/:id', titulo: (l) => `Excluir ${String(l.razao_social)}?` } };
    expect(acoesDoCadastro(c, linha, 'gerente').menu.at(-1)?.tituloDialogo).toBe('Excluir Bar do Zé Ltda?');
  });

  it('cada ação só aparece com a permissão da tela; sem nenhuma, nada aparece', () => {
    const so = (editar: boolean, outras: boolean): CadastroDaLista => ({ ...completo, permissoes: { editar: editar ? 'cadastros.cliente.editar' : 'core.usuario.gerir', duplicar: outras ? 'cadastros.cliente.editar' : 'core.usuario.gerir', excluir: outras ? 'cadastros.cliente.editar' : 'core.usuario.gerir' } });
    const leitura = acoesDoCadastro(so(true, true), linha, 'leitura');
    expect(leitura.principal).toBeUndefined();
    expect(leitura.menu).toEqual([]);
    const soEditar = acoesDoCadastro(so(true, false), linha, 'gerente');
    expect(soEditar.principal?.rotulo).toBe('Editar');
    expect(soEditar.menu).toEqual([]);
    const semEditar = acoesDoCadastro(so(false, true), linha, 'gerente');
    expect(semEditar.principal).toBeUndefined();
    expect(semEditar.menu.map((a) => a.rotulo)).toEqual(['Duplicar', 'Excluir']);
  });

  it('o Excluir pode vir desligado, com o motivo escrito (ex.: tabela padrão); sem motivo, vem ligado', () => {
    const c = (motivo: string | undefined): CadastroDaLista => ({ ...completo, excluir: { caminho: '/v1/cadastros/clientes/:id', desabilitada: () => motivo } });
    expect(acoesDoCadastro(c('A tabela padrão não se exclui.'), linha, 'gerente').menu.at(-1)).toMatchObject({ id: 'cadastro-excluir', desabilitada: 'A tabela padrão não se exclui.' });
    expect(acoesDoCadastro(c(undefined), linha, 'gerente').menu.at(-1)?.desabilitada).toBeUndefined();
  });

  it('o executor declara só a escrita DELETE da exclusão, valida sem corpo e gera uma chave por chamada', () => {
    const e = executorDoCadastro(completo);
    expect(e.escritas).toEqual([{ metodo: 'DELETE', caminho: '/v1/cadastros/clientes/:id' }]);
    expect(e.validarAcao({} as never, { texto: '' })).toEqual({ ok: true });
    expect(e.novaChave()).not.toBe(e.novaChave());
    const { excluir: _, ...semExcluir } = completo;
    expect(executorDoCadastro(semExcluir).escritas).toEqual([]);
  });

  it('une com o executor da lista: soma as escritas e valida pelo dono da ação', () => {
    const outro = { validarAcao: () => ({ ok: false as const, erro: 'x' }), escritas: [{ metodo: 'POST' as const, caminho: '/v1/x' }], novaChave: () => 'k' };
    const u = unirExecutores(executorDoCadastro(completo), outro);
    expect(u.escritas).toHaveLength(2);
    expect(u.validarAcao({ id: 'cadastro-excluir' } as never, { texto: '' })).toEqual({ ok: true });
    expect(u.validarAcao({ id: 'outra' } as never, { texto: '' })).toEqual({ ok: false, erro: 'x' });
  });
});
