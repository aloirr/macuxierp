#!/usr/bin/env node
/**
 * T-0159: Plataforma > Usuários com a janela de "Editar" aberta sobre a lista, em 1366 e 390 px, página inteira. Confere que "Editar" e "+ Novo" abrem a
 * janela (sem trocar de página), que os botões ficam no rodapé da janela e que o endereço antigo da página separada leva à lista com a janela.
 * Precisa da API falsa em `MACUXIERP_API_URL` (como em `prints-t0159.mjs`):
 *   MACUXIERP_API_URL=http://localhost:4099 MACUXI_E2E=1 pnpm --dir apps/web exec next dev -p 3150
 *   node apps/web/e2e/prints-t0159-um-nivel.mjs --base http://localhost:3150 --saida apps/web/prints/T-0159-plataforma-um-nivel
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (n, p) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : p; };
const BASE = arg('base', 'http://localhost:3150');
const SAIDA = arg('saida', 'prints');
const LUANA = '8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d';
mkdirSync(SAIDA, { recursive: true });
let falhou = 0;
const confere = (ok, msg) => { console.log(`${ok ? 'ok    ' : 'FALHOU'} ${msg}`); if (!ok) falhou++; };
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
  await p.goto(`${BASE}/plataforma/acesso`, { waitUntil: 'networkidle' });
  await p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
  // "Editar" da linha da Luana abre a janela sobre a lista, na mesma página.
  await p.getByRole('row', { name: /Luana/ }).getByRole('button', { name: 'Editar' }).click();
  const janela = p.getByRole('dialog');
  await janela.waitFor();
  confere(new URL(p.url()).pathname === '/plataforma/acesso' && new URL(p.url()).searchParams.get('editar') === LUANA, `${largura} Editar: URL fica na lista com ?editar=`);
  confere((await janela.innerText()).includes('Editar usuário'), `${largura} a janela se chama "Editar usuário"`);
  const botoes = (await janela.locator('button, a.mx-botao-secundario').allInnerTexts()).map((s) => s.trim()).filter(Boolean);
  confere(botoes.includes('Salvar') && botoes.includes('Descartar'), `${largura} Salvar e Descartar no rodapé da janela: ${JSON.stringify(botoes)}`);
  confere(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${largura} sem rolagem horizontal`);
  await p.screenshot({ path: `${SAIDA}/${largura}-1-plataforma-usuarios-janela-editar.png`, fullPage: true });
  await p.keyboard.press('Escape');
  await janela.waitFor({ state: 'detached' });
  await p.getByRole('link', { name: '+ Novo' }).click();
  await p.getByRole('dialog').waitFor();
  confere((await p.getByRole('dialog').innerText()).includes('Novo usuário'), `${largura} + Novo abre a janela "Novo usuário"`);
  // O endereço antigo da página separada leva à lista com a janela.
  await p.goto(`${BASE}/plataforma/acesso/${LUANA}`, { waitUntil: 'networkidle' });
  confere(new URL(p.url()).pathname === '/plataforma/acesso' && (await p.getByRole('dialog').count()) === 1, `${largura} /acesso/<id> redireciona para a lista com a janela`);
  await ctx.close();
}
await browser.close();
process.exit(falhou ? 1 : 0);
