/**
 * T-0008, parte 2 (atualizado na T-0044 e na v0.3.28): o menu do shell (`apps/web/src/lib/menu.ts`) × as rotas que os módulos
 * declaram para as telas (`modules/cadastros/web/paginas.ts` e `modules/core/web/paginas.ts`).
 * D-02 corrigido (PR #72): o href de um item vem da rota da primeira página VISÍVEL que o módulo declara para aquele rótulo
 * (`apps/web/src/lib/paginas.ts`, `PAGINAS_REGISTRADAS`), não do slug do rótulo.
 * Decisão do PO na v0.3.28: página sem tela pronta (`ROTAS_SEM_TELA`) não aparece no menu nem abre pela URL. O item some quando
 * todas as páginas dele estão ocultas; o item "Empresa" abre no "Ambiente fiscal". A lista esperada aqui é a da decisão, não a
 * do próprio shell: o teste confere que cada rota oculta da decisão está em `ROTAS_SEM_TELA` e que nenhuma vira link.
 * T-0123 (v0.3.32): Estoque e Tabelas oficiais (lote A, #979) e Condições de pagamento e Equipe e carteira (lote B, #988) ganharam
 * tela e voltaram ao menu; na T-0125 (#984) a Empresa abre na própria página, com o Ambiente fiscal dentro. As Regras fiscais
 * ganharam tela na T-0127 (#1018) e voltaram ao menu, soltas, sem grupo, como "Pedidos" (decisão do PO, 28/11 09h03; a seção de
 * um item só vira item solto, RD-2379). `ROTAS_SEM_TELA` fica só com o certificado e a exportação da Empresa.
 * T-0151 (ADR 0025): a tela "Equipe e carteira" sai do web e o item sai do manifesto do cadastros (a carteira passa ao usuário).
 * Enquanto os dois PRs não entram, o teste aceita os dois estados: com o item, ele tem rota, página e abre pela URL; sem o item,
 * nenhum link nem página aponta para `/cadastros/equipe` e o resto do menu segue igual.
 */
import { describe, expect, it } from 'vitest';
import { montarMenu, resolverPagina } from '../../../apps/web/src/lib/menu';
import { PAGINAS_REGISTRADAS, ROTAS_SEM_TELA } from '../../../apps/web/src/lib/paginas';
import { manifest as cadastros } from '../../../modules/cadastros/manifest';
import { manifest as core } from '../../../modules/core/manifest';
import { manifest as fiscal } from '../../../modules/fiscal/manifest';
import { PAGINA_CARGA, PAGINAS } from '../../../modules/cadastros/web/index';
import { PAGINAS_CORE } from '../../../modules/core/web/index';
import { PAGINAS_FISCAL, ROTA_REGRAS } from '../../../modules/fiscal/web/index';

const manifestos = [core, cadastros, fiscal];
const menu = montarMenu(
  manifestos.map((m) => ({ id: m.id, menus: [...(m.web?.menus ?? [])] })),
  manifestos,
  'administrador',
);
const hrefs = menu.flatMap((g) => g.itens.map((i) => ({ rotulo: i.rotulo, href: i.href })));
const paginas: readonly { menu: string; rota: string }[] = [...PAGINAS, ...PAGINAS_CORE, ...PAGINAS_FISCAL.filter((p) => !('ocultaNoMenu' in p && p.ocultaNoMenu))];

/** Decisão do PO (v0.3.28, revista na T-0123 e na T-0127): nenhum item sai do menu (as Regras fiscais ganharam tela, #1018). */
const ITENS_OCULTOS: readonly string[] = [];
/** Decisão do PO (v0.3.28, revista na T-0123, T-0125 e T-0127): rotas sem tela (certificado e exportação da Empresa). */
const ROTAS_OCULTAS = ['/core/empresa/certificado', '/core/empresa/exportacao'];
/** T-0123: itens do cadastros que ganharam tela (lote A: Estoque e Tabelas oficiais; lote B: Condições) e a rota de cada um. */
const ITENS_T0123 = {
  Estoque: '/cadastros/estoque',
  'Tabelas oficiais': '/cadastros/oficiais',
  'Condições de pagamento': '/cadastros/condicoes-pagamento',
} as const;
/** T-0151: o item que sai (opcional nos dois estados) e a rota dele. */
const EQUIPE = { rotulo: 'Equipe e carteira', rota: '/cadastros/equipe' } as const;
const equipeNoMenu = hrefs.some((h) => h.rotulo === EQUIPE.rotulo);
const semEquipe = (rotulos: readonly string[]) => rotulos.filter((r) => r !== EQUIPE.rotulo);

describe('menu do shell × páginas dos módulos (D-02, v0.3.28)', () => {
  it('o menu do administrador tem os itens dos manifests, na ordem, sem os itens ocultos, cada um com uma página declarada', () => {
    // T-0151: com a tela fora do web e o item ainda no manifesto (PR das telas antes do fim-equipe), o shell esconde o item.
    const esperado = manifestos.flatMap((m) => m.web?.menus ?? []).filter((r) => !ITENS_OCULTOS.includes(r) && (r !== EQUIPE.rotulo || equipeNoMenu));
    expect(hrefs.map((h) => h.rotulo)).toEqual(esperado);
    // T-0151: com ou sem "Equipe e carteira", o resto do menu é o mesmo, na mesma ordem (e o item, se existe, fica depois de Condições).
    expect(semEquipe(esperado)).toEqual([
      'Empresa', 'Usuários e perfis',
      'Clientes', 'Produtos', 'Tabelas de preço', 'Estoque', 'Condições de pagamento', 'Filiais', 'Tabelas oficiais',
      'Regras fiscais',
    ]);
    if (equipeNoMenu) expect(esperado.indexOf(EQUIPE.rotulo)).toBe(esperado.indexOf('Condições de pagamento') + 1);
    for (const { rotulo } of hrefs) expect(paginas.some((p) => p.menu === rotulo), rotulo).toBe(true);
    // T-0127 (decisão do PO, 09h03): o grupo fiscal tem um item só, as Regras fiscais, que o shell mostra solto (sem cabeçalho,
    // como "Pedidos"; nav-lateral.tsx, RD-2379), abrindo na lista de regras.
    const fiscalNoMenu = menu.find((g) => g.modulo === 'fiscal');
    expect(fiscalNoMenu?.itens.map((i) => [i.rotulo, i.href])).toEqual([['Regras fiscais', ROTA_REGRAS]]);
    expect(ROTAS_SEM_TELA.has(ROTA_REGRAS)).toBe(false);
    expect(resolverPagina(menu, ROTA_REGRAS, 'administrador')?.rotulo).toBe('Regras fiscais');
    expect(PAGINA_CARGA.api).toBe('/v1/cadastros/cargas');
  });

  it('as rotas ocultas da decisão estão em ROTAS_SEM_TELA, não viram link do menu e não abrem pela URL', () => {
    for (const rota of ROTAS_OCULTAS) {
      expect(ROTAS_SEM_TELA.has(rota), rota).toBe(true);
      // A rota continua declarada pelo módulo (a API e o manifesto não mudam); só o shell a esconde.
      expect(PAGINAS_REGISTRADAS.some((p) => p.rota === rota), rota).toBe(true);
      expect(hrefs.map((h) => h.href), rota).not.toContain(rota);
      expect(resolverPagina(menu, rota, 'administrador'), rota).toBeUndefined();
    }
    for (const rota of ROTAS_SEM_TELA) expect(hrefs.map((h) => h.href), rota).not.toContain(rota);
    // A lista é a da decisão, inteira: nenhuma rota do cadastros fica sem tela (T-0123, lotes A e B). T-0151: a rota da equipe pode
    // entrar aqui (o PR das telas a esconde até o redirecionamento da T-0152); fora ela, a lista é a mesma.
    expect([...ROTAS_SEM_TELA].filter((r) => r !== EQUIPE.rota).sort()).toEqual([...ROTAS_OCULTAS].sort());
  });

  it('T-0123: Estoque, Tabelas oficiais e Condições de pagamento aparecem no menu e abrem pela URL', () => {
    for (const [rotulo, rota] of Object.entries(ITENS_T0123)) {
      expect(ROTAS_SEM_TELA.has(rota), rota).toBe(false);
      expect(hrefs.find((h) => h.rotulo === rotulo)?.href, rotulo).toBe(rota);
      expect(resolverPagina(menu, rota, 'administrador')?.rotulo, rota).toBe(rotulo);
    }
    // as seções das Tabelas oficiais abrem pelo item do menu, sem item próprio
    for (const rota of ['/cadastros/oficiais/cest', '/cadastros/oficiais/cfop', '/cadastros/oficiais/ibge']) {
      expect(resolverPagina(menu, rota, 'administrador')?.rotulo, rota).toBe('Tabelas oficiais');
    }
  });

  it('T-0151: "Equipe e carteira" é opcional; se existe, tem rota, página e licença do cadastros; se não, nada aponta para /cadastros/equipe', () => {
    const doCadastros = menu.find((g) => g.modulo === 'cadastros')?.itens.map((i) => i.rotulo) ?? [];
    if (equipeNoMenu) {
      // o item é do módulo licenciado dele (o cadastros), com a página declarada e a transferência abrindo por ele
      expect(doCadastros).toContain(EQUIPE.rotulo);
      expect(cadastros.web?.menus).toContain(EQUIPE.rotulo);
      expect(hrefs.find((h) => h.rotulo === EQUIPE.rotulo)?.href).toBe(EQUIPE.rota);
      expect(ROTAS_SEM_TELA.has(EQUIPE.rota)).toBe(false);
      expect(paginas.some((p) => p.menu === EQUIPE.rotulo && p.rota === EQUIPE.rota)).toBe(true);
      for (const rota of [EQUIPE.rota, `${EQUIPE.rota}/transferir`]) expect(resolverPagina(menu, rota, 'administrador')?.rotulo, rota).toBe(EQUIPE.rotulo);
    } else {
      // sem o item: nenhum link aponta para a rota dele e a URL não abre a equipe. Se o manifesto ainda o declara (PR das telas antes
      // do fim-equipe), a rota está em ROTAS_SEM_TELA (o shell a esconde); depois do fim-equipe, nem manifesto nem página o declaram.
      expect(hrefs.some((h) => h.href === EQUIPE.rota || h.href.startsWith(`${EQUIPE.rota}/`))).toBe(false);
      expect(resolverPagina(menu, EQUIPE.rota, 'administrador')?.rotulo).not.toBe(EQUIPE.rotulo);
      if (cadastros.web?.menus.includes(EQUIPE.rotulo)) expect(ROTAS_SEM_TELA.has(EQUIPE.rota)).toBe(true);
      else expect(paginas.some((p) => p.menu === EQUIPE.rotulo)).toBe(false);
    }
    // nos dois estados, sem licença do cadastros o item não aparece (RN da licença do módulo no menu)
    const semCadastros = montarMenu([core, fiscal].map((m) => ({ id: m.id, menus: [...(m.web?.menus ?? [])] })), [core, fiscal], 'administrador');
    expect(semCadastros.flatMap((g) => g.itens.map((i) => i.rotulo))).not.toContain(EQUIPE.rotulo);
  });

  it('[D-02] o href de cada item é a rota da primeira página visível que o módulo declara para o rótulo; Empresa abre na página Empresa (T-0125)', () => {
    for (const { rotulo, href } of hrefs) {
      expect(href, rotulo).toBe(paginas.find((p) => p.menu === rotulo && !ROTAS_OCULTAS.includes(p.rota))?.rota);
      expect(resolverPagina(menu, href, 'administrador')?.rotulo, rotulo).toBe(rotulo);
    }
    // T-0125 (#984): a Empresa abre na própria página, que traz o Ambiente fiscal dentro
    expect(hrefs.find((h) => h.rotulo === 'Empresa')?.href).toBe('/core/empresa');
  });
});
