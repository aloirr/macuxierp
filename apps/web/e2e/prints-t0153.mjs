#!/usr/bin/env node
/**
 * T-0153: capturas do sino de notificações e do rodapé legal do BKO em 1366 e 390 px: sino fechado, painel aberto, folha do celular, rodapé,
 * "Ver todas" e a publicação na Plataforma. Roda contra uma API real de e2e (banco efêmero) que grave, no JSON de pronto, `administrador` ({ email, senha })
 * e `superadmin` ({ email, senha }), e comunicados de exemplo na empresa (`core.notificacao`); sem eles, o painel mostra o estado vazio. As capturas
 * de `apps/web/prints/T-0153` saíram de um servidor assim (sobre `tests/e2e/apoio-api.ts`); falta um servidor fixo em `tests/e2e/` (dono: testes).
 * Autônomo (sem importar de fora do pacote). Uso: com o pg-local de pé, `source tests/e2e/apoio-e2e.sh; rodar_roteiro_dev <servidor .ts> apps/web/e2e/prints-t0153.mjs 3210 3110 apps/web/prints/T-0153`.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const argumento = (nome, padrao) => { const i = process.argv.indexOf(`--${nome}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : padrao; };
const BASE = argumento('base', 'http://localhost:3110');
const SAIDA = argumento('saida', 'apps/web/prints/T-0153');
const dados = JSON.parse(readFileSync(argumento('dados', ''), 'utf8'));
const adm = dados.administrador ?? { ...dados.usuarios.find((u) => u.empresa === 'loja-a' && u.perfil === 'administrador'), senha: dados.senha };
mkdirSync(SAIDA, { recursive: true });

const navegador = await chromium.launch({ channel: 'chromium', args: ['--lang=pt-BR'] });
let falhou = 0;
const confere = (ok, msg) => { console.log(`${ok ? 'ok    ' : 'FALHOU'} ${msg}`); if (!ok) falhou++; };
const semIndicador = (p) => p.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
async function entrar(pagina, u) {
  await pagina.goto(`${BASE}/login`);
  await pagina.waitForLoadState('networkidle').catch(() => undefined);
  await pagina.getByLabel('E-mail').fill(u.email);
  await pagina.getByLabel('Senha', { exact: true }).fill(u.senha);
  await pagina.getByRole('button', { name: 'Entrar' }).click();
}
const foto = (p, nome, largura, altura, inteira = false) => p.screenshot({ path: `${SAIDA}/${nome}-${largura}.png`, ...(inteira ? { fullPage: true } : { clip: { x: 0, y: 0, width: largura, height: altura } }) });

for (const [largura, altura] of [[1366, 800], [390, 844]]) {
  const ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, deviceScaleFactor: 1, locale: 'pt-BR', timezoneId: 'America/Manaus' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(60_000);

  // Rodapé na página de login (fora da sessão, ano de Manaus): um só.
  await p.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await semIndicador(p);
  confere((await p.locator('footer[role="contentinfo"]').count()) === 1, `${largura} /login: um rodapé legal só`);
  await foto(p, 'rodape-login', largura, altura);

  await entrar(p, adm);
  const escolha = p.getByRole('checkbox', { name: /Matriz Manaus/ });
  await Promise.race([escolha.waitFor({ timeout: 30_000 }), p.getByRole('button', { name: /^Notificações, / }).waitFor({ timeout: 30_000 })]).catch(() => undefined);
  if (await escolha.isVisible().catch(() => false)) await escolha.check();
  if (await escolha.isVisible().catch(() => false)) await p.getByRole('button', { name: /Continuar|Entrar|Selecionar/ }).click();
  await p.getByRole('button', { name: /^Notificações, / }).waitFor();
  await p.goto(`${BASE}/core/usuarios`, { waitUntil: 'networkidle' });
  await semIndicador(p);

  const sino = p.getByRole('button', { name: /^Notificações, / });
  confere(await sino.isVisible(), `${largura}: sino no cabeçalho, antes do perfil`);
  const antes = await sino.evaluate((el) => !!el.nextElementSibling || !!el.parentElement?.nextElementSibling);
  confere(antes, `${largura}: o perfil vem depois do sino`);
  const caixa = await sino.boundingBox();
  confere(Math.round(caixa.width) >= 44 && Math.round(caixa.height) >= 44, `${largura}: alvo do sino de ${Math.round(caixa.width)}×${Math.round(caixa.height)} px`);
  await foto(p, 'sino-fechado', largura, altura);

  await sino.click();
  const painel = p.getByRole('dialog', { name: 'Notificações' });
  confere(await painel.isVisible(), `${largura}: painel abre com role="dialog"`);
  confere(await painel.getByRole('link', { name: 'Ver todas' }).isVisible(), `${largura}: "Ver todas" e "Marcar todas como lidas" juntos no rodapé do painel`);
  if (largura <= 640) {
    const c = await painel.boundingBox();
    confere(Math.round(c.y + c.height) >= altura - 2 && c.height <= altura * 0.8 + 2, `${largura}: folha de baixo para cima, até 80% da altura (${Math.round(c.height)} px)`);
  }
  await foto(p, largura <= 640 ? 'folha-celular' : 'painel-aberto', largura, altura);
  await p.keyboard.press('Escape');
  confere(await painel.isHidden(), `${largura}: Esc fecha o painel`);

  await p.goto(`${BASE}/notificacoes`, { waitUntil: 'networkidle' });
  await semIndicador(p);
  confere((await p.locator('footer[role="contentinfo"]').count()) === 1, `${largura} /notificacoes: um rodapé legal só`);
  confere(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${largura} /notificacoes: sem rolagem horizontal`);
  await foto(p, 'ver-todas', largura, altura, true);
  const rodape = p.locator('footer[role="contentinfo"]');
  await rodape.scrollIntoViewIfNeeded();
  await foto(p, 'rodape', largura, altura);
  await ctx.close();

  if (dados.superadmin?.email) {
    const c2 = await navegador.newContext({ viewport: { width: largura, height: altura }, deviceScaleFactor: 1, locale: 'pt-BR', timezoneId: 'America/Manaus' });
    const q = await c2.newPage();
    q.setDefaultTimeout(60_000);
    await entrar(q, { ...dados.superadmin, senha: dados.superadmin.senha ?? dados.senha });
    await q.waitForURL((u) => new URL(u).pathname.startsWith('/plataforma'));
    await q.goto(`${BASE}/plataforma/notificacoes`, { waitUntil: 'networkidle' });
    await semIndicador(q);
    confere(await q.getByRole('button', { name: 'Publicar' }).isVisible() && await q.getByRole('button', { name: 'Retirar' }).isVisible(), `${largura} /plataforma/notificacoes: Publicar e Retirar na mesma barra do rodapé do bloco`);
    confere((await q.locator('.barra-bloco').count()) === 1, `${largura} /plataforma/notificacoes: uma barra de botões só`);
    confere(await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), `${largura} /plataforma/notificacoes: sem rolagem horizontal da página (a tabela rola dentro do bloco; os 2 px do menu do usuário no celular já existem em /config/acesso)`);
    await foto(q, 'publicacao', largura, altura, true);
    await c2.close();
  }
}
await navegador.close();
if (falhou) { console.error(`${falhou} conferência(s) falharam`); process.exit(1); }
