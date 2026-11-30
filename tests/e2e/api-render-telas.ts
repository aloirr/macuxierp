/**
 * X-6 da v0.3.12 (T-0089): a API de produção (`subirApiE2e`, `tests/e2e/apoio-api.ts`) para o e2e `tests/e2e/render-telas.mjs`
 * abrir TODAS as telas do web contra ela. Uso: `bash tests/e2e/rodar-render-telas.sh`.
 *
 * A lista de telas NÃO é escrita à mão: sai de `PAGINAS_REGISTRADAS` (apps/web/src/lib/paginas.ts), a mesma fonte do menu e da
 * rota `[modulo]/[...pagina]` do shell, e dos `page.tsx` do web (filtro do `arquivosDoWeb`), e vai no JSON de pronto. Rota com `:param` leva um UUID fictício (o registro não existe).
 * O tenant tem TODOS os módulos dos manifestos do web. Nenhuma chamada ao Hub: sem worker de pé, nada sai para o FDV.
 */
import { PAGINAS_REGISTRADAS, ROTAS_SEM_TELA } from '../../apps/web/src/lib/paginas';
import { MANIFESTOS } from '../../apps/web/src/lib/manifestos';
import { ROTAS_BKO } from '../../apps/web/src/lib/rotas-bko';
import { SECOES_PARAMETROS } from '../../apps/web/src/lib/parametros';
import { dirname, join, relative, sep } from 'node:path';
import { arquivosDoWeb, preencherCaminho, RAIZ } from '../apoio/caminhos';
import { subirApiE2e } from './apoio-api';

/** Pasta (relativa a apps/web/src/app) de cada `page.tsx` do web: o e2e transforma cada uma em URL. */
const APP = join(RAIZ, 'apps', 'web', 'src', 'app');
const paginasDoApp = arquivosDoWeb()
  .filter((f) => f.startsWith(`${APP}${sep}`) && f.endsWith(`${sep}page.tsx`))
  .map((f) => relative(APP, dirname(f)).split(sep).join('/'))
  .sort();

/** Rota sem tela pronta (`ROTAS_SEM_TELA`, decisão do PO na v0.3.28) não abre nem pela URL: fica fora do e2e. */
const telas = PAGINAS_REGISTRADAS.filter((p) => !ROTAS_SEM_TELA.has(p.rota)).map((p) => ({
  modulo: p.modulo,
  titulo: p.titulo,
  rota: p.rota,
  url: preencherCaminho(p.rota),
  comParametro: p.rota.includes(':'),
}));

/**
 * T-0152 (SIM-MENU): valores dos segmentos dinâmicos do shell, lidos das mesmas tabelas do web, sem lista à mão.
 * `/acesso/[...pagina]` e `/empresa/[...pagina]` abrem cada URL pública de `ROTAS_BKO`; `/parametros/[secao]`, cada seção de `SECOES_PARAMETROS`.
 */
const rotasBko = ROTAS_BKO.map((r) => r.publica);
const secoesParametros = SECOES_PARAMETROS.map((s) => s.slug);

const SA = 'sa-e2e-render@exemplo.invalid';
await subirApiE2e({
  slug: 'e2e-render',
  nome: 'Comercial Tarumã Fictício Ltda',
  modulos: MANIFESTOS.map((m) => m.id),
  sa: { email: SA },
  adm: 'adm-e2e-render@exemplo.invalid',
  versao: 'api-render-telas',
  porta: '3202',
  // `/config/acesso/[id]` (T-0140-B) abre a edição do superadmin do e2e, um membro real (fictício) da equipe Macuxi.
  extra: async ({ b }) => {
    const { rows } = await b.admin.query<{ id: string }>('SELECT id FROM plataforma.superadmin WHERE email = $1', [SA]);
    return { paginasDoApp, telas, rotasBko, secoesParametros, membroEquipe: { id: rows[0]!.id } };
  },
});
