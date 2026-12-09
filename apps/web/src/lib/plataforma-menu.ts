/**
 * Plataforma (T-0152, desenho 1.2): o portal que era `/config` é todo do time Macuxi e agora mora em `/plataforma/*`, com a
 * mesma sessão própria (`mx_config`, ADR 0012) e o mesmo prefixo da API (`/v1/plataforma`). No menu do BKO o grupo "Plataforma" só
 * aparece com `acesso_config`; no BKO cada item é um POST (CSRF) que abre a sessão do portal e vai ao destino escolhido aqui; dentro do portal (T-0159) são links na mesma casca. A árvore do menu (um nível, ordem alfabética) é de `lib/config/menu-config.ts`.
 */
export const BASE_PLATAFORMA = '/plataforma';

/** Lista fechada de destinos do menu: o formulário manda só a chave; nunca uma URL (sem redirecionamento aberto). */
export const DESTINOS_PLATAFORMA = {
  auditoria: { rotulo: 'Auditoria', rota: `${BASE_PLATAFORMA}/acesso/auditoria` },
  autenticador: { rotulo: 'Meu autenticador (2FA)', rota: `${BASE_PLATAFORMA}/autenticador` },
  bancoDados: { rotulo: 'Banco de Dados', rota: `${BASE_PLATAFORMA}/banco-dados` },
  contas: { rotulo: 'Contas', rota: `${BASE_PLATAFORMA}/contas` },
  email: { rotulo: 'E-mail', rota: `${BASE_PLATAFORMA}/email` },
  empresas: { rotulo: 'Empresas', rota: BASE_PLATAFORMA },
  ia: { rotulo: 'Assistente IA', rota: `${BASE_PLATAFORMA}/ia` },
  notificacoes: { rotulo: 'Notificações', rota: `${BASE_PLATAFORMA}/notificacoes` },
  perfis: { rotulo: 'Perfis', rota: `${BASE_PLATAFORMA}/perfis` },
  programas: { rotulo: 'Repositórios de programas', rota: `${BASE_PLATAFORMA}/programas` },
  smtp: { rotulo: 'E-mail (SMTP)', rota: `${BASE_PLATAFORMA}/smtp` },
  usuarios: { rotulo: 'Usuários', rota: `${BASE_PLATAFORMA}/acesso` },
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
