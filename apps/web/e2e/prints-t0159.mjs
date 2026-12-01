#!/usr/bin/env node
/**
 * T-0159: capturas do menu único (BKO e Plataforma na mesma casca) em 1366 e 390 px, página inteira, com o menu aberto. Mostra o logo no topo do menu,
 * o grupo Plataforma (Empresas; Equipe Macuxi > Auditoria, Usuários; Integração; Notificações), o item ativo único e o menu que NÃO sai ao entrar num submenu.
 * Precisa de uma API falsa na porta indicada (`MACUXIERP_API_URL`) que responda /v1/auth/eu (com `acesso_config`), /v1/plataforma/auth/eu, /empresas e /equipe:
 *   MACUXIERP_API_URL=http://localhost:4099 MACUXI_E2E=1 pnpm --dir apps/web exec next dev -p 3150
 *   node apps/web/e2e/prints-t0159.mjs --base http://localhost:3150 --saida apps/web/prints/T-0159
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (n, p) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : p; };
const BASE = arg('base', 'http://localhost:3150');
const SAIDA = arg('saida', 'prints');
mkdirSync(SAIDA, { recursive: true });
let falhou = 0;
const confere = (ok, msg) => { console.log(`${ok ? 'ok    ' : 'FALHOU'} ${msg}`); if (!ok) falhou++; };
const TELAS = [
  { rota: '/plataforma', nome: '1-plataforma-empresas', grupo: 'Plataforma', ativo: 'Empresas', sub: null },
  { rota: '/plataforma/acesso', nome: '2-plataforma-equipe-usuarios', grupo: 'Plataforma', ativo: 'Usuários', sub: 'Equipe Macuxi' },
  { rota: '/plataforma/acesso/auditoria', nome: '3-plataforma-equipe-auditoria', grupo: 'Plataforma', ativo: 'Auditoria', sub: 'Equipe Macuxi' },
  { rota: '/cadastros/produtos', nome: '4-cadastros-produtos', grupo: 'Cadastros', ativo: 'Produtos', sub: null },
];
const browser = await chromium.launch();
for (const [largura, altura] of [[1366, 800], [390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: largura, height: altura }, locale: 'pt-BR', timezoneId: 'America/Manaus' });
  await ctx.addCookies([
    { name: 'mx_acesso', value: 'token-falso', url: BASE, httpOnly: true },
    { name: 'mx_refresh', value: 'mx=falso', url: BASE, httpOnly: true },
    { name: 'mx_filial', value: '00000000-0000-4000-8000-0000000000f1', url: BASE, httpOnly: true },
    { name: 'mx_config', value: 'config-falso', domain: new URL(BASE).hostname, path: '/plataforma', httpOnly: true },
  ]);
  const p = await ctx.newPage();
  const menu = p.locator('#menu-principal');
  for (const t of TELAS) {
    await p.goto(`${BASE}${t.rota}`, { waitUntil: 'networkidle' });
    await p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
    if (largura <= 800) await p.getByRole('button', { name: /menu/i }).first().click();
    const abertos = (await menu.locator('button[aria-expanded="true"]').allInnerTexts()).map((s) => s.replace(/[⌄›]/g, '').trim());
    confere(abertos[0]?.toLowerCase() === t.grupo.toLowerCase() && abertos.length === (t.sub ? 2 : 1), `${largura} ${t.rota}: grupos abertos ${JSON.stringify(abertos)}`);
    const ativo = (await menu.locator('a[aria-current="page"]').allInnerTexts()).map((s) => s.trim());
    confere(ativo.length === 1 && ativo[0] === t.ativo, `${largura} ${t.rota}: item ativo ${JSON.stringify(ativo)}`);
    confere((await p.locator('a[aria-label="Ir para o Início"][href="/"]').count()) >= 1, `${largura} ${t.rota}: logo é link para o Início`);
    const grupos = (await menu.locator('h2 button > span:first-child').allInnerTexts()).map((s) => s.trim());
    confere(JSON.stringify(grupos) === JSON.stringify([...grupos].sort((a, b) => a.localeCompare(b, 'pt-BR'))), `${largura} ${t.rota}: grupos em ordem alfabética ${JSON.stringify(grupos)}`);
    confere(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${largura} ${t.rota}: sem rolagem horizontal`);
    await p.screenshot({ path: `${SAIDA}/${largura}-${t.nome}.png`, fullPage: true });
    if (largura <= 800) await p.getByRole('button', { name: /menu/i }).first().click().catch(() => undefined);
  }
  if (largura > 800) {
    // Entrar num submenu pelo clique não troca o menu: o mesmo grupo segue aberto e só o ativo muda.
    await p.goto(`${BASE}/plataforma`, { waitUntil: 'networkidle' });
    await menu.getByRole('button', { name: /Equipe Macuxi/ }).click();
    await menu.getByRole('link', { name: 'Usuários' }).click();
    await p.waitForURL('**/plataforma/acesso');
    const abertos = (await menu.locator('button[aria-expanded="true"]').allInnerTexts()).map((s) => s.replace(/[⌄›]/g, '').trim());
    confere(JSON.stringify(abertos.map((s) => s.toLowerCase())) === JSON.stringify(['plataforma', 'equipe macuxi']), `${largura} clique em Usuários mantém o menu: ${JSON.stringify(abertos)}`);
    await p.getByRole('link', { name: 'Ir para o Início' }).first().click();
    await p.waitForURL(`${BASE}/`);
    confere(true, `${largura} o logo leva ao Início`);
  }
  await ctx.close();
}
await browser.close();
process.exit(falhou ? 1 : 0);
