/**
 * Plataforma (T-0152, desenho 1.2): o portal que era `/config` é todo do time Macuxi e agora mora em `/plataforma/*`, com a
 * mesma sessão própria (`mx_config`, ADR 0012) e o mesmo prefixo da API (`/v1/plataforma`). No menu do BKO o grupo "Plataforma" só
 * aparece com `acesso_config`; cada item é um POST (CSRF) que abre a sessão do portal e vai ao destino escolhido aqui.
 */
export const BASE_PLATAFORMA = '/plataforma';

/** Lista fechada de destinos do menu: o formulário manda só a chave; nunca uma URL (sem redirecionamento aberto). */
export const DESTINOS_PLATAFORMA = {
  empresas: { rotulo: 'Empresas', rota: BASE_PLATAFORMA },
  integracoes: { rotulo: 'Integrações FDV', rota: `${BASE_PLATAFORMA}/integracoes/fdv` },
  equipe: { rotulo: 'Equipe Macuxi', rota: `${BASE_PLATAFORMA}/acesso` },
  auditoria: { rotulo: 'Auditoria', rota: `${BASE_PLATAFORMA}/acesso/auditoria` },
} as const;
export type DestinoPlataforma = keyof typeof DESTINOS_PLATAFORMA;
export const CHAVES_DESTINO_PLATAFORMA = Object.keys(DESTINOS_PLATAFORMA) as DestinoPlataforma[];

const ehChave = (v: unknown): v is DestinoPlataforma => typeof v === 'string' && Object.hasOwn(DESTINOS_PLATAFORMA, v);

/** Rota do destino; chave desconhecida, ausente ou qualquer coisa que não seja chave (URL, caminho) cai em Empresas. */
export const rotaDoDestinoPlataforma = (chave: unknown): string => DESTINOS_PLATAFORMA[ehChave(chave) ? chave : 'empresas'].rota;

/** 308 do `/config` antigo (e de tudo abaixo dele, `?` incluído) para `/plataforma`: o 308 mantém o método (as rotas de carga e "zerar" são POST). */
export function redirecionamentoPlataforma(): { source: string; destination: string; permanent: true } {
  return { source: '/config/:resto*', destination: `${BASE_PLATAFORMA}/:resto*`, permanent: true };
}
