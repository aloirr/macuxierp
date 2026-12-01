// Simulação T-0163: sino em vidro fosco (ERP e FDV, mesmo componente e tokens). Só HTML estático + PNG.
// Uso: node gerar.mjs (precisa de react, react-dom, esbuild e playwright; NODE_PATH ajuda fora do pnpm).
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const esbuild = require('esbuild');

const RAIZ = new URL('../../../../', import.meta.url).pathname;
const AQUI = new URL('./', import.meta.url).pathname;
const le = (p) => readFileSync(RAIZ + p, 'utf8');
const logo = 'data:image/svg+xml;base64,' + readFileSync(RAIZ + 'docs/marca/ativos/2026-11-22-v1/macuxi-erp-a-negativo-azul-noite.svg').toString('base64');

// Componente real, renderizado no servidor (estado aberto).
const tmp = mkdtempSync(tmpdir() + '/sino-');
writeFileSync(tmp + '/entrada.tsx', `
import { renderToStaticMarkup } from 'react-dom/server';
import { Sino } from '${RAIZ}packages/ui/src/Sino.tsx';
const itens = [
  { id: '1', tipo: 'versao', titulo: 'Versão 0.3.40 no ar', texto: 'Sino novo e menu único de Empresa e Acesso.', link: '#', publicado_em: '', lida: false, quando: 'há 2 h' },
  { id: '2', tipo: 'lancamento', titulo: 'Novo: cadastro de produto', texto: 'Árvore de categorias e abas Fiscal e Custo.', link: '#', publicado_em: '', lida: false, quando: 'ontem' },
  { id: '3', tipo: 'aviso', titulo: 'Manutenção programada', texto: 'Domingo, 02h às 03h (Manaus).', link: '#', publicado_em: '', lida: true, quando: '27 nov' },
  { id: '4', tipo: 'versao', titulo: 'Versão 0.3.39 no ar', texto: 'Ajustes de tabela e filtros.', link: '#', publicado_em: '', lida: true, quando: '24 nov' },
];
export const html = renderToStaticMarkup(<Sino naoLidas={2} aberto={true} aoAbrir={() => {}} aoFechar={() => {}} itens={itens} hrefVerTodas="#" aoMarcarTodas={() => {}} />);
`);
const r = await esbuild.build({ entryPoints: [tmp + '/entrada.tsx'], bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', nodePaths: (process.env.NODE_PATH ?? '').split(':').filter(Boolean), loader: { '.tsx': 'tsx' }, outfile: tmp + '/saida.cjs' });
const m = { exports: {} };
new Function('module', 'exports', 'require', r.outputFiles[0].text)(m, m.exports, require);
const SINO = m.exports.html;

// Contraste WCAG: vidro (branco a 84%) sobre o fundo mais escuro possível por baixo (sem contar o desfoque, que só clareia o pior caso).
const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = ([a, b, c]) => 0.2126 * f(a) + 0.7152 * f(b) + 0.0722 * f(c);
const razao = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const sobre = (fundo, alfa = 0.84) => hex(fundo).map((c) => Math.round(255 * alfa + c * (1 - alfa)));
const textos = { 'título/corpo grafite #16202A': '#16202A', 'texto secundário e hora #4A5562': '#4A5562', 'links do rodapé azul-noite #1E3350': '#1E3350', 'ícone azul-noite #1E3350 (mínimo 3:1)': '#1E3350' };
const fundos = { 'azul-noite #1E3350 (topo)': '#1E3350', 'grafite #16202A (menu, pior caso)': '#16202A', 'linha de tabela #FBFAF8': '#FBFAF8' };
const linhas = [];
for (const [nf, cf] of Object.entries(fundos)) {
  const bg = sobre(cf);
  for (const [nt, ct] of Object.entries(textos)) linhas.push(`${nt} sobre vidro sobre ${nf} [vidro=rgb(${bg})]: ${razao(hex(ct), bg).toFixed(2)}:1`);
}
writeFileSync(AQUI + 'contraste.txt', linhas.join('\n') + '\n');
console.log(linhas.join('\n'));

const CSS = le('packages/ui/src/tokens.css') + '\n' + le('packages/ui/src/botoes.css') + '\n' + readFileSync(AQUI + 'proposta.css', 'utf8') + `
*{box-sizing:border-box}html,body{margin:0}
body{font-family:var(--mx-fonte-texto);font-size:var(--mx-tamanho-texto);color:var(--mx-cor-grafite);background:var(--mx-cor-perola);min-height:100vh;display:flex;flex-direction:column}
.topo{background:var(--mx-cor-azul-noite);height:52px;display:flex;align-items:center;padding:0 12px 0 16px;gap:16px;flex:none}
.topo img{height:22px}.topo .esp{flex:1}.topo .u{color:var(--mx-cor-borda-cinza);font-size:var(--mx-tamanho-micro)}
.hamb{color:#fff;font-size:22px;width:24px}
.casca{display:flex;flex:1}
.menu{width:240px;background:var(--mx-cor-grafite);color:#fff;padding:16px 0;flex:none}
.menu h2{margin:12px 0 4px;padding:0 20px;font-size:var(--mx-tamanho-rotulo-menu);text-transform:uppercase;letter-spacing:.06em;color:var(--mx-cor-sol-claro)}
.menu a{display:block;padding:7px 20px;font-weight:var(--mx-peso-medio)}.menu a.at{background:var(--mx-cor-grafite-menu);margin:0 8px;border-radius:8px;padding-left:12px}
main{flex:1;min-width:0;padding:20px 24px;display:flex;flex-direction:column;gap:16px}
h1{margin:0;font-size:var(--mx-tamanho-h1);color:var(--mx-cor-azul-noite)}
.grade{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}
.cartao{background:#fff;border:1px solid var(--mx-cor-borda-tabela);border-radius:var(--mx-medida-canto-cartao);padding:16px}
.cartao h3{margin:0 0 8px;font-size:var(--mx-tamanho-titulo-cartao);text-transform:uppercase;letter-spacing:var(--mx-letras-caixa-alta);color:var(--mx-cor-rotulo-destaque)}
.cartao b{font-size:var(--mx-tamanho-titulo);font-weight:var(--mx-peso-numero-card)}
.cartao.az{background:var(--mx-cor-azul-noite);color:#fff;border-color:var(--mx-cor-azul-noite)}.cartao.az h3{color:var(--mx-cor-sol-claro)}
.cartao.so{background:var(--mx-cor-sol-laranja);color:#fff;border-color:var(--mx-cor-sol-laranja)}.cartao.so h3{color:#fff}
table{width:100%;border-collapse:collapse}th{text-align:left;font-size:var(--mx-tamanho-micro);text-transform:uppercase;letter-spacing:var(--mx-letras-caixa-alta);color:var(--mx-cor-rotulo-destaque);padding:8px 12px;border-bottom:1px solid var(--mx-cor-borda-tabela)}
td{height:var(--mx-medida-altura-linha-tabela);padding:0 12px;border-bottom:1px solid var(--mx-cor-borda-tabela)}tr:nth-child(even) td{background:var(--mx-cor-linha-alternada)}
.m .menu,.m .u{display:none}.m .grade{grid-template-columns:1fr 1fr}.m main{padding:16px 14px}.m .oc{display:none}
`;
function pagina(cls) {
  const cartoes = `<div class="cartao az"><h3>Pedidos hoje</h3><b>128</b></div><div class="cartao"><h3>Faturado no mês</h3><b>R$ 482.310,00</b></div><div class="cartao so"><h3>Sincronização</h3><b>14 pendentes</b></div><div class="cartao"><h3>Notas emitidas</h3><b>96</b></div>`;
  const linhasT = ['Mercado Boa Vista', 'Distribuidora Norte', 'Padaria Rio Branco', 'Atacado Manaus', 'Casa do Açaí', 'Rede Amazonas'].map((n, i) => `<tr><td>#${4120 - i}</td><td>${n}</td><td class="oc">Faturado</td><td>R$ ${(1840 + i * 377).toLocaleString('pt-BR')},00</td></tr>`).join('');
  return `<!doctype html><html lang="pt-BR" class="${cls}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}</style>
<header class="topo">${cls === 'm' ? '<span class="hamb">☰</span>' : ''}<img src="${logo}" alt="Macuxi ERP"><span class="esp"></span><span class="u">Maria Souza · Empresa Modelo</span>${SINO}</header>
<div class="casca"><nav class="menu"><h2>Operação</h2><a class="at">Início</a><a>Pedidos</a><a>Clientes</a><a>Produtos</a><h2>Fiscal</h2><a>Notas fiscais</a><a>Emissão</a><h2>Empresa</h2><a>Dados cadastrais</a><a>Acesso</a></nav>
<main><h1>Início</h1><div class="grade">${cartoes}</div><div class="cartao"><h3>Últimos pedidos</h3><table><tr><th>Pedido</th><th>Cliente</th><th class="oc">Situação</th><th>Valor</th></tr>${linhasT}</table></div></main></div></html>`;
}
writeFileSync(AQUI + 'sino-vidro-1366.html', pagina('d'));
writeFileSync(AQUI + 'sino-vidro-390.html', pagina('m'));
const nav = await chromium.launch();
for (const [w, h, n] of [[1366, 768, '1366'], [390, 844, '390']]) {
  const pg = await nav.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  await pg.goto('file://' + AQUI + `sino-vidro-${n}.html`);
  await pg.screenshot({ path: AQUI + `sino-vidro-${n}.png` });
  await pg.close();
}
await nav.close();
