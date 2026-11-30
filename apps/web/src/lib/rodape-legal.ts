import { FUSO_PADRAO } from '@macuxierp/platform-sdk';
import { fusoValido } from './data-topo';

/**
 * T-0153 (RN-CORE-51): dados do rodapé legal. Os endereços vêm da configuração do servidor (`MACUXI_URL_TERMOS_USO` e
 * `MACUXI_URL_PRIVACIDADE`, lidas em tempo de execução); nada de URL fixa no código. Valor vazio ou fora do padrão
 * (`https://...` ou caminho interno `/...`) some: sem endereço, o link não aparece.
 */
export function urlLegal(valor: string | undefined): string | undefined {
  const v = valor?.trim();
  if (!v) return undefined;
  return /^(https:\/\/|\/(?!\/))\S*$/.test(v) ? v : undefined;
}

export interface DadosRodape { urlTermos: string | undefined; urlPrivacidade: string | undefined; ano: number; versao: string }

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
    urlTermos: urlLegal(env.MACUXI_URL_TERMOS_USO),
    urlPrivacidade: urlLegal(env.MACUXI_URL_PRIVACIDADE),
    ano: anoNoFuso(agora, fuso),
    versao: versaoDoBuild(),
  };
}
