#!/usr/bin/env node
/**
 * T-0152: capturas do menu único (Empresa, Parâmetros e Acesso) em 1366, 1920 e 390 px, para comparar com a simulação aprovada
 * (docs/design/simulacoes/menu-empresa-acesso). Shell em `next dev` com a API falsa e todos os módulos licenciados:
 *   MACUXIERP_FALSO_TODOS=1 MACUXI_E2E=1 pnpm --dir apps/web exec next dev -p 3142
 *   node apps/web/e2e/prints-t0152.mjs --base http://localhost:3142 --saida apps/web/prints/T-0152
 * Os prints dos painéis de Parâmetros (12 e 12b) foram tirados com um descritor falso de três painéis no registro e valores fixos na leitura (só no local,
 * nunca commitado): com o registro vazio, a seção mostra a faixa "em montagem" até o PR de cada módulo dono registrar o descritor.
 * Confere o grupo aberto, o item ativo, os redirecionamentos 308 e a gaveta a 390 px (menu fechado, abre ao tocar).
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (n, p) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : p; };
const BASE = arg('base', 'http://localhost:3142');
const SAIDA = arg('saida', 'prints');
mkdirSync(SAIDA, { recursive: true });
let falhou = 0;
const confere = (ok, msg) => { console.log(`${ok ? 'ok    ' : 'FALHOU'} ${msg}`); if (!ok) falhou++; };
const TELAS = [
  { rota: '/empresa/dados-cadastrais', nome: '2-dados-cadastrais', grupo: 'Empresa', ativo: 'Dados cadastrais' },
  { rota: '/empresa/licencas', nome: '3-licencas', grupo: 'Empresa', ativo: 'Licenças' },
  { rota: '/empresa/integracao?aba=api', nome: '4-integracao-api', grupo: 'Empresa', ativo: 'Integração', aba: 'API' },
  { rota: '/empresa/integracao?aba=conector', nome: '5-integracao-conector', grupo: 'Empresa', ativo: 'Integração', aba: 'Conector' },
  { rota: '/acesso/usuarios', nome: '6-acesso-usuarios', grupo: 'Acesso', ativo: 'Usuários' },
  { rota: '/acesso/auditoria', nome: '6b-acesso-auditoria', grupo: 'Acesso', ativo: 'Auditoria' },
  { rota: '/parametros/vendas-e-pedido', nome: '12-parametros-vendas-pedido', grupo: 'Parâmetros', ativo: 'Vendas e pedido' },
];
const REDIRECIONAMENTOS = [
  ['/licencas', '/empresa/licencas'], ['/core/licencas', '/empresa/licencas'], ['/core/empresa', '/empresa/dados-cadastrais'],
  ['/core/usuarios?busca=ana', '/acesso/usuarios?busca=ana'], ['/core/auditoria?de=2026-11-01', '/acesso/auditoria?de=2026-11-01'],
  ['/integracao-fdv/integracao-fdv', '/empresa/integracao'],
];
const browser = await chromium.launch();
for (const [largura, altura] of [[1366, 800], [1920, 1000], [390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: largura, height: altura }, locale: 'pt-BR', timezoneId: 'America/Manaus' });
  await ctx.addCookies([{ name: 'mx_acesso', value: 'token-falso', url: BASE, httpOnly: true }, { name: 'mx_refresh', value: 'mx=falso', url: BASE, httpOnly: true }, { name: 'mx_filial', value: '00000000-0000-4000-8000-0000000000f1', url: BASE, httpOnly: true }]);
  const p = await ctx.newPage();
  const menu = p.locator('#menu-principal');
  for (const t of TELAS) {
    await p.goto(`${BASE}${t.rota}`, { waitUntil: 'networkidle' });
    await p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
    if (largura <= 800) await p.getByRole('button', { name: /menu/i }).first().click();
    const abertos = await menu.locator('button[aria-expanded="true"]').allInnerTexts();
    confere(abertos.length === 1 && abertos[0].toLowerCase().startsWith(t.grupo.toLowerCase()), `${largura} ${t.rota}: grupo aberto ${JSON.stringify(abertos)}`);
    const ativo = (await menu.locator('a[aria-current="page"]').allInnerTexts()).map((s) => s.trim());
    confere(ativo.length === 1 && ativo[0] === t.ativo, `${largura} ${t.rota}: item ativo ${JSON.stringify(ativo)}`);
    if (t.aba) confere((await p.getByRole('tab', { name: t.aba, selected: true }).count()) === 1, `${largura} ${t.rota}: aba ${t.aba} ativa`);
    confere(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${largura} ${t.rota}: sem rolagem horizontal`);
    await p.screenshot({ path: `${SAIDA}/${largura}-${t.nome}.png` });
    if (largura <= 800) await p.getByRole('button', { name: /menu/i }).first().click().catch(() => undefined);
  }
  if (largura === 1366) {
    for (const [de, para] of REDIRECIONAMENTOS) {
      await p.goto(`${BASE}${de}`, { waitUntil: 'domcontentloaded' });
      const u = new URL(p.url());
      confere(`${u.pathname}${u.search}` === para, `${largura} ${de} -> ${u.pathname}${u.search}`);
    }
    await p.goto(`${BASE}/empresa/integracao`, { waitUntil: 'networkidle' });
    await p.getByRole('tab', { name: 'API' }).click();
    await p.waitForURL((u) => new URL(u).searchParams.get('aba') === 'api');
    confere(true, `${largura}: clicar na aba API grava ?aba=api na URL`);
  }
  await ctx.close();
}
await browser.close();
process.exit(falhou ? 1 : 0);
