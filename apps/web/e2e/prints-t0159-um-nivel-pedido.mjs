#!/usr/bin/env node
/**
 * T-0159: detalhe do pedido com a trilha clicável (Vendas › Pedidos › Pedido N) em 1366 e 390 px, página inteira. Todo nível anterior é link; só o último é texto.
 * Clicar em "Pedidos" volta à lista. Massa e servidores como em `prints-t0159-a2-pedido.mjs`:
 *   source tests/e2e/apoio-e2e.sh; rodar_roteiro_dev tests/e2e/api-prints-t0158.ts apps/web/e2e/prints-t0159-um-nivel-pedido.mjs 3203 3103 <saida>
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const argumento = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const BASE = argumento('base', 'http://localhost:3103');
const SAIDA = argumento('saida', 'apps/web/prints/T-0159-plataforma-um-nivel');
const dados = JSON.parse(readFileSync(argumento('dados', ''), 'utf8'));
const ADM = { ...dados.usuarios[0], senha: dados.senha };
const PEDIDO = dados.t0158.pedidos[0].id;
mkdirSync(SAIDA, { recursive: true });
let falhou = 0;
const confere = (ok, msg) => { console.log(`${ok ? 'ok    ' : 'FALHOU'} ${msg}`); if (!ok) falhou++; };
const pronta = (p) => p.waitForLoadState('networkidle').catch(() => undefined);
const nav = await chromium.launch({ channel: 'chromium', args: ['--lang=pt-BR'] });
for (const [w, h] of [[1366, 768], [390, 844]]) {
  const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Manaus' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(90_000);
  await p.goto(`${BASE}/login`);
  await pronta(p);
  await p.getByLabel('E-mail').fill(ADM.email);
  await p.getByLabel('Senha', { exact: true }).fill(ADM.senha);
  await p.getByRole('button', { name: 'Entrar' }).click();
  await p.waitForURL((u) => !new URL(u).pathname.startsWith('/login'));
  if (new URL(p.url()).pathname.startsWith('/filial')) {
    await p.getByRole('radio').first().waitFor();
    await p.getByLabel(/Matriz Manaus/).check();
    await p.getByRole('button', { name: /Continuar|Entrar|Selecionar/ }).click();
    await p.waitForURL((u) => !new URL(u).pathname.startsWith('/filial'));
  }
  await pronta(p);
  await p.waitForTimeout(1500);
  for (let i = 0; i < 4; i++) { await p.goto(`${BASE}/pedido/pedidos/${PEDIDO}`); await pronta(p); if (new URL(p.url()).pathname === `/pedido/pedidos/${PEDIDO}`) break; await p.waitForTimeout(1500); }
  await p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
  const trilha = p.locator('nav.trilha-tela');
  const niveis = await trilha.locator('li').count();
  const links = await trilha.locator('a').allInnerTexts();
  const atual = (await trilha.locator('[aria-current="page"]').allInnerTexts()).map((s) => s.trim());
  confere(niveis >= 2 && links.length === niveis - 1, `${w} trilha: ${niveis} níveis, ${links.length} links ${JSON.stringify(links)}, atual ${JSON.stringify(atual)}`);
  confere(atual.length === 1 && /^Pedido/.test(atual[0] ?? ''), `${w} só o último nível é texto: ${JSON.stringify(atual)}`);
  await p.screenshot({ path: `${SAIDA}/${w}-2-pedido-detalhe-trilha.png`, fullPage: true });
  await trilha.getByRole('link', { name: 'Pedidos' }).last().click();
  await p.waitForURL((u) => new URL(u).pathname === '/pedido/pedidos');
  confere(true, `${w} o nível "Pedidos" volta à lista`);
  await ctx.close();
}
await nav.close();
process.exit(falhou ? 1 : 0);
