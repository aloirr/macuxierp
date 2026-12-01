import { FUSO_PADRAO } from '@macuxierp/platform-sdk';
import { fusoValido } from './data-topo';
import { DOCUMENTOS_LEGAIS } from './legal-fonte';

/**
 * T-0153 (RN-CORE-51): dados do rodapé legal. Os endereços vêm da configuração do servidor (`MACUXI_URL_TERMOS_USO` e
 * `MACUXI_URL_PRIVACIDADE`, lidas em tempo de execução); valor vazio ou fora do padrão
 * (`https://...` ou caminho interno `/...`) cai no padrão `/termos` e `/privacidade` (T-0154).
 */
export function urlLegal(valor: string | undefined): string | undefined {
  const v = valor?.trim();
  if (!v) return undefined;
  return /^(https:\/\/|\/(?!\/))[^\s\\]*$/.test(v) ? v : undefined;
}

/** T-0154: sem variável (ou vazia/inválida) valem as páginas públicas do próprio BKO; variável válida manda. */
export const URL_TERMOS_PADRAO: string = DOCUMENTOS_LEGAIS.termos.rota;
export const URL_PRIVACIDADE_PADRAO: string = DOCUMENTOS_LEGAIS.privacidade.rota;

export interface DadosRodape { urlTermos: string; urlPrivacidade: string; ano: number; versao: string }

/** Ano no fuso do tenant; fora da sessão (login, erro), Manaus. */
export function anoNoFuso(instante: Date, fuso?: string | null): number {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: fusoValido(fuso ?? FUSO_PADRAO), year: 'numeric' }).format(instante));
}

/** Versão do build, sem o "v" (`NEXT_PUBLIC_VERSAO`, gravada no build; ver next.config.ts). Sem versão (dev local): vazio, nunca "dev". */
export function versaoDoBuild(): string {
  const v = (process.env.NEXT_PUBLIC_VERSAO ?? '').trim().replace(/^v/i, '');
  return v === 'dev' ? '' : v;
}

export function dadosDoRodape(env: Record<string, string | undefined>, agora: Date, fuso?: string | null): DadosRodape {
  return {
    urlTermos: urlLegal(env.MACUXI_URL_TERMOS_USO) ?? URL_TERMOS_PADRAO,
    urlPrivacidade: urlLegal(env.MACUXI_URL_PRIVACIDADE) ?? URL_PRIVACIDADE_PADRAO,
    ano: anoNoFuso(agora, fuso),
    versao: versaoDoBuild(),
  };
}
