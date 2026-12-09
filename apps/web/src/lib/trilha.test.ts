import { describe, expect, it } from 'vitest';
import { EU_FALSO_TODOS } from './falso';
import { agruparMenu } from './grupos-menu';
import { MANIFESTOS } from './manifestos';
import { montarMenu } from './menu';
import { PAGINAS_REGISTRADAS, ROTAS_SEM_TELA, paginaVisivel } from './paginas';
import { comQueryGuardada, montarTrilha, queryDaLista, TELAS_AVULSAS, type GrupoTrilha, type TelaForaDoMenu } from './trilha';
import { rotaParametros, SECOES_PARAMETROS } from './parametros';
import { paraPublica, ROTA_LICENCAS_DO_MODULO, tituloBko } from './rotas-bko';
import { telasForaDoMenu } from './trilha-dados';

// Menu pequeno e à mão, para os casos de borda.
const GRUPOS: GrupoTrilha[] = [
  { nome: 'Empresa', itens: [{ rotulo: 'Dados cadastrais', href: '/empresa/dados-cadastrais' }, { rotulo: 'Licenças', href: '/empresa/licencas' }] },
  { nome: 'Acesso', itens: [{ rotulo: 'Usuários', href: '/acesso/usuarios' }, { rotulo: 'Auditoria', href: '/acesso/auditoria' }] },
  { nome: 'Parâmetros', itens: [{ rotulo: 'Geral', href: '/parametros/geral' }, { rotulo: 'Carteira', href: '/parametros/carteira' }] },
  { nome: 'Faturamento', itens: [{ rotulo: 'Notas fiscais', href: '/faturamento/notas' }] },
  { nome: 'Vendas', itens: [{ rotulo: 'Pedidos', href: '/pedido/pedidos' }] },
];
const FORA: TelaForaDoMenu[] = [
  { rota: '/faturamento/notas/:id', titulo: 'Nota fiscal', origem: '/faturamento/notas' },
  { rota: '/pedido/pedidos/novo', titulo: 'Novo pedido', origem: '/pedido/pedidos' },
  { rota: '/pedido/pedidos/:id', titulo: 'Pedido', origem: '/pedido/pedidos' },
  { rota: '/acesso/usuarios/novo', titulo: 'Novo usuário', origem: '/acesso/usuarios' },
];

describe('T-0149: trilha da tela atual', () => {
  it('grupo › item: o grupo é link para o 1º item e o último é a tela atual, sem link', () => {
    expect(montarTrilha('/acesso/usuarios', GRUPOS, FORA)).toEqual([{ rotulo: 'Acesso' }, { rotulo: 'Usuários' }]);
  });
  it('nível que levaria à própria tela fica sem link: o grupo no 1º item dele', () => {
    expect(montarTrilha('/faturamento/notas', GRUPOS, FORA)).toEqual([{ rotulo: 'Faturamento' }, { rotulo: 'Notas fiscais' }]);
    expect(montarTrilha('/pedido/pedidos', GRUPOS, FORA)).toEqual([{ rotulo: 'Vendas' }, { rotulo: 'Pedidos' }]);
  });
  it('grupo com o nome do item sai: não vira "Integração › Integração"', () => {
    const g: GrupoTrilha[] = [{ nome: 'Integração', itens: [{ rotulo: 'Integração', href: '/empresa/integracao' }] }];
    expect(montarTrilha('/empresa/integracao', g, [])).toEqual([{ rotulo: 'Integração' }]);
  });
  it('só o último nível fica sem link, e nenhum nível leva à própria tela', () => {
    for (const caminho of ['/acesso/auditoria', '/faturamento/notas/abc', '/pedido/pedidos/novo', '/acesso/usuarios/novo']) {
      const t = montarTrilha(caminho, GRUPOS, FORA);
      expect(t.length).toBeGreaterThanOrEqual(2);
      expect(t.slice(0, -1).every((m) => m.href)).toBe(true);
      expect(t.at(-1)?.href).toBeUndefined();
      expect(t.some((m) => m.href === caminho)).toBe(false);
    }
  });
  it('detalhe: grupo › item da lista (link) › título da página (atual)', () => {
    expect(montarTrilha('/faturamento/notas/7f0e', GRUPOS, FORA)).toEqual([
      { rotulo: 'Faturamento', href: '/faturamento/notas' },
      { rotulo: 'Notas fiscais', href: '/faturamento/notas' },
      { rotulo: 'Nota fiscal' },
    ]);
    expect(montarTrilha('/acesso/usuarios/novo', GRUPOS, FORA)).toEqual([
      { rotulo: 'Acesso', href: '/acesso/usuarios' },
      { rotulo: 'Usuários', href: '/acesso/usuarios' },
      { rotulo: 'Novo usuário' },
    ]);
  });
  it('novo × detalhe: a rota exata vence a com parâmetro', () => {
    expect(montarTrilha('/pedido/pedidos/novo', GRUPOS, FORA).at(-1)).toEqual({ rotulo: 'Novo pedido' });
    expect(montarTrilha('/pedido/pedidos/abc-123', GRUPOS, FORA).at(-1)).toEqual({ rotulo: 'Pedido' });
  });
  it('título igual ao rótulo do item não repete o nível', () => {
    const t = montarTrilha('/faturamento/notas/x', GRUPOS, [{ rota: '/faturamento/notas/:id', titulo: 'Notas fiscais', origem: '/faturamento/notas' }]);
    expect(t).toEqual([{ rotulo: 'Faturamento', href: '/faturamento/notas' }, { rotulo: 'Notas fiscais' }]);
  });
  it('detalhe sem o item no menu do perfil cai no que o prefixo acha; sem nada, trilha vazia', () => {
    const semFaturamento = GRUPOS.filter((g) => g.nome !== 'Faturamento');
    expect(montarTrilha('/faturamento/notas/7f0e', semFaturamento, FORA)).toEqual([]);
    expect(montarTrilha('/rota/que/nao/existe', GRUPOS, FORA)).toEqual([]);
    expect(montarTrilha('/pedido/pedidos/abc', semFaturamento, FORA).at(-1)).toEqual({ rotulo: 'Pedido' });
  });
  it('telas avulsas: só o nome da tela', () => {
    expect(montarTrilha('/perfil', GRUPOS, FORA)).toEqual([{ rotulo: 'Meu perfil' }]);
    expect(montarTrilha('/senha', GRUPOS, FORA)).toEqual([{ rotulo: 'Alterar senha' }]);
    expect(montarTrilha('/suporte', GRUPOS, FORA)).toEqual([{ rotulo: 'Suporte técnico' }]);
    expect(TELAS_AVULSAS.map((t) => t.rota)).toEqual(['/perfil', '/senha', '/suporte']);
  });
  it('início e Empresa › Licenças (a antiga /licencas não existe mais: 308 para /empresa/licencas)', () => {
    expect(montarTrilha('/', GRUPOS, FORA)).toEqual([{ rotulo: 'Início' }]);
    expect(montarTrilha('/plataforma/inicio', GRUPOS, FORA)).toEqual([{ rotulo: 'Início' }]);
    expect(montarTrilha('/empresa/licencas', GRUPOS, FORA)).toEqual([{ rotulo: 'Empresa', href: '/empresa/dados-cadastrais' }, { rotulo: 'Licenças' }]);
    expect(montarTrilha('/licencas', GRUPOS, FORA)).toEqual([]);
  });
  it('ignora a query, o hash e a barra final', () => {
    expect(montarTrilha('/acesso/usuarios/?busca=ana#x', GRUPOS, FORA)).toEqual(montarTrilha('/acesso/usuarios', GRUPOS, FORA));
  });
  it('perfil que não vê o grupo não ganha trilha dele', () => {
    const soVendas = GRUPOS.filter((g) => g.nome === 'Vendas');
    expect(montarTrilha('/acesso/usuarios', soVendas, FORA)).toEqual([]);
    expect(montarTrilha('/pedido/pedidos', soVendas, FORA)).toEqual([{ rotulo: 'Vendas' }, { rotulo: 'Pedidos' }]);
  });
});

describe('T-0152: trilha com o descritor real e as rotas públicas', () => {
  const menu = montarMenu(EU_FALSO_TODOS.modulos, MANIFESTOS, 'administrador');
  const grupos = agruparMenu(menu, 'administrador');
  const fora = telasForaDoMenu(menu, 'administrador');
  const rotulos = (caminho: string) => montarTrilha(caminho, grupos, fora).map((m) => m.rotulo);

  it('cada rota nova do BKO tem a trilha do grupo dela, com o grupo clicável no 1º item', () => {
    const empresa = grupos.find((g) => g.nome === 'Empresa')?.itens[0]?.href;
    expect(empresa).toBe('/empresa/dados-cadastrais');
    expect(montarTrilha('/empresa/dados-cadastrais', grupos, fora)).toEqual([{ rotulo: 'Empresa' }, { rotulo: 'Dados cadastrais' }]);
    expect(montarTrilha('/empresa/licencas', grupos, fora)).toEqual([{ rotulo: 'Empresa', href: empresa }, { rotulo: 'Licenças' }]);
    expect(montarTrilha('/empresa/integracao', grupos, fora)).toEqual([{ rotulo: 'Empresa', href: empresa }, { rotulo: 'Integração' }]);
    // TST-0013: os itens ficam em ordem alfabética, então o 1º item de Acesso é Auditoria e o de Parâmetros é Cadastros.
    expect(montarTrilha('/acesso/auditoria', grupos, fora)).toEqual([{ rotulo: 'Acesso' }, { rotulo: 'Auditoria' }]);
    expect(montarTrilha('/acesso/usuarios', grupos, fora)).toEqual([{ rotulo: 'Acesso', href: '/acesso/auditoria' }, { rotulo: 'Usuários' }]);
    expect(montarTrilha('/parametros/cadastros', grupos, fora)).toEqual([{ rotulo: 'Parâmetros' }, { rotulo: 'Cadastros' }]);
    // TST-0014: Códigos fiscais mora em Parâmetros (antes "Tabelas oficiais", em Cadastros), e as seções NCM, CEST, CFOP e IBGE ficam sob ele.
    expect(montarTrilha('/parametros/codigos-fiscais', grupos, fora)).toEqual([{ rotulo: 'Parâmetros', href: '/parametros/cadastros' }, { rotulo: 'Códigos fiscais' }]);
    expect(montarTrilha('/parametros/codigos-fiscais/cest', grupos, fora)).toEqual([{ rotulo: 'Parâmetros', href: '/parametros/cadastros' }, { rotulo: 'Códigos fiscais', href: '/parametros/codigos-fiscais' }, { rotulo: 'CEST' }]);
  });
  it('toda seção de Parâmetros tem trilha Parâmetros › seção, com o grupo no 1º item', () => {
    for (const s of SECOES_PARAMETROS) {
      const t = montarTrilha(rotaParametros(s.slug), grupos, fora);
      if (s.slug === 'cadastros') expect(t, s.slug).toEqual([{ rotulo: 'Parâmetros' }, { rotulo: 'Cadastros' }]);
      else expect(t, s.slug).toEqual([{ rotulo: 'Parâmetros', href: '/parametros/cadastros' }, { rotulo: s.rotulo }]);
    }
  });
  it('Novo usuário fica em Acesso › Usuários e Perfis de acesso é item próprio em Acesso', () => {
    expect(montarTrilha('/acesso/usuarios/novo', grupos, fora)).toEqual([{ rotulo: 'Acesso', href: '/acesso/auditoria' }, { rotulo: 'Usuários', href: '/acesso/usuarios' }, { rotulo: 'Novo usuário' }]);
    expect(montarTrilha('/acesso/perfis', grupos, fora)).toEqual([{ rotulo: 'Acesso', href: '/acesso/auditoria' }, { rotulo: 'Perfis de acesso' }]);
  });
  it('módulo de negócio e o detalhe notas/:id (ocultaNoMenu) seguem com o grupo do menu', () => {
    expect(rotulos('/cadastros/clientes')).toEqual(['Cadastros', 'Clientes']);
    expect(montarTrilha('/faturamento/notas/00000000-0000-4000-8000-000000000001', grupos, fora)).toEqual([
      { rotulo: 'Faturamento', href: grupos.find((g) => g.nome === 'Faturamento')?.itens[0]?.href },
      { rotulo: 'Notas fiscais', href: '/faturamento/notas' },
      { rotulo: 'Nota fiscal' },
    ]);
  });
  it('a rota interna (/core/usuarios) não entra na trilha nem nas telas que o servidor manda: o cliente só vê a pública', () => {
    expect(rotulos('/core/usuarios')).toEqual([]);
    expect(fora.every((t) => !t.rota.startsWith('/core/') && !t.origem.startsWith('/core/'))).toBe(true);
  });
  it('toda tela que o administrador abre tem trilha, sem nível repetido nem link para a própria tela, e o último nível é o título da página ou o rótulo do item', () => {
    const itens = new Set(grupos.flatMap((g) => g.itens.map((i) => i.rotulo)));
    for (const p of PAGINAS_REGISTRADAS) {
      if (ROTAS_SEM_TELA.has(p.rota) || p.rota === ROTA_LICENCAS_DO_MODULO || !paginaVisivel(p, 'administrador')) continue; // /core/licencas só redireciona
      const caminho = paraPublica(p.rota.replace(/:[a-z_]+/g, 'abc-123'));
      const t = montarTrilha(caminho, grupos, fora);
      expect(t.length, `${p.rota} sem trilha`).toBeGreaterThanOrEqual(1);
      const ultimo = t.at(-1)!;
      expect(ultimo.href, p.rota).toBeUndefined();
      expect(t.some((m) => m.href === caminho), p.rota).toBe(false);
      expect(new Set(t.map((m) => m.rotulo)).size, p.rota).toBe(t.length);
      expect(t.some((m) => itens.has(m.rotulo)), p.rota).toBe(true);
      expect([p.titulo, p.menu, tituloBko(p.rota)], p.rota).toContain(ultimo.rotulo);
    }
  });
  it('o servidor não manda para o cliente tela que o perfil não vê nem rota sem tela', () => {
    const leitura = telasForaDoMenu(montarMenu(EU_FALSO_TODOS.modulos, MANIFESTOS, 'leitura'), 'leitura');
    const rotasAdmin = new Set(fora.map((t) => t.rota));
    expect(leitura.every((t) => rotasAdmin.has(t.rota))).toBe(true);
    expect(leitura.length).toBeLessThan(fora.length);
    for (const rota of ROTAS_SEM_TELA) expect(rotasAdmin.has(paraPublica(rota))).toBe(false);
  });
});

describe('T-0152: trilha do grupo Plataforma (time Macuxi, /plataforma/*)', () => {
  const menu = montarMenu(EU_FALSO_TODOS.modulos, MANIFESTOS, 'administrador');
  it('só com acesso_config o grupo existe (em ordem alfabética, entre Parâmetros e Vendas), com os quatro destinos', () => {
    expect(agruparMenu(menu, 'administrador').map((g) => g.id)).not.toContain('plataforma');
    const g = agruparMenu(menu, 'administrador', undefined, true);
    const p = g.find((x) => x.id === 'plataforma')!;
    expect(p.nome).toBe('Plataforma');
    expect(p.itens).toEqual([
      { rotulo: 'Auditoria', href: '/plataforma/acesso/auditoria' },
      { rotulo: 'Contas', href: '/plataforma/contas' },
      { rotulo: 'Empresas', href: '/plataforma' },
      { rotulo: 'Notificações', href: '/plataforma/notificacoes' },
      { rotulo: 'Repositórios de programas', href: '/plataforma/programas' },
      { rotulo: 'Usuários', href: '/plataforma/acesso' },
    ]);
    expect(p.entradas?.map((e) => e.rotulo)).toEqual(['Auditoria', 'Contas', 'Empresas', 'Notificações', 'Repositórios de programas', 'Usuários']); // um nível só, sem "Macuxi FDV"
    expect(JSON.stringify(g)).not.toMatch(/Macuxi FDV|Integrações FDV/);
  });
  it('Plataforma › item, com o grupo clicável no 1º item; o item exato é a tela atual', () => {
    const grupos = agruparMenu(menu, 'administrador', undefined, true);
    expect(montarTrilha('/plataforma/acesso/auditoria', grupos, [])).toEqual([{ rotulo: 'Plataforma' }, { rotulo: 'Auditoria' }]);
    expect(montarTrilha('/empresa/integracao', grupos, [])).toEqual([{ rotulo: 'Empresa', href: '/empresa/dados-cadastrais' }, { rotulo: 'Integração' }]);
    expect(montarTrilha('/plataforma/acesso', grupos, [])).toEqual([{ rotulo: 'Plataforma', href: '/plataforma/acesso/auditoria' }, { rotulo: 'Usuários' }]);
    // O detalhe de uma empresa (/plataforma/empresas/<id>) fica em Empresas; Meu perfil não marca item (a raiz do portal não vale como prefixo).
    expect(montarTrilha('/plataforma/empresas/abc', grupos, [])).toEqual([{ rotulo: 'Plataforma', href: '/plataforma/acesso/auditoria' }, { rotulo: 'Empresas' }]);
    expect(montarTrilha('/plataforma/perfil', grupos, [])).toEqual([]);
  });
  it('T-0159: sem nível "Equipe Macuxi": Plataforma › Usuários e Plataforma › Auditoria', () => {
    const grupos = agruparMenu(menu, 'administrador', undefined, true);
    const plataforma = { rotulo: 'Plataforma', href: '/plataforma/acesso/auditoria' };
    expect(montarTrilha('/plataforma/acesso', grupos, [])).toEqual([plataforma, { rotulo: 'Usuários' }]);
    expect(montarTrilha('/plataforma/acesso/auditoria', grupos, [])).toEqual([{ rotulo: 'Plataforma' }, { rotulo: 'Auditoria' }]);
    for (const r of ['/plataforma', '/plataforma/acesso', '/plataforma/acesso/auditoria', '/plataforma/notificacoes']) expect(JSON.stringify(montarTrilha(r, grupos, []))).not.toContain('Equipe Macuxi');
  });
  it('sem acesso_config a trilha não conhece /plataforma', () => {
    expect(montarTrilha('/plataforma/acesso', agruparMenu(menu, 'administrador'), [])).toEqual([]);
  });
});

describe('T-0159: nível anterior é link e volta com a query da lista', () => {
  it('queryDaLista tira os parâmetros da janela e fica só com os filtros', () => {
    expect(queryDaLista('?status=aberto&editar=abc&aviso=editado')).toBe('?status=aberto');
    expect(queryDaLista('novo=1&de=x')).toBe('');
    expect(queryDaLista('')).toBe('');
  });
  it('detalhe: Vendas e Pedidos são link, só a tela atual é texto; a query da lista volta nos links', () => {
    const grupos = [{ nome: 'Vendas', itens: [{ rotulo: 'Pedidos', href: '/pedido/pedidos' }] }];
    const fora = [{ rota: '/pedido/pedidos/:id', titulo: 'Pedido 123', origem: '/pedido/pedidos' }];
    const m = montarTrilha('/pedido/pedidos/abc', grupos, fora);
    expect(m).toEqual([{ rotulo: 'Vendas', href: '/pedido/pedidos' }, { rotulo: 'Pedidos', href: '/pedido/pedidos' }, { rotulo: 'Pedido 123' }]);
    expect(comQueryGuardada(m, { '/pedido/pedidos': '?status=aberto' })).toEqual([
      { rotulo: 'Vendas', href: '/pedido/pedidos?status=aberto' }, { rotulo: 'Pedidos', href: '/pedido/pedidos?status=aberto' }, { rotulo: 'Pedido 123' },
    ]);
  });
  it('sem query guardada o link fica como está', () => {
    expect(comQueryGuardada([{ rotulo: 'A', href: '/a' }, { rotulo: 'B' }], {})).toEqual([{ rotulo: 'A', href: '/a' }, { rotulo: 'B' }]);
  });
});
