/**
 * Rotas do BKO que o cliente vê (T-0152, SIM-MENU): Empresa, Parâmetros e Acesso moram no menu lateral, sem `/plataforma` separado.
 * As telas continuam sendo as dos módulos (rota "interna", `/core/usuarios`, a que o descritor e a API conhecem); o shell só as
 * serve numa URL "pública" e redireciona (308) a antiga. Uma tabela só: o menu, a rota, o redirecionamento, o CSV e o
 * `revalidatePath` leem daqui.
 */
export interface RotaBko {
  /** Rota declarada pelo módulo (`PaginaRegistrada.rota`). */
  interna: string;
  /** URL que o cliente vê. O que vem depois (`/novo`, `/lotes`, `/ambiente-fiscal`) acompanha. */
  publica: string;
  /** Título no shell quando o do módulo difere do nome do item de menu (só na rota exata). */
  titulo?: string;
  /** O título vale também nas telas abaixo da rota (as seções de Códigos fiscais: NCM, CEST, CFOP e IBGE). */
  tituloNasFilhas?: boolean;
}

export const ROTAS_BKO: readonly RotaBko[] = [
  { interna: '/core/empresa', publica: '/empresa/dados-cadastrais', titulo: 'Dados cadastrais' },
  { interna: '/core/usuarios', publica: '/acesso/usuarios', titulo: 'Usuários' },
  // P2 (P1P2-SIM): Perfis de acesso é tela própria do grupo Acesso (rota antiga /acesso/usuarios/perfis redireciona em 308).
  { interna: '/core/perfis', publica: '/acesso/perfis', titulo: 'Perfis de acesso' },
  { interna: '/core/auditoria', publica: '/acesso/auditoria' },
  { interna: '/integracao-fdv/integracao-fdv', publica: '/empresa/integracao', titulo: 'Integração' },
  // TST-0014: "Tabelas oficiais" virou "Códigos fiscais", dentro de Parâmetros; `/cadastros/oficiais` (e as seções cest, cfop, ibge) redireciona em 308.
  { interna: '/cadastros/oficiais', publica: '/parametros/codigos-fiscais', titulo: 'Códigos fiscais', tituloNasFilhas: true },
];

/** Rota da página de Licenças do shell (antes `/licencas`; `/core/licencas` também vem para cá). */
export const ROTA_LICENCAS = '/empresa/licencas';
/** A tela de Licenças do módulo core que o shell substituiu: só redireciona (308) para `ROTA_LICENCAS`. */
export const ROTA_LICENCAS_DO_MODULO = '/core/licencas';

const casaPrefixo = (caminho: string, base: string): boolean => caminho === base || caminho.startsWith(`${base}/`);
const separar = (r: string): { caminho: string; resto: string } => {
  const i = r.search(/[?#]/);
  return i < 0 ? { caminho: r, resto: '' } : { caminho: r.slice(0, i), resto: r.slice(i) };
};

function trocar(rota: string, de: 'interna' | 'publica', para: 'interna' | 'publica'): string {
  const { caminho, resto } = separar(rota);
  const achada = [...ROTAS_BKO].filter((r) => casaPrefixo(caminho, r[de])).sort((a, b) => b[de].length - a[de].length)[0];
  return achada ? `${achada[para]}${caminho.slice(achada[de].length)}${resto}` : rota;
}

/** `/core/usuarios/novo` -> `/acesso/usuarios/novo`. Rota fora da tabela volta igual. */
export const paraPublica = (rota: string): string => trocar(rota, 'interna', 'publica');
/** `/acesso/usuarios/novo` -> `/core/usuarios/novo`: o que o menu, o descritor e a API conhecem. */
export const paraInterna = (rota: string): string => trocar(rota, 'publica', 'interna');

/** Título que o shell dá à página (rota interna exata); `undefined` mantém o do módulo. */
export const tituloBko = (rotaInterna: string): string | undefined => ROTAS_BKO.find((r) => r.interna === rotaInterna || (r.tituloNasFilhas && rotaInterna.startsWith(`${r.interna}/`)))?.titulo;

/** A tela "Equipe e carteira" saiu na T-0151 (ADR 0025: vendedor é usuário): a rota antiga e as filhas (`/transferir`, `/:id`) vão à Carteira de Parâmetros. */
export const ROTA_EQUIPE_ANTIGA = '/cadastros/equipe';
export const ROTA_CARTEIRA = '/parametros/carteira';

/** Redirecionamentos 308 das rotas antigas do cliente (o `?` de filtro acompanha; o fragmento o navegador mantém). Entram no `next.config.ts`. */
export function redirecionamentosBko(): { source: string; destination: string; permanent: true }[] {
  return [
    { source: '/licencas', destination: ROTA_LICENCAS, permanent: true },
    { source: ROTA_EQUIPE_ANTIGA, destination: ROTA_CARTEIRA, permanent: true },
    { source: `${ROTA_EQUIPE_ANTIGA}/:resto+`, destination: ROTA_CARTEIRA, permanent: true },
    { source: ROTA_LICENCAS_DO_MODULO, destination: ROTA_LICENCAS, permanent: true },
    { source: '/acesso/usuarios/perfis', destination: '/acesso/perfis', permanent: true },
    // ACH-3B-20: rotas legadas/migradas devem resolver antes das regras catch-all `/:resto*`.
    { source: '/core/empresa/exportacao', destination: '/empresa/dados-cadastrais', permanent: true },
    { source: '/cadastros/catalogo', destination: '/cadastros/produtos', permanent: true },
    { source: '/fiscal/catalogo', destination: '/fiscal/regras-fiscais/catalogo', permanent: true },
    { source: '/faturamento/epec-pendentes', destination: '/faturamento/notas', permanent: true },
    ...ROTAS_BKO.map((r) => ({ source: `${r.interna}/:resto*`, destination: `${r.publica}/:resto*`, permanent: true as const })),
  ];
}
