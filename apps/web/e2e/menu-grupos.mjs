#!/usr/bin/env node
/**
 * T-0142 e T-0152: capturas do menu lateral em grupos (um grupo aberto por vez) em 1366 e 1920, sem o indicador do Next.
 * Uso (shell em `next dev` com a API falsa e MACUXIERP_FALSO_TODOS=1, que licencia todos os módulos):
 *   node apps/web/e2e/menu-grupos.mjs --base http://localhost:3142 --saida <pasta>
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (n, p) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : p; };
const BASE = arg('base', 'http://localhost:3142');
const SAIDA = arg('saida', 'prints');
mkdirSync(SAIDA, { recursive: true });
const browser = await chromium.launch();
let falhou = 0;
const confere = (ok, msg) => { console.log(`${ok ? 'ok    ' : 'FALHOU'} ${msg}`); if (!ok) falhou++; };
const CASOS = [
  { rota: '/pedido/pedidos', grupo: 'Vendas', nome: 'vendas', itens: ['Pedidos'], fechados: ['Faturamento', 'Empresa'] },
  { rota: '/faturamento/notas', grupo: 'Faturamento', nome: 'faturamento', itens: ['Notas fiscais', 'Regras fiscais'], fechados: ['Vendas', 'Empresa'] },
  // T-0152: a Integração FDV é Empresa > Integração (o grupo Integrações saiu); Licenças deixou o grupo Conta.
  { rota: '/empresa/integracao', grupo: 'Empresa', nome: 'empresa', itens: ['Dados cadastrais', 'Licenças', 'Integração'], fechados: ['Vendas', 'Faturamento', 'Parâmetros', 'Acesso'] },
  { rota: '/parametros/geral', grupo: 'Parâmetros', nome: 'parametros', itens: ['Geral', 'Vendas e pedido', 'Faturamento e NF-e', 'Fiscal', 'Integração', 'Cadastros', 'Carteira'], fechados: ['Empresa', 'Acesso'] },
  { rota: '/acesso/usuarios', grupo: 'Acesso', nome: 'acesso', itens: ['Usuários', 'Auditoria'], fechados: ['Empresa', 'Parâmetros'] },
];
for (const largura of [1366, 1920]) {
  const ctx = await browser.newContext({ viewport: { width: largura, height: 800 }, locale: 'pt-BR', timezoneId: 'America/Manaus' });
  await ctx.addCookies([{ name: 'mx_acesso', value: 'token-falso', url: BASE, httpOnly: true }, { name: 'mx_refresh', value: 'mx=falso', url: BASE, httpOnly: true }, { name: 'mx_filial', value: '00000000-0000-4000-8000-0000000000f1', url: BASE, httpOnly: true }]);
  const p = await ctx.newPage();
  const menu = p.locator('#menu-principal');
  const abertos = () => menu.locator('button[aria-expanded="true"]').allInnerTexts();
  for (const c of CASOS) {
    await p.goto(`${BASE}${c.rota}`, { waitUntil: 'networkidle' });
    await p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
    const ab = await abertos();
    confere(ab.length === 1 && ab[0].toLowerCase().includes(c.grupo.toLowerCase()), `${largura} ${c.rota}: aberto = ${JSON.stringify(ab)}`);
    const texto = await menu.innerText();
    if (c.nome === 'empresa') confere((await menu.locator('a[href="/empresa/integracao"]').count()) === 1, `${largura} ${c.rota}: item Integração visível (pelo href)`);
    for (const i of c.itens) confere(texto.includes(i), `${largura} ${c.rota}: item "${i}" visível`);
    for (const f of c.fechados) confere((await menu.locator('button[aria-expanded="false"]', { hasText: f }).count()) >= 1, `${largura} ${c.rota}: grupo "${f}" fechado e visível`);
    const alt = await menu.locator('a[aria-current="page"]').evaluate((e) => e.getBoundingClientRect().height);
    confere(Math.round(alt) === 32, `${largura} ${c.rota}: item do menu com 32 px (${alt})`);
    await p.screenshot({ path: `${SAIDA}/menu-${c.nome}-${largura}.png` });
  }
  // clique: abrir um grupo fecha o outro
  await p.goto(`${BASE}/pedido/pedidos`, { waitUntil: 'networkidle' });
  await menu.locator('button[aria-expanded="false"]', { hasText: 'Faturamento' }).click();
  const ab = await abertos();
  confere(ab.length === 1 && ab[0].toLowerCase().includes('faturamento'), `${largura} clique em Faturamento fecha Vendas: aberto = ${JSON.stringify(ab)}`);
  await ctx.close();
}
await browser.close();
process.exit(falhou ? 1 : 0);
