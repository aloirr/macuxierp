#!/usr/bin/env node
/**
 * T-0142: capturas do menu lateral em grupos (um grupo aberto, em duas telas) em 1366 e 1920, sem o indicador do Next.
 * Uso (shell em `next dev` com a API falsa): node apps/web/e2e/menu-grupos.mjs --base http://localhost:3142 --saida <pasta>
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
for (const largura of [1366, 1920]) {
  const ctx = await browser.newContext({ viewport: { width: largura, height: 800 }, locale: 'pt-BR', timezoneId: 'America/Manaus' });
  await ctx.addCookies([{ name: 'mx_acesso', value: 'token-falso', url: BASE, httpOnly: true }, { name: 'mx_refresh', value: 'mx=falso', url: BASE, httpOnly: true }, { name: 'mx_filial', value: '00000000-0000-4000-8000-0000000000f1', url: BASE, httpOnly: true }]);
  const p = await ctx.newPage();
  for (const [rota, grupo, nome] of [['/pedido/pedidos', 'Vendas', 'vendas'], ['/faturamento/notas', 'Faturamento', 'faturamento']]) {
    await p.goto(`${BASE}${rota}`, { waitUntil: 'networkidle' });
    await p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
    const abertos = await p.locator('#menu-principal button[aria-expanded="true"]').allInnerTexts();
    const ok = abertos.length === 1 && abertos[0].toLowerCase().includes(grupo.toLowerCase());
    console.log(`${ok ? 'ok ' : 'FALHOU'} ${largura} ${rota}: aberto = ${JSON.stringify(abertos)}`);
    if (!ok) falhou++;
    await p.screenshot({ path: `${SAIDA}/menu-${nome}-${largura}.png` });
  }
  await ctx.close();
}
await browser.close();
process.exit(falhou ? 1 : 0);
