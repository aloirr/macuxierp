import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import type { NextConfig } from 'next';
import { redirecionamentosParametros } from './src/lib/parametros';
import { redirecionamentoPlataforma } from './src/lib/plataforma-menu';
import { redirecionamentosBko } from './src/lib/rotas-bko';

const pacote = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> };
const doWorkspace = Object.keys(pacote.dependencies).filter((n) => n.startsWith('@macuxierp/'));

/**
 * O `@macuxierp/ui` importa os próprios arquivos com sufixo `.js` (`./TabelaDensa.js`, estilo NodeNext) e o Turbopack não troca
 * `.js` por `.ts`/`.tsx`. Enquanto o pacote não usa import sem sufixo (recado ao designer-ux), o shell mapeia cada um para o fonte.
 */
const PASTA_UI = '../../packages/ui/src';
const aliasUi = Object.fromEntries(
  readdirSync(new URL(`${PASTA_UI}/`, import.meta.url))
    .filter((f) => /^(?!index\.|.*\.test\.)[A-Za-z]+\.tsx?$/.test(f))
    .map((f) => [`./${f.replace(/\.tsx?$/, '')}.js`, `${PASTA_UI}/${f}`]),
);

/** Identificador do build, só para a trava da recarga e para o log (sem segredo): `MACUXI_BUILD_ID` ou o SHA curto do git; sem nenhum dos dois, `dev`. */
function idDoBuild(): string {
  if (process.env.MACUXI_BUILD_ID) return process.env.MACUXI_BUILD_ID;
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev';
  } catch {
    return 'dev';
  }
}

/** Versão do ERP exibida no rodapé (sem o "v"): `MACUXI_VERSAO` (o deploy), senão a tag mais recente do git, senão vazio (o rodapé mostra só o nome do produto). */
function versaoDoErp(): string {
  const dada = process.env.MACUXI_VERSAO?.trim().replace(/^v/i, '');
  if (dada) return dada;
  try {
    return execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().replace(/^v/i, '');
  } catch {
    return '';
  }
}

/** Páginas: tudo menos `/_next/static`, `/_next/image`, `/favicon.ico` e caminhos com extensão de arquivo. */
export const REGRA_SEM_CACHE = '/((?!_next/static|_next/image|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)';

export const ROTAS_ANTIGAS_DO_LOGIN = ['/login', '/config/entrar'];

const config: NextConfig = {
  env: { NEXT_PUBLIC_BUILD_ID: idDoBuild(), NEXT_PUBLIC_VERSAO: versaoDoErp() },
  turbopack: { resolveAlias: aliasUi },
  output: 'standalone',
  pageExtensions: ['tsx', 'ts', 'jsx', 'js'],
  /** T-0154: /termos e /privacidade leem docs/legal/*.md na execução; o rastreamento do standalone os leva à imagem (o .dockerignore da raiz precisa liberar docs/legal). */
  outputFileTracingIncludes: { '/termos': ['../../docs/legal/*.md'], '/privacidade': ['../../docs/legal/*.md'] },
  /** 3A-03: evita copiar arquivos de teste (*.test.* / *.spec.*) para o artefato standalone. */
  outputFileTracingExcludes: { '**': ['**/*.test.*', '**/*.spec.*'] },
  /** Só no e2e (prints de evidência): sem o indicador de desenvolvimento do Next. Em produção ele nem existe. */
  ...(process.env.MACUXI_E2E === '1' ? { devIndicators: false as const } : {}),
  poweredByHeader: false,
  // Os manifestos dos módulos e os pacotes do workspace são TypeScript puro.
  transpilePackages: doWorkspace,
  /** Login único na raiz (v0.3.27, decisão 42 = A): as rotas antigas do login passam a '/' em 308; o fragmento do link do e-mail (`#email=…`) o navegador mantém. T-0152: mais as rotas antigas do menu. */
  async redirects() {
    return [
      ...ROTAS_ANTIGAS_DO_LOGIN.map((source) => ({ source, destination: '/', permanent: true })),
      // Menu único (T-0152): as rotas antigas do cliente (Licenças, Empresa, Usuários e perfis, Auditoria, Macuxi FDV) vão às novas, com o `?` de filtro.
      ...redirecionamentosBko(),
      // Parâmetros: os slugs da primeira entrega (`vendas-pedido`, `faturamento-nfe`) passam aos canônicos do desenho.
      ...redirecionamentosParametros(),
      // Licenças por empresa no portal: ativa a empresa via Route Handler e leva à tela canônica `/empresa/licencas`.
      { source: '/plataforma/empresas/:id/licencas', destination: '/plataforma/sessao/empresa/:id?destino=%2Fempresa%2Flicencas', permanent: false },
      // Plataforma (T-0152, desenho 1.2): o portal `/config` agora é `/plataforma`; o 308 mantém o método (as cargas e o "zerar" são POST) e o `?`. Depois de `/config/entrar` (login antigo, acima).
      redirecionamentoPlataforma(),
    ];
  },
  async headers() {
    return [
      {
        // HTML (BKO e /config) nunca em cache: o navegador sempre pega a página do build que está no ar. Fora os estáticos
        // com hash (`/_next/static`, cache imutável do Next), as imagens otimizadas, o favicon e os arquivos de `public/` com extensão.
        source: REGRA_SEM_CACHE,
        headers: [{ key: 'Cache-Control', value: 'no-store' }],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default config;
