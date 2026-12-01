// T-0159 (v0.3.40): simulação do menu único com a Plataforma. Só HTML estático + PNG; nada de produção.
// Uso (a partir desta pasta): node gerar.mjs. Tokens: packages/ui/src/tokens.css; regras .lateral: apps/web/src/app/globals.css (linhas que começam por .lateral, copiadas na hora).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/opt/node-tools/');
const { chromium } = require('playwright');

const RAIZ = new URL('../../../../', import.meta.url).pathname;
const TOKENS = readFileSync(RAIZ + 'packages/ui/src/tokens.css', 'utf8') + '\n' + readFileSync(RAIZ + 'packages/ui/src/botoes.css', 'utf8');
const GLOBAIS = readFileSync(RAIZ + 'apps/web/src/app/globals.css', 'utf8').split('\n').filter((l) => l.startsWith('.lateral') || l.startsWith('@media (min-width: 801px) { .lateral')).join('\n');
const svg64 = (p) => 'data:image/svg+xml;base64,' + readFileSync(RAIZ + p).toString('base64');
const LOGOS = { erp: svg64('docs/marca/ativos/2026-11-22-v1/macuxi-erp-a-negativo-azul-noite.svg'), fdv: svg64('docs/marca/ativos/fdv-2026-11-12-v1/macuxi-logo-negativo-azul-noite.svg') };
const EMPRESA = 'Distribuidora Exemplo Ltda';

// Proposta de hover (token novo do packages/ui, a publicar na implementação): o ativo é pílula cheia + barra laranja; o hover é fundo sutil + sublinhado.
const HOVER_DEPOIS = `
:root{--mx-menu-hover-fundo:color-mix(in srgb,var(--mx-cor-grafite-menu) 45%,transparent);--mx-menu-hover-decoracao:underline}
.lateral a:hover,.lateral .grupo-menu>h2>button:hover,.lateral .grupo-menu>h3>button:hover{background:var(--mx-menu-hover-fundo);text-decoration:var(--mx-menu-hover-decoracao);text-underline-offset:3px}
.lateral a[aria-current='page']:hover{background:linear-gradient(var(--mx-cor-sol-claro) 0 0) 6px 50% / 4px 60% no-repeat,var(--mx-cor-grafite-menu);text-decoration:none}
`;
// Estado "hover" fixado por classe, porque o print não tem mouse.
const HOVER_FIXO = (depois) => depois
  ? `.lateral a.mouse{background:var(--mx-menu-hover-fundo);text-decoration:var(--mx-menu-hover-decoracao);text-underline-offset:3px}`
  : `.lateral a.mouse{background:var(--mx-cor-grafite-menu)}`;

const CSS = `
*{box-sizing:border-box}html,body{margin:0}
body{font-family:var(--mx-fonte-texto);font-size:var(--mx-tamanho-base);background:var(--mx-cor-perola);color:var(--mx-cor-grafite);line-height:1.5}
ul{list-style:none;margin:0;padding:0}
.casca{display:grid;grid-template-columns:260px 1fr;grid-template-rows:48px 1fr;min-height:100vh}
.casca>.lateral{grid-column:1;grid-row:1/3}
.topo{grid-column:2;grid-row:1;background:var(--mx-cor-azul-noite);color:var(--mx-cor-branco);display:flex;align-items:center;gap:16px;padding:0 16px}
.topo .ctx{display:flex;gap:12px;align-items:center;color:var(--mx-cor-borda-cinza);font-size:var(--mx-tamanho-micro)}
.topo .esp{flex:1}
.selo-plat{border:1px solid var(--mx-cor-azul-claro);color:var(--mx-cor-branco);border-radius:10px;padding:1px 8px;font-size:var(--mx-tamanho-micro);font-weight:600}
.usr{display:flex;align-items:center;gap:8px;border:1px solid var(--mx-cor-borda-cinza);border-radius:12px;padding:3px 10px 3px 4px;font-size:var(--mx-tamanho-pequeno)}
.usr .av{width:30px;height:30px;border-radius:50%;background:var(--mx-cor-nevoa);color:var(--mx-cor-azul-noite);display:inline-flex;align-items:center;justify-content:center;font-weight:600}
.usr small{display:block;color:var(--mx-cor-borda-cinza)}
.hamb{display:none;font-size:22px}
.lateral{overflow:auto}
.lateral ul[hidden]{display:none}
.lateral h2,.lateral h3{margin:0}
.marca-lat{display:flex;flex-direction:column;gap:6px;padding:0 20px 12px}.marca-lat img{width:150px;height:auto;display:block}.empresa-lat{font-size:var(--mx-tamanho-micro);color:var(--mx-cor-borda-cinza);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lateral .grupo-menu>h3{font-size:var(--mx-tamanho-base)}
.lateral .grupo-menu>h2>button,.lateral .grupo-menu>h3>button{color:inherit}
.lateral h3 button{font-weight:var(--mx-peso-medio)}
.lateral .grupo-menu ul a{padding-left:32px}
.lateral .grupo-menu .subgrupo-menu a{padding-left:44px}
.lateral .grupo-menu ul>li>a[aria-current='page']{padding-left:24px}
main{padding:20px 24px;display:flex;flex-direction:column;gap:16px;min-width:0}
h1{font-size:var(--mx-tamanho-h1);margin:0;color:var(--mx-cor-azul-noite);font-weight:var(--mx-peso-titulo);line-height:1.2}
.trilha{color:var(--mx-cor-texto-apoio);font-size:var(--mx-tamanho-micro)}
.apoio{color:var(--mx-cor-texto-apoio);margin:0}
.grade{display:grid;grid-template-columns:repeat(12,1fr);gap:12px}
.cartao{background:var(--mx-cor-branco);border:1px solid var(--mx-cor-borda-tabela);border-radius:var(--mx-medida-canto-cartao);padding:16px}
.atalho{grid-column:span 3;display:flex;flex-direction:column;gap:2px;min-height:72px}
.atalho b{color:var(--mx-cor-rotulo-destaque);text-transform:uppercase;font-size:var(--mx-tamanho-micro);letter-spacing:.06em}
.atalho span{font-size:var(--mx-tamanho-h1);font-variant-numeric:tabular-nums}
.tab{padding:0;overflow:hidden}
table{width:100%;border-collapse:collapse;font-size:var(--mx-tamanho-texto)}
th{text-align:left;font-weight:var(--mx-peso-cabecalho-tabela);color:var(--mx-cor-rotulo-destaque);font-size:var(--mx-tamanho-micro);padding:0 12px;height:var(--mx-medida-altura-linha-tabela);background:var(--mx-cor-nevoa);border-bottom:1px solid var(--mx-cor-borda-tabela);text-transform:uppercase;letter-spacing:.04em}
td{padding:0 12px;height:var(--mx-medida-altura-linha-tabela);border-bottom:1px solid var(--mx-cor-borda-tabela);white-space:nowrap}
tr:nth-child(even) td{background:var(--mx-cor-linha-alternada)}tr:last-child td{border-bottom:0}
.selo{display:inline-block;border-radius:999px;padding:2px 10px;font-size:var(--mx-tamanho-selo);font-weight:600}
.ok{background:var(--mx-cor-ativo-fundo);color:var(--mx-cor-verde-sucesso)}.av2{background:var(--mx-cor-aviso-fundo);color:var(--mx-cor-aviso-texto)}.neu{background:var(--mx-cor-nevoa);color:var(--mx-cor-texto-secundario)}
.rodape{margin-top:auto;display:flex;gap:8px;padding:12px 0 0;border-top:1px solid var(--mx-cor-borda-cinza)}
.btn{display:inline-flex;align-items:center;height:var(--mx-medida-altura-campo);padding:0 14px;border-radius:var(--mx-medida-canto-controle);font-weight:var(--mx-peso-botao-principal);background:var(--mx-cor-azul-noite);color:var(--mx-cor-branco)}
.veu{display:none}
.col-ac{text-align:right;width:1%}.acoes-linha{display:inline-flex;gap:8px;align-items:center;white-space:nowrap}.acoes-linha .mx-botao-secundario{min-height:32px;height:32px;padding:0 12px}.acoes-linha .mx-botao-secundario{gap:4px}.acoes-linha small{font-size:var(--mx-tamanho-micro)}
:root{--mx-cor-veu:rgba(22,32,42,.45);--mx-sombra-flutuante:0 6px 16px rgba(22,32,42,.18)}
@media (max-width:800px){
 .casca{grid-template-columns:1fr;grid-template-rows:52px 1fr}
 .topo{grid-column:1;padding:0 8px;gap:8px}.topo .ctx,.usr .id{display:none}.hamb{display:inline-flex;width:44px;height:44px;align-items:center;justify-content:center}
 .lateral{--menu-item-altura:44px;position:fixed;top:52px;bottom:0;left:0;z-index:40;width:min(320px,86vw);box-shadow:var(--mx-sombra-flutuante)}
 .veu{display:block;position:fixed;inset:52px 0 0 0;z-index:30;background:var(--mx-cor-veu)}
 main{padding:16px 14px}.atalho{grid-column:span 6}
 .esconde-m{display:none}
}
`;

// ---------------------------------------------------------------- menu (ordem alfabética pt-BR; Início fixo no topo)
const col = new Intl.Collator('pt-BR', { sensitivity: 'base' });
const ord = (a) => [...a].sort((x, y) => col.compare(typeof x === 'string' ? x : x.n, typeof y === 'string' ? y : y.n));
const GRUPOS = ord([
  { n: 'Acesso', i: ['Usuários', 'Auditoria'] },
  { n: 'Cadastros', i: ['Clientes', 'Produtos', 'Tabelas de preço', 'Estoque', 'Condições de pagamento', 'Filiais'] },
  { n: 'Empresa', i: ['Dados cadastrais', 'Licenças', 'Integração'] },
  { n: 'Faturamento', i: ['Pedidos a faturar', 'Notas fiscais', 'Rejeições', 'Títulos a receber', 'Regras fiscais'] },
  { n: 'Parâmetros', i: ['Geral', 'Vendas e pedido', 'Faturamento e NF-e', 'Fiscal', 'Integração', 'Cadastros', 'Carteira', 'Códigos fiscais'] },
  { n: 'Plataforma', plat: true },
  { n: 'Vendas', i: ['Pedidos'] },
]);
// FDV (padrão comum, docs/design/menu-padrao.md): só os nomes dos grupos próprios; itens a confirmar pela sessão de paridade do FDV (grupos fechados na simulação).
const GRUPOS_FDV = ord([
  { n: 'Acesso', i: [] }, { n: 'Análise', i: [] }, { n: 'Cadastros', i: [] }, { n: 'Comunicação', i: [] }, { n: 'Empresa', i: [] }, { n: 'Operação', i: [] },
  { n: 'Parâmetros', i: [] }, { n: 'Pesquisa', i: [] }, { n: 'Plataforma', plat: true }, { n: 'Produtos', i: [] }, { n: 'Trade', i: [] }, { n: 'Treinamento', i: [] },
]);
const HREF = (n) => '#' + n.toLowerCase().replace(/\s+/g, '-');
const li = (n, { ativo, mouse } = {}) => `<li><a href="${HREF(n)}"${ativo ? ' aria-current="page"' : ''}${mouse ? ' class="mouse"' : ''}>${n}</a></li>`;
const sub = (n, filhos, cls = '') => `<li class="grupo-menu ${cls}"><h3><button type="button" aria-expanded="true"><span>${n}</span><span class="seta">⌄</span></button></h3><ul class="subgrupo-menu">${filhos}</ul></li>`;
function plataforma(ativo, mouse) {
  // Plataforma (T-0159): Empresas, Equipe Macuxi (Auditoria, Usuários), Integração, Notificações (sem nível "Macuxi FDV"); ordem alfabética, no máximo dois níveis.
  const eq = ord(['Usuários', 'Auditoria']).map((n) => li(n, { ativo: ativo === 'Plataforma/' + n, mouse: mouse === 'Plataforma/' + n })).join('');
  const itens = ord([
    { n: 'Empresas', h: li('Empresas', { ativo: ativo === 'Empresas' }) },
    { n: 'Equipe Macuxi', h: sub('Equipe Macuxi', eq) },
    { n: 'Integração', h: li('Integração') },
    { n: 'Notificações', h: li('Notificações') },
  ]);
  return itens.map((x) => x.h).join('');
}
function menu({ aberto, ativo, mouse }, produto = 'erp') {
  const grupos = (produto === 'fdv' ? GRUPOS_FDV : GRUPOS).map((g) => {
    const aberta = aberto === g.n;
    const filhos = g.plat ? plataforma(ativo, mouse) : ord(g.i).map((n) => li(n, { ativo: ativo === g.n + '/' + n, mouse: mouse === g.n + '/' + n })).join('');
    return `<section class="grupo-menu"><h2><button type="button" aria-expanded="${aberta}"><span>${g.n}</span><span class="seta">${aberta ? '⌄' : '›'}</span></button></h2><ul${aberta ? '' : ' hidden'}>${filhos}</ul></section>`;
  }).join('');
  return `<nav class="lateral mx-fundo-escuro" aria-label="Menu principal"><div class="marca-lat"><img src="${LOGOS[produto]}" alt="${produto === 'fdv' ? 'Macuxi FDV' : 'Macuxi ERP'}"><span class="empresa-lat">${EMPRESA}</span></div><ul>${li('Início', { ativo: ativo === 'Início' })}</ul>${grupos}</nav>`;
}
const topo = (plat) => `<header class="topo"><span class="hamb">☰</span>${plat ? '<span class="selo-plat">Plataforma</span>' : ''}<div class="ctx"><span>30/11/2026 09:12</span></div><span class="esp"></span><span class="usr"><span class="av">AS</span><span class="id">Ana Souza<small>Administrador</small></span></span></header>`;

const AC = '<span class="acoes-linha"><span class="mx-botao-secundario">Editar</span><span class="mx-botao-secundario">Ações <small>▾</small></span></span>';
const TELAS = {
  inicio: { plat: false, menu: { aberto: 'Parâmetros', ativo: 'Início' }, main: `<h1>Início</h1><p class="apoio">Bom dia, Ana. Veja o que pede ação hoje.</p>
<div class="grade"><div class="cartao atalho"><b>Pedidos a faturar</b><span>12</span></div><div class="cartao atalho"><b>Rejeições</b><span>2</span></div><div class="cartao atalho"><b>Títulos vencidos</b><span>5</span></div><div class="cartao atalho"><b>Notas do mês</b><span>148</span></div></div>
<div class="cartao tab"><table><thead><tr><th>Pedido</th><th>Cliente</th><th>Valor</th><th>Situação</th></tr></thead><tbody>
<tr><td>10482</td><td>Auto Peças Rio Negro Ltda</td><td>R$ 4.218,90</td><td><span class="selo av2">A faturar</span></td></tr>
<tr><td>10481</td><td>Comercial Tapajós ME</td><td>R$ 1.032,00</td><td><span class="selo ok">Faturado</span></td></tr>
<tr><td>10480</td><td>Distribuidora Solimões Ltda</td><td>R$ 9.870,15</td><td><span class="selo av2">A faturar</span></td></tr></tbody></table></div>` },
  empresas: { plat: true, menu: { aberto: 'Plataforma', ativo: 'Empresas' }, main: `<span class="trilha">Plataforma › Empresas</span><h1>Empresas</h1>
<div class="cartao tab"><table><thead><tr><th>Razão social</th><th>CNPJ</th><th class="esconde-m">Licenças</th><th>Situação</th><th class="col-ac">Ações</th></tr></thead><tbody>
<tr><td>Distribuidora Exemplo Ltda</td><td>12.345.678/0001-90</td><td class="esconde-m">5 módulos</td><td><span class="selo ok">Ativa</span></td><td class="col-ac">${AC}</td></tr>
<tr><td>Auto Peças Rio Negro Ltda</td><td>98.765.432/0001-10</td><td class="esconde-m">3 módulos</td><td><span class="selo ok">Ativa</span></td><td class="col-ac">${AC}</td></tr>
<tr><td>Comercial Tapajós ME</td><td>45.678.912/0001-34</td><td class="esconde-m">2 módulos</td><td><span class="selo av2">Em teste</span></td><td class="col-ac">${AC}</td></tr>
<tr><td>Atacado Madeira Ltda</td><td>33.222.111/0001-55</td><td class="esconde-m">4 módulos</td><td><span class="selo neu">Suspensa</span></td><td class="col-ac">${AC}</td></tr></tbody></table></div>
<div class="rodape"><span class="btn">+ Nova empresa</span></div>` },
  usuarios: { plat: true, menu: { aberto: 'Plataforma', ativo: 'Plataforma/Usuários', mouse: 'Plataforma/Auditoria' }, main: `<span class="trilha">Plataforma › Equipe Macuxi › Usuários</span><h1>Usuários</h1>
<div class="cartao tab"><table><thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Situação</th></tr></thead><tbody>
<tr><td>Ana Souza</td><td>ana@exemplo.com.br</td><td>Administrador</td><td><span class="selo ok">Ativo</span></td></tr>
<tr><td>Bruno Lima</td><td>bruno@exemplo.com.br</td><td>Faturamento</td><td><span class="selo ok">Ativo</span></td></tr>
<tr><td>Carla Dias</td><td>carla@exemplo.com.br</td><td>Vendas</td><td><span class="selo neu">Inativo</span></td></tr></tbody></table></div>
<div class="rodape"><span class="btn">+ Novo</span></div>` },
};
// No celular a gaveta fica aberta sobre a página (véu atrás).
function pagina(t, { depois, celular, produto = 'erp', forcar }) {
  const css = `${TOKENS}\n${GLOBAIS}\n${CSS}\n${depois ? HOVER_DEPOIS : ''}\n${HOVER_FIXO(depois)}`;
  // forcar: o quadro do lado a lado é mais estreito que 800 px; as regras de desktop/celular seguem o modo pedido, não a largura do quadro.
  const css2 = forcar === 'desktop' ? css.replaceAll('@media (max-width:800px)', '@media (max-width:0px)').replaceAll('@media (min-width: 801px)', '@media (min-width: 0px)') + '.esconde-m,.col-ac,th:nth-child(2),td:nth-child(2){display:none}' : forcar === 'celular' ? css.replaceAll('@media (max-width:800px)', '@media (max-width:9999px)').replaceAll('@media (min-width: 801px)', '@media (min-width: 9999px)') : css;
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>T-0159</title><style>${css2}</style>
<body><div class="casca">${topo(t.plat)}${menu(t.menu, produto)}<main>${t.main}</main>${celular ? '<div class="veu"></div>' : ''}</div></body></html>`;
}

const JOBS = [
  ['a-inicio', 'inicio', 1366, true], ['a-inicio', 'inicio', 390, true],
  ['b-plataforma-empresas', 'empresas', 1366, true], ['b-plataforma-empresas', 'empresas', 390, true],
  ['c-acesso-usuarios-hover-antes', 'usuarios', 1366, false], ['c-acesso-usuarios-hover-depois', 'usuarios', 1366, true],
];
const nav = await chromium.launch();
const sair = (pg, arq) => pg.screenshot({ path: new URL(`./${arq}.png`, import.meta.url).pathname });
for (const [nome, tela, w, depois] of JOBS) {
  const arq = `${nome}-${w}`;
  const html = new URL(`./${arq}.html`, import.meta.url);
  writeFileSync(html, pagina(TELAS[tela], { depois, celular: w < 800 }));
  const pg = await nav.newPage({ viewport: { width: w, height: w < 800 ? 844 : 768 }, deviceScaleFactor: 2 });
  await pg.goto(html.href);
  await sair(pg, arq);
  await pg.close();
}
// Lado a lado: ERP à esquerda, FDV à direita, os dois com Plataforma aberto (mesma tela de Empresas).
for (const [w, celular] of [[1366, false], [390, true]]) {
  const q = w / (celular ? 1 : 2), h = celular ? 1300 : 1000;
  for (const produto of ['erp', 'fdv']) {
    writeFileSync(new URL(`./lado-${produto}-${w}.html`, import.meta.url), pagina(TELAS.empresas, { depois: true, celular, produto, forcar: celular ? 'celular' : 'desktop' }));
  }
  const cx = new URL(`./lado-a-lado-${w}.html`, import.meta.url);
  writeFileSync(cx, `<!doctype html><meta charset="utf-8"><style>body{margin:0;display:flex;gap:0;background:#16202A}iframe{border:0;width:${q}px;height:${h}px;display:block}iframe+iframe{border-left:2px solid #16202A}</style><iframe src="lado-erp-${w}.html"></iframe><iframe src="lado-fdv-${w}.html"></iframe>`);
  const pg = await nav.newPage({ viewport: { width: q * 2, height: h }, deviceScaleFactor: 2 });
  await pg.goto(cx.href);
  await pg.waitForTimeout(400);
  await sair(pg, `lado-a-lado-${w}`);
  await pg.close();
}
await nav.close();
