#!/usr/bin/env node
/**
 * T-0149: capturas do novo cabeçalho do BKO (assinatura A a 28 px na faixa de 64 px, data e hora, trilha e perfil de 3 linhas) em 1366 e 390 px,
 * das telas Usuários e perfis e Clientes, contra a API real do `tests/e2e/api-real.ts` (banco efêmero). deviceScaleFactor 1.
 * Autônomo (sem importar de fora do pacote). Uso: com o pg-local de pé, `source tests/e2e/apoio-e2e.sh; rodar_roteiro_dev tests/e2e/api-real.ts apps/web/e2e/prints-t0149.mjs 3210 3110 <pasta>`.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const argumento = (nome, padrao) => { const i = process.argv.indexOf(`--${nome}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : padrao; };
const BASE = argumento('base', 'http://localhost:3110');
const SAIDA = argumento('saida', 'prints');
const dados = JSON.parse(readFileSync(argumento('dados', ''), 'utf8'));
const adm = { ...dados.usuarios.find((u) => u.empresa === 'loja-a' && u.perfil === 'administrador'), senha: dados.senha };
mkdirSync(SAIDA, { recursive: true });

const navegador = await chromium.launch({ channel: 'chromium', args: ['--lang=pt-BR'] });
const novoContexto = (nav, opcoes) => nav.newContext({ ...opcoes, locale: 'pt-BR', timezoneId: 'America/Manaus' });
/** Login único: e-mail e senha na raiz (a API decide o destino). O formulário é controlado: espera hidratar antes de preencher. */
async function entrar(pagina, base, u) {
  await pagina.goto(`${base}/login`);
  await pagina.waitForLoadState('networkidle').catch(() => undefined);
  await pagina.getByLabel('E-mail').fill(u.email);
  await pagina.getByLabel('Senha', { exact: true }).fill(u.senha);
  await pagina.getByRole('button', { name: 'Entrar' }).click();
}
let falhou = 0;
const confere = (ok, msg) => { console.log(`${ok ? 'ok    ' : 'FALHOU'} ${msg}`); if (!ok) falhou++; };
const TELAS = [
  { rota: '/core/usuarios', nome: 'usuarios-e-perfis', trilha: ['Empresa', 'Usuários e perfis'], links: 1 },
  { rota: '/cadastros/clientes', nome: 'clientes', trilha: ['Cadastros', 'Clientes'], links: 0 /* o grupo leva ao 1º item, que é a própria tela: sem link */ },
];

for (const [largura, altura] of [[1366, 800], [390, 844]]) {
  const ctx = await novoContexto(navegador, { viewport: { width: largura, height: altura }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.setDefaultTimeout(60_000);
  await entrar(p, BASE, adm);
  await p.getByLabel(/Matriz Manaus/).check();
  await p.getByRole('button', { name: /Continuar|Entrar|Selecionar/ }).click();
  await p.waitForURL((u) => new URL(u).pathname === '/');
  for (const t of TELAS) {
    await p.goto(`${BASE}${t.rota}`, { waitUntil: 'networkidle' });
    await p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
    const topo = p.locator('header.topo');
    const trilha = p.getByRole('navigation', { name: 'Você está em' });
    const itens = (await trilha.locator('li').allInnerTexts()).map((s) => s.replace('›', '').trim());
    confere(JSON.stringify(itens) === JSON.stringify(t.trilha), `${largura} ${t.rota}: trilha ${JSON.stringify(itens)}`);
    confere((await trilha.locator('a').count()) === t.links && (await trilha.locator('[aria-current="page"]').count()) === 1, `${largura} ${t.rota}: ${t.links} link(s) na trilha e só o último é a página atual`);
    if (largura <= 800 && t.links > 0) {
      const alturas = await trilha.locator('a').evaluateAll((as) => as.map((a) => a.getBoundingClientRect().height));
      confere(alturas.length > 0 && alturas.every((h) => h >= 44), `${largura} ${t.rota}: link da trilha com ${alturas.map((h) => Math.round(h))} px de toque (mín. 44)`);
    }
    const dataVisivel = (await p.locator(largura > 600 ? '.data-longa' : '.data-curta').innerText()).trim();
    confere(/^(Segunda|Seg\.), 30 (de novembro de|nov\.) 2026 - \d\d:\d\d$/.test(dataVisivel), `${largura} ${t.rota}: data "${dataVisivel}"`);
    const caixa = await topo.boundingBox();
    const logo = await p.locator(largura > 800 ? '.marca-desktop img' : '.marca-celular img').boundingBox();
    if (largura > 800) {
      confere(Math.round(caixa.height) === 64 && Math.round(logo.height) === 28 && Math.round(logo.x) === 18, `${largura}: faixa ${caixa.height} px, logo A de ${logo.height} px a ${logo.x} px da borda`);
      const linhas = await p.locator('.menu-usuario .identidade > span').allInnerTexts();
      confere(linhas.length === 3 && linhas[1].includes('Comercial') && linhas[2] === 'Administrador' && !linhas.join('').includes('@'), `${largura}: perfil em 3 linhas ${JSON.stringify(linhas)}`);
    } else {
      confere(await p.locator('.menu-usuario .identidade').isHidden(), `${largura}: só o avatar no botão do perfil`);
    }
    confere(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${largura} ${t.rota}: sem rolagem horizontal`);
    await p.screenshot({ path: `${SAIDA}/${t.nome}-${largura}.png`, clip: { x: 0, y: 0, width: largura, height: altura } });
  }
  if (largura <= 800) {
    await p.getByRole('button', { name: /^Menu do usuário/ }).click();
    confere(await p.locator('.menu-usuario-cabecalho').isVisible(), `${largura}: o cabeçalho com empresa e função aparece ao tocar no avatar`);
    await p.screenshot({ path: `${SAIDA}/perfil-aberto-${largura}.png`, clip: { x: 0, y: 0, width: largura, height: altura } });
  }
  await ctx.close();
}
await navegador.close();
if (falhou) { console.error(`${falhou} conferência(s) falharam`); process.exit(1); }
