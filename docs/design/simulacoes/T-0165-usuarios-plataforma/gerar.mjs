// T-0165 (etapa 1, simulação): Plataforma › Usuários. Só HTML estático + PNG; nada de produção.
// Uso (a partir desta pasta): node gerar.mjs. Tokens: packages/ui/src/tokens.css e botoes.css (janela, botões); regras .lateral: apps/web/src/app/globals.css.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/opt/node-tools/');
const { chromium } = require('playwright');

const RAIZ = new URL('../../../../', import.meta.url).pathname;
const TOKENS = readFileSync(RAIZ + 'packages/ui/src/tokens.css', 'utf8') + '\n' + readFileSync(RAIZ + 'packages/ui/src/botoes.css', 'utf8');
const GLOBAIS = readFileSync(RAIZ + 'apps/web/src/app/globals.css', 'utf8').split('\n').filter((l) => l.startsWith('.lateral') || l.startsWith('@media (min-width: 801px) { .lateral')).join('\n');
const svg64 = (p) => 'data:image/svg+xml;base64,' + readFileSync(RAIZ + p).toString('base64');
const LOGO = svg64('docs/marca/ativos/2026-11-22-v1/macuxi-erp-a-negativo-azul-noite.svg');
const EMPRESA = 'Macuxi Plataforma';

const CSS = `
*{box-sizing:border-box}html,body{margin:0}
body{font-family:var(--mx-fonte-texto);font-size:var(--mx-tamanho-base);background:var(--mx-cor-perola);color:var(--mx-cor-grafite);line-height:1.5}
ul{list-style:none;margin:0;padding:0}
.casca{display:grid;grid-template-columns:260px 1fr;grid-template-rows:48px 1fr;min-height:100vh}
.casca>.lateral{grid-column:1;grid-row:1/3}
.topo{grid-column:2;grid-row:1;background:var(--mx-cor-azul-noite);color:var(--mx-cor-branco);display:flex;align-items:center;gap:16px;padding:0 16px}
.topo .esp{flex:1}
.selo-plat{border:1px solid var(--mx-cor-azul-claro);color:var(--mx-cor-branco);border-radius:10px;padding:1px 8px;font-size:var(--mx-tamanho-micro);font-weight:600}
.usr{display:flex;align-items:center;gap:8px;border:1px solid var(--mx-cor-borda-cinza);border-radius:12px;padding:3px 10px 3px 4px;font-size:var(--mx-tamanho-pequeno)}
.usr .av{width:30px;height:30px;border-radius:50%;background:var(--mx-cor-nevoa);color:var(--mx-cor-azul-noite);display:inline-flex;align-items:center;justify-content:center;font-weight:600}
.usr small{display:block;color:var(--mx-cor-borda-cinza)}
.hamb{display:none;font-size:22px}
.lateral{overflow:auto}.lateral ul[hidden]{display:none}.lateral h2,.lateral h3{margin:0}
.marca-lat{display:flex;flex-direction:column;gap:6px;padding:0 20px 12px}.marca-lat img{width:150px;height:auto;display:block}.empresa-lat{font-size:var(--mx-tamanho-micro);color:var(--mx-cor-borda-cinza);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lateral .grupo-menu>h2>button{color:inherit}
.lateral .grupo-menu ul a{padding-left:32px}
.lateral .grupo-menu ul>li>a[aria-current='page']{padding-left:24px}
main{padding:20px 24px;display:flex;flex-direction:column;gap:16px;min-width:0}
h1{font-size:var(--mx-tamanho-h1);margin:0;color:var(--mx-cor-azul-noite);font-weight:var(--mx-peso-titulo);line-height:1.2}
.trilha{color:var(--mx-cor-texto-apoio);font-size:var(--mx-tamanho-micro)}.trilha a{color:var(--mx-cor-azul-medio);text-decoration:underline}
.cartao{background:var(--mx-cor-branco);border:1px solid var(--mx-cor-borda-tabela);border-radius:var(--mx-medida-canto-cartao)}
table{width:100%;border-collapse:collapse;font-size:var(--mx-tamanho-texto)}
th{text-align:left;font-weight:var(--mx-peso-cabecalho-tabela);color:var(--mx-cor-rotulo-destaque);font-size:var(--mx-tamanho-micro);padding:0 12px;height:var(--mx-medida-altura-linha-tabela);background:var(--mx-cor-nevoa);border-bottom:1px solid var(--mx-cor-borda-tabela);text-transform:uppercase;letter-spacing:.04em}
td{padding:0 12px;height:var(--mx-medida-altura-linha-tabela);border-bottom:1px solid var(--mx-cor-borda-tabela);white-space:nowrap}
tr:nth-child(even) td{background:var(--mx-cor-linha-alternada)}tr:last-child td{border-bottom:0}
tr.realce td{background:var(--mx-cor-nevoa)}tr.realce td:first-child{box-shadow:inset 3px 0 var(--mx-cor-azul-noite)}
td small{display:none;color:var(--mx-cor-texto-apoio)}
.selo{display:inline-block;border-radius:999px;padding:2px 10px;font-size:var(--mx-tamanho-selo);font-weight:600}
.ok{background:var(--mx-cor-ativo-fundo);color:var(--mx-cor-verde-sucesso)}.neu{background:var(--mx-cor-nevoa);color:var(--mx-cor-texto-secundario)}
.rodape{margin-top:auto;display:flex;gap:8px;padding:12px 0 0;border-top:1px solid var(--mx-cor-borda-cinza)}
.so-leitor{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.col-ac{text-align:right;width:1%}.leitura{white-space:nowrap}td{vertical-align:middle}.acoes-linha{display:inline-flex;gap:8px;align-items:center;white-space:nowrap;position:relative}
.acoes-linha .mx-botao-secundario{min-height:32px;height:32px;padding:0 12px;gap:4px}.acoes-linha small{display:inline;font-size:var(--mx-tamanho-micro)}
.menu-ac{position:absolute;right:0;top:36px;z-index:5;min-width:240px;background:var(--mx-cor-branco);border:1px solid var(--mx-cor-borda-cinza);border-radius:var(--mx-medida-canto-controle);box-shadow:var(--mx-sombra-flutuante);padding:4px;text-align:left}
.menu-ac span{display:flex;align-items:center;min-height:44px;padding:0 12px;border-radius:var(--mx-medida-canto-controle);font-weight:var(--mx-peso-medio)}
.menu-ac span:first-child{background:var(--mx-cor-nevoa)}.menu-ac .perigo{color:var(--mx-cor-erro-texto)}
.aviso{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:var(--mx-medida-canto-controle);background:var(--mx-cor-ativo-fundo);color:var(--mx-cor-ativo-texto);font-weight:var(--mx-peso-medio)}
.leitura{color:var(--mx-cor-texto-apoio);font-size:var(--mx-tamanho-micro)}
:root{--mx-sombra-flutuante:0 6px 16px rgba(22,32,42,.18)}
.form{display:grid;grid-template-columns:repeat(12,1fr);gap:16px 12px}
.c4{grid-column:span 4}.c6{grid-column:span 6}.c12{grid-column:span 12}
.campo{display:flex;flex-direction:column;gap:4px;position:relative}
.campo label{color:var(--mx-cor-rotulo-destaque);font-weight:var(--mx-peso-rotulo-campo);font-size:var(--mx-tamanho-pequeno)}
.entrada{height:var(--mx-medida-altura-campo);border:1px solid var(--mx-cor-borda-campo);border-radius:var(--mx-medida-canto-controle);padding:0 10px;display:flex;align-items:center;justify-content:space-between;background:var(--mx-cor-branco);min-width:0;overflow:hidden;white-space:nowrap}
.entrada.mudou{border-color:var(--mx-cor-azul-noite);box-shadow:0 0 0 1px var(--mx-cor-azul-noite)}
.dica{font-size:var(--mx-tamanho-micro);color:var(--mx-cor-texto-apoio)}
.lista-op{margin-top:4px;background:var(--mx-cor-branco);border:1px solid var(--mx-cor-borda-cinza);border-radius:var(--mx-medida-canto-controle);box-shadow:var(--mx-sombra-flutuante);padding:4px}
.lista-op span{display:flex;align-items:center;min-height:44px;padding:0 10px;border-radius:var(--mx-medida-canto-controle)}
.confirma .mx-janela-corpo{display:block}
.confirma .mx-janela{width:min(480px,100%)}
.matriz th,.matriz td{text-align:center;padding:0 8px}.matriz th:first-child,.matriz td:first-child{text-align:left}
.matriz td{height:44px}.matriz tr:nth-child(even) td{background:transparent}
.matriz{width:100%;min-width:0}.cx{vertical-align:middle;display:inline-flex;width:20px;height:20px;border:1px solid var(--mx-cor-borda-campo);border-radius:4px;background:var(--mx-cor-branco);align-items:center;justify-content:center;color:var(--mx-cor-branco);font-size:14px;line-height:1}
.cx.trava[aria-checked="true"]{color:var(--mx-cor-azul-noite)}
.cx.on{background:var(--mx-cor-azul-noite);border-color:var(--mx-cor-azul-noite)}.cx.trava{background:var(--mx-cor-nevoa);border-color:var(--mx-cor-nevoa)}
.matriz .nao{color:var(--mx-cor-texto-apoio)}
.jan-perfil .mx-janela-corpo{display:block}.jan-perfil .mx-janela{width:min(640px,100%)}
@media (max-width:800px){
 .matriz th,.matriz td{padding:0 2px;white-space:normal;letter-spacing:0}.matriz th{font-size:10px}.matriz td:first-child{width:40%}.matriz .selo{white-space:nowrap;display:table;margin-top:2px;padding:1px 8px}.matriz th:first-child,.matriz td:first-child{padding-left:var(--mx-espaco-2,8px)}.matriz td .selo{margin-left:0;padding:2px 10px}
 .col-ac{white-space:nowrap}td{white-space:normal;height:auto;padding:8px 12px}td small{margin-top:2px}.matriz td{padding-top:8px;padding-bottom:8px}.menu-ac{top:48px}
 td small .selo{margin-left:6px;padding:0 8px;vertical-align:baseline}
 .casca{grid-template-columns:1fr;grid-template-rows:52px 1fr}
 .topo{grid-column:1;padding:0 8px;gap:8px}.usr .id{display:none}.hamb{display:inline-flex;width:44px;height:44px;align-items:center;justify-content:center}
 .lateral{display:none}
 main{padding:16px 14px}
 .esconde-m{display:none}td small{display:block}
 .acoes-linha .mx-botao-secundario{min-height:44px;height:44px}
 .form>*{grid-column:span 12}
 .entrada{height:44px}
 .confirma.mx-janela-veu{display:flex;align-items:center;justify-content:center;padding:0 16px;background:var(--mx-cor-veu)}
 .confirma .mx-janela{height:auto;border-radius:var(--mx-medida-canto-cartao);box-shadow:var(--mx-sombra-janela)}
.confirma .mx-janela-cab{padding-left:16px}
 .confirma .mx-janela-x{display:inline-flex}.confirma .mx-janela-voltar{display:none}
}
`;

const li = (n, ativo) => `<li><a href="#${n.toLowerCase()}"${ativo ? ' aria-current="page"' : ''}>${n}</a></li>`;
const GRUPOS = ['Plataforma']; // EQ1 macuxifdv (ADR 0012 §2-B): equipe Macuxi vê só Início e Plataforma
const menu = (master, atual) => `<nav class="lateral mx-fundo-escuro" aria-label="Menu principal"><div class="marca-lat"><img src="${LOGO}" alt="Macuxi ERP"><span class="empresa-lat">${EMPRESA}</span></div><ul>${li('Início')}</ul>${GRUPOS.map((g) => {
  const ab = g === 'Plataforma';
  const filhos = ab ? ['Auditoria', 'Empresas', 'Integração', 'Notificações', ...(master ? ['Perfis'] : []), 'Usuários'].map((n) => li(n, n === atual)).join('') : '';
  return `<section class="grupo-menu"><h2><button type="button" aria-expanded="${ab}"><span>${g}</span><span class="seta">${ab ? '⌄' : '›'}</span></button></h2><ul${ab ? '' : ' hidden'}>${filhos}</ul></section>`;
}).join('')}</nav>`;
const topo = (u) => `<header class="topo"><span class="hamb">☰</span><span class="selo-plat">Plataforma</span><span class="esp"></span><span class="usr"><span class="av">${u.ini}</span><span class="id">${u.nome}<small>${u.perfil}</small></span></span></header>`;

// Dados fictícios (domínio exemplo.com.br)
const USUARIOS = [
  { n: 'Ricardo Alves', e: 'ricardo.alves@exemplo.com.br', p: 'Master', s: 'Ativo' },
  { n: 'Ana Souza', e: 'ana.souza@exemplo.com.br', p: 'Administrador', s: 'Ativo' },
  { n: 'Bruno Lima', e: 'bruno.lima@exemplo.com.br', p: 'Analista', s: 'Ativo' },
  { n: 'Carla Dias', e: 'carla.dias@exemplo.com.br', p: 'Analista', s: 'Ativo', menu: true },
  { n: 'Daniel Reis', e: 'daniel.reis@exemplo.com.br', p: 'Administrador', s: 'Ativo' },
  { n: 'Elisa Prado', e: 'elisa.prado@exemplo.com.br', p: 'Analista', s: 'Inativo' },
];
const MASTER = { ini: 'RA', nome: 'Ricardo Alves', perfil: 'Master' };
const ADMIN = { ini: 'AS', nome: 'Ana Souza', perfil: 'Administrador' };
const ANALISTA = { ini: 'BL', nome: 'Bruno Lima', perfil: 'Analista' };
const mascara = (e) => e[0] + '***' + e.slice(e.indexOf('@'));

function lista({ pode, menuAberto, realce }) {
  const linhas = USUARIOS.map((u) => {
    const sel = `<span class="selo ${u.s === 'Ativo' ? 'ok' : 'neu'}">${u.s}</span>`;
    let ac = '';
    if (pode) {
      ac = u.p === 'Master' ? '<span class="leitura">Somente leitura</span>'
        : `<span class="acoes-linha"><span class="mx-botao-secundario">Editar</span><span class="mx-botao-secundario">Ações <small>▾</small></span>${menuAberto && u.menu ? '<span class="menu-ac" role="menu"><span>Enviar senha temporária</span><span class="perigo">Desativar</span></span>' : ''}</span>`;
    }
    return `<tr${realce && u.menu ? ' class="realce"' : ''}><td>${u.n}<small>${u.p} ${sel}</small></td><td class="esconde-m">${u.e}</td><td class="esconde-m">${u.p}</td><td class="esconde-m">${sel}</td>${pode ? `<td class="col-ac">${ac}</td>` : ''}</tr>`;
  }).join('');
  return `<span class="trilha"><a href="#inicio">Início</a> › <a href="#plataforma">Plataforma</a> › Usuários</span><h1>Usuários</h1>
${realce ? `<div class="aviso" role="status">Senha temporária enviada para ${mascara('carla.dias@exemplo.com.br')}.</div>` : ''}
<div class="cartao" style="overflow:${menuAberto ? 'visible' : 'hidden'}"><table><thead><tr><th>Nome</th><th class="esconde-m">E-mail</th><th class="esconde-m">Perfil</th><th class="esconde-m">Situação</th>${pode ? '<th class="col-ac"><span class="so-leitor">Ações</span></th>' : ''}</tr></thead><tbody>${linhas}</tbody></table></div>
${pode ? '<div class="rodape"><span class="mx-botao">+ Novo</span></div>' : ''}`;
}

const janela = (titulo, corpo, rodape, extra = '') => `<div class="mx-janela-veu ${extra}"><div class="mx-janela mx-janela-media" role="dialog" aria-label="${titulo}"><div class="mx-janela-cab"><span class="mx-janela-voltar">‹ Voltar</span><h2 class="mx-janela-titulo">${titulo}</h2><span class="mx-janela-x">✕</span></div><div class="mx-janela-corpo">${corpo}</div><div class="mx-janela-rodape">${rodape}</div></div></div>`;
const campo = (rot, val, cls, { mudou, sel } = {}) => `<div class="campo ${cls}"><label>${rot}</label><div class="entrada${mudou ? ' mudou' : ''}"><span>${val}</span>${sel ? '<span>▾</span>' : ''}</div></div>`;

const EDITAR = janela('Editar usuário', `<div class="form">
${campo('Nome', 'Carla Dias', 'c6')}${campo('E-mail', 'carla.dias@novodominio.com.br', 'c6')}
${campo('Perfil', 'Analista', 'c4', { sel: true })}${campo('Situação', 'Ativo', 'c4', { sel: true })}
<div class="campo c4"><label>Sua senha</label><div class="entrada mudou"><span>••••••••••</span></div></div></div>`,
  '<span class="mx-botao">Salvar</span><span class="mx-botao-secundario">Cancelar</span><span class="mx-botao-secundario">Enviar senha temporária</span>');

const NOVO = janela('Novo usuário', `<div class="form">
${campo('Nome', 'Fernanda Melo', 'c6')}${campo('E-mail', 'fernanda.melo@exemplo.com.br', 'c6')}
<div class="campo c6"><label>Perfil</label><div class="entrada mudou"><span>Selecione</span><span>▴</span></div><div class="lista-op"><span>Administrador</span><span>Analista</span></div></div></div>`,
  '<span class="mx-botao">Salvar</span><span class="mx-botao-secundario">Cancelar</span>');

const CONFIRMA = janela('Enviar senha temporária', `<p style="margin:0">Enviar senha temporária para <b>${mascara('carla.dias@exemplo.com.br')}</b>? Vale 24 h, uso único, troca no primeiro acesso.</p>`,
  '<span class="mx-botao">Enviar</span><span class="mx-botao-secundario">Cancelar</span>', 'confirma');


// Perfis (só Master)
const PERFIS = [
  { n: 'Master', d: 'Tudo, sempre', q: 1, ro: true },
  { n: 'Administrador', d: 'Gere a plataforma, menos perfis', q: 2 },
  { n: 'Analista', d: 'Consulta; cuida dos usuários dos clientes', q: 3 },
];
const listaPerfis = () => `<span class="trilha"><a href="#inicio">Início</a> › <a href="#plataforma">Plataforma</a> › Perfis</span><h1>Perfis</h1>
<div class="cartao"><table><thead><tr><th>Nome</th><th class="esconde-m">Descrição</th><th class="esconde-m">Usuários</th><th class="col-ac"><span class="so-leitor">Ações</span></th></tr></thead><tbody>${PERFIS.map((p) => `<tr><td>${p.n}<small>${p.d}<br>${p.q}&nbsp;usuário${p.q > 1 ? 's' : ''}</small></td><td class="esconde-m">${p.d}</td><td class="esconde-m">${p.q}</td><td class="col-ac">${p.ro ? '<span class="leitura">Somente leitura</span>' : '<span class="acoes-linha"><span class="mx-botao-secundario">Editar</span><span class="mx-botao-secundario">Ações <small>▾</small></span></span>'}</td></tr>`).join('')}</tbody></table></div>`;
// null = a ação não se aplica ("—"); 1/0 = marcada/desmarcada (padrão do Analista)
const ASSUNTOS = [
  ['Auditoria', [1, null, null, null]], ['Empresas', [1, 0, 0, 0]], ['Integração', [1, null, 0, null]], ['Notificações', [1, null, 0, null]],
  ['Perfis', 'trava'], ['Usuários da plataforma', 'fixo'], ['Usuários dos clientes', [1, 1, 1, 1]],
];
const cx = (v, t) => `<span class="cx${t ? ' trava' : v ? ' on' : ''}" aria-checked="${!!v}">${v ? '✓' : ''}</span>`;
const celula = (v, i) => (v === 'trava' ? cx(0, 1) : v === 'fixo' ? cx(i === 0 ? 1 : 0, 1) : v[i] === null ? '<span class="nao">—</span>' : cx(v[i]));
const selo = (v) => (v === 'trava' ? ' <span class="selo neu">Só o Master</span>' : v === 'fixo' ? ' <span class="selo neu">Fixo</span>' : '');
const matriz = `<table class="matriz"><thead><tr><th>Assunto</th><th>Ver</th><th>Criar</th><th>Editar</th><th>Inativar</th></tr></thead><tbody>${ASSUNTOS.map(([a, v]) => `<tr><td>${a}${selo(v)}</td>${[0, 1, 2, 3].map((i) => `<td>${celula(v, i)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const EDITAR_PERFIL = janela('Editar perfil: Analista', `<div style="width:100%">${matriz}</div>`, '<span class="mx-botao">Salvar</span><span class="mx-botao-secundario">Cancelar</span>', 'jan-perfil');

const TELAS = {
  '1-lista-administrador': { u: MASTER, main: lista({ pode: true, menuAberto: true }) },
  '2-editar-email-alterado': { u: ADMIN, main: lista({ pode: true }), jan: EDITAR },
  '3-novo-perfil-aberto': { u: ADMIN, main: lista({ pode: true }), jan: NOVO },
  '4a-confirmar-envio': { u: ADMIN, main: lista({ pode: true }), jan: CONFIRMA },
  '4b-senha-enviada': { u: ADMIN, main: lista({ pode: true, realce: true }) },
  '6-perfis-lista-master': { u: MASTER, atual: 'Perfis', main: listaPerfis() },
  '7-perfis-editar-analista': { u: MASTER, atual: 'Perfis', main: listaPerfis(), jan: EDITAR_PERFIL },
  '5-lista-analista': { u: ANALISTA, main: lista({ pode: false }) },
};
const pagina = (t) => `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>T-0165</title><style>${TOKENS}\n${GLOBAIS}\n${CSS}</style>
<body><div class="casca">${topo(t.u)}${menu(t.u === MASTER, t.atual ?? 'Usuários')}<main>${t.main}</main>${t.jan ?? ''}</div></body></html>`;

const nav = await chromium.launch();
for (const [nome, t] of Object.entries(TELAS)) {
  for (const w of [1366, 390]) {
    const arq = `${nome}-${w}`;
    const html = new URL(`./${arq}.html`, import.meta.url);
    writeFileSync(html, pagina(t));
    const pg = await nav.newPage({ viewport: { width: w, height: w < 800 ? 844 : 800 }, deviceScaleFactor: 2 });
    await pg.goto(html.href);
    await pg.screenshot({ path: new URL(`./${arq}.png`, import.meta.url).pathname, fullPage: true });
    const larg = await pg.evaluate(() => document.documentElement.scrollWidth);
    if (larg > w) console.log('ROLAGEM HORIZONTAL em', arq, larg);
    await pg.close();
  }
}
await nav.close();
