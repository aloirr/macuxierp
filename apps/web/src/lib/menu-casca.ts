import type { EuResposta, Perfil } from '@macuxierp/platform-sdk';
import { agruparMenu, type GrupoVisual } from './grupos-menu';
import { MANIFESTOS } from './manifestos';
import { montarMenu } from './menu';
import { PAGINAS_REGISTRADAS } from './paginas';
import { telasForaDoMenu } from './trilha-dados';
import type { TelaForaDoMenu } from './trilha';
import { ROTA_LICENCAS_PLATAFORMA, type FiltroPlataforma } from './config/menu-config';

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
  /** `EuResposta.acesso_config === true` ou sessão de plataforma autenticada (`mx_config`). */
  acessoConfig: boolean;
  /** Filtro do `EuPlataforma` quando há sessão `mx_config` autenticada; `undefined` no BKO sem `mx_config`. */
  filtroPlataforma?: FiltroPlataforma | undefined;
  /** Empresa selecionada no seletor lateral (mantido por compatibilidade). */
  empresaAtivaPlataforma?: { id: string } | null | undefined;
  /** Quando `true` (Superadmin sem nenhuma empresa cadastrada/ativa ainda), exibe apenas o grupo `Plataforma`. */
  semEmpresaAtiva?: boolean | undefined;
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
 * Função ÚNICA do menu modular da Casca (Fase ERP-1C, ADR 0012 §2-B): mesma casca para Superadmin e BKO,
 * variando apenas quais grupos aparecem conforme o perfil e os módulos licenciados da empresa ativa.
 * - Superadmin com empresa ativa (`acessoConfig` + `filtroPlataforma`): TODOS os grupos dos módulos licenciados
 *   daquela empresa (Acesso, Cadastros, Empresa, Faturamento, Parâmetros, Vendas...) + grupo `Plataforma`.
 * - Superadmin sem nenhuma empresa ativa (`semEmpresaAtiva: true`): apenas o grupo `Plataforma`.
 * - Usuário comum (sem `mx_config`): APENAS os grupos do perfil dele na empresa — nunca `Plataforma`.
 * Ocultar é só menu: a API revalida perfil, tenant e licença do módulo em toda rota. A `Casca` é a única chamadora.
 */
export function montarMenuCasca(e: EntradaMenuCasca): { grupos: GrupoVisual[]; fora: TelaForaDoMenu[] } {
  const manifestos = e.manifestos ?? MANIFESTOS;
  const paginas = e.paginas ?? PAGINAS_REGISTRADAS;
  const menu = montarMenu(e.modulos, manifestos, e.perfil, paginas);
  const comPlataforma = e.acessoConfig && (e.filtroPlataforma !== undefined || ehEmpresaEquipe(e.empresa));
  const todos = agruparMenu(menu, e.perfil, paginas, comPlataforma ? (e.filtroPlataforma ?? true) : false);
  const grupos: GrupoVisual[] = comPlataforma && e.semEmpresaAtiva ? todos.filter((g) => g.id === 'plataforma') : todos;
  const foraBase = telasForaDoMenu(menu, e.perfil, paginas);
  const fora = comPlataforma ? [...foraBase, ...TELAS_FORA_PLATAFORMA] : foraBase;
  return { grupos, fora };
}
