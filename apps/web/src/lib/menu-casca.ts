import type { EuResposta, Perfil } from '@macuxierp/platform-sdk';
import { agruparMenu, type GrupoVisual } from './grupos-menu';
import { MANIFESTOS } from './manifestos';
import { montarMenu } from './menu';
import { PAGINAS_REGISTRADAS } from './paginas';
import { telasForaDoMenu } from './trilha-dados';
import type { TelaForaDoMenu } from './trilha';
import { entradasPlataforma, itensEmpresaPlataforma, ROTA_LICENCAS_PLATAFORMA, type FiltroPlataforma } from './config/menu-config';

/**
 * Código (slug) da empresa da equipe Macuxi no BKO (ADR 0012 §2-B.3, T-0159). PREMISSA a confirmar pelo Alexandre antes do deploy da v0.3.41:
 * se a empresa da equipe tiver outro código em produção, muda só esta constante.
 */
export const SLUG_EMPRESA_EQUIPE = 'macuxifdv';

/** A empresa é a da equipe Macuxi quando o slug, aparado e em minúsculas, é o `SLUG_EMPRESA_EQUIPE`. */
export const ehEmpresaEquipe = (empresa: Pick<EuResposta['empresa'], 'slug'>): boolean => empresa.slug.trim().toLowerCase() === SLUG_EMPRESA_EQUIPE;

export interface EntradaMenuCasca {
  perfil: Perfil;
  empresa: Pick<EuResposta['empresa'], 'slug'>;
  modulos: EuResposta['modulos'];
  /** `EuResposta.acesso_config === true`. */
  acessoConfig: boolean;
  /** Filtro do `EuPlataforma` no portal; `undefined` no BKO (todos os itens, pelo POST). */
  filtroPlataforma?: FiltroPlataforma | undefined;
  /** Empresa selecionada no seletor lateral do portal `/plataforma`: ativa o grupo `Empresa` (Dados cadastrais, Integração, Licenças) acima de `Plataforma`. */
  empresaAtivaPlataforma?: { id: string } | null | undefined;
  manifestos?: Parameters<typeof montarMenu>[1];
  paginas?: Parameters<typeof montarMenu>[3];
}

/** Telas da Plataforma que abrem pela URL sob "Empresas" (sem item próprio no menu): alimentam a trilha única da Casca. */
const TELAS_FORA_PLATAFORMA: readonly TelaForaDoMenu[] = [
  { rota: '/plataforma/empresas/nova', titulo: 'Criar empresa', origem: '/plataforma' },
  { rota: '/plataforma/empresas/:id', titulo: 'Dados cadastrais', origem: '/plataforma' },
  { rota: '/plataforma/empresas/:id/licencas', titulo: 'Licenças', origem: '/plataforma' },
  { rota: ROTA_LICENCAS_PLATAFORMA, titulo: 'Licenças', origem: '/plataforma' },
];

/**
 * Função ÚNICA do menu da casca (ADR 0012 §2-B, T-0159): mesma página de referência, o que aparece muda por perfil × empresa.
 * Equipe com `acesso_config`: no BKO, só o grupo Plataforma; no portal com empresa ativa selecionada, os grupos Empresa (Dados cadastrais,
 * Integração e Licenças) e Plataforma (sem duplicar Integração). Equipe sem ele: menu do perfil, sem Plataforma. Cliente: menu do perfil, nunca Plataforma.
 * Ocultar é só menu: a API revalida perfil, tenant e licença do módulo em toda rota. A `Casca` é a única chamadora.
 */
export function montarMenuCasca(e: EntradaMenuCasca): { grupos: GrupoVisual[]; fora: TelaForaDoMenu[] } {
  const manifestos = e.manifestos ?? MANIFESTOS;
  const paginas = e.paginas ?? PAGINAS_REGISTRADAS;
  const menu = montarMenu(e.modulos, manifestos, e.perfil, paginas);
  const comPlataforma = ehEmpresaEquipe(e.empresa) && e.acessoConfig;
  const todos = agruparMenu(menu, e.perfil, paginas, comPlataforma ? (e.filtroPlataforma ?? true) : false);
  let grupos: GrupoVisual[];
  if (comPlataforma) {
    const empresaAtiva = e.empresaAtivaPlataforma ?? null;
    if (empresaAtiva) {
      const itensEmpresa = itensEmpresaPlataforma(empresaAtiva.id, e.filtroPlataforma);
      const temIntegracaoNaEmpresa = itensEmpresa.some((i) => i.href === '/plataforma/integracoes');
      const entradas = entradasPlataforma(e.filtroPlataforma, { semIntegracao: temIntegracaoNaEmpresa });
      grupos = [
        ...(itensEmpresa.length > 0 ? [{ id: 'empresa' as const, nome: 'Empresa', itens: itensEmpresa }] : []),
        ...(entradas.length > 0 ? [{ id: 'plataforma' as const, nome: 'Plataforma', itens: entradas.map((f) => ({ rotulo: f.rotulo, href: f.href })), entradas }] : []),
      ];
    } else {
      grupos = todos.filter((g) => g.id === 'plataforma');
    }
  } else {
    grupos = todos;
  }
  const foraBase = telasForaDoMenu(menu, e.perfil, paginas);
  const fora = comPlataforma ? [...foraBase, ...TELAS_FORA_PLATAFORMA] : foraBase;
  return { grupos, fora };
}
