/**
 * Contrato `core.notificacao@v1` (T-0153, RN-CORE-48 a 50): o sino do BKO e do FDV. Mesmo contrato da T-0217 do FDV:
 * não mude os nomes dos campos. Mudança incompatível = @2 + ADR + recado ao FDV.
 */
import { z } from 'zod';

const Instante = z.string().datetime();

/** RN-CORE-48: o sino mostra só estes três tipos; pendência operacional fica em "Precisa de você". */
export const TIPOS_NOTIFICACAO = ['lancamento', 'versao', 'aviso'] as const;
export const NotificacaoTipo = z.enum(TIPOS_NOTIFICACAO);
export type NotificacaoTipo = z.infer<typeof NotificacaoTipo>;

/** RN-CORE-49: limites da publicação. */
export const LIMITES_NOTIFICACAO = { titulo: 80, texto: 280, link: 300 } as const;

/** Caminho interno (`/...`, sem `//`) ou `https://`; sem espaço. */
export const LINK_NOTIFICACAO = /^(\/(?!\/)|https:\/\/)\S*$/;
const Link = z.string().max(LIMITES_NOTIFICACAO.link).regex(LINK_NOTIFICACAO, 'Use um caminho que começa com / ou um endereço https://');

export const Notificacao = z.object({
  id: z.string().uuid(),
  tipo: NotificacaoTipo,
  titulo: z.string().min(1).max(LIMITES_NOTIFICACAO.titulo),
  texto: z.string().max(LIMITES_NOTIFICACAO.texto),
  link: Link.nullable(),
  publicado_em: Instante,
  lida: z.boolean(),
});
export type Notificacao = z.infer<typeof Notificacao>;

export const ListaNotificacoes = z.object({
  itens: z.array(Notificacao),
  nao_lidas: z.number().int().min(0),
  proximo_cursor: z.string().nullable(),
});
export type ListaNotificacoes = z.infer<typeof ListaNotificacoes>;

/** `GET /v1/core/notificacoes`: limite padrão 20, máximo 50 (RN-CORE-50). */
export const LIMITE_PADRAO_NOTIFICACOES = 20;
export const LIMITE_MAXIMO_NOTIFICACOES = 50;
export const NotificacoesConsulta = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limite: z.coerce.number().int().min(1).max(LIMITE_MAXIMO_NOTIFICACOES).default(LIMITE_PADRAO_NOTIFICACOES),
});
export type NotificacoesConsulta = z.infer<typeof NotificacoesConsulta>;

/** Publicação da Plataforma (RN-CORE-49): `tenant_id` nulo = todas as empresas ativas; `publicacao_id` é a chave de idempotência. */
export const NotificacaoPublicar = z.object({
  publicacao_id: z.string().uuid(),
  tipo: NotificacaoTipo,
  titulo: z.string().min(1).max(LIMITES_NOTIFICACAO.titulo),
  texto: z.string().max(LIMITES_NOTIFICACAO.texto),
  link: Link.nullable(),
  tenant_id: z.string().uuid().nullable(),
});
export type NotificacaoPublicar = z.infer<typeof NotificacaoPublicar>;

/** Linha da lista da Plataforma: uma por `publicacao_id`, com o número de empresas que a receberam. */
export const NotificacaoPublicacao = z.object({
  publicacao_id: z.string().uuid(),
  tipo: NotificacaoTipo,
  titulo: z.string().min(1).max(LIMITES_NOTIFICACAO.titulo),
  texto: z.string().max(LIMITES_NOTIFICACAO.texto),
  link: Link.nullable(),
  publicado_em: Instante,
  empresas: z.number().int().min(0),
  retirada: z.boolean(),
});
export type NotificacaoPublicacao = z.infer<typeof NotificacaoPublicacao>;

/** `GET /v1/plataforma/notificacoes`: o cursor é o texto que o banco devolveu. */
export const PublicacoesConsulta = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(20),
});
export type PublicacoesConsulta = z.infer<typeof PublicacoesConsulta>;

export const ListaPublicacoes = z.object({ itens: z.array(NotificacaoPublicacao), proximo_cursor: z.string().nullable() });
export type ListaPublicacoes = z.infer<typeof ListaPublicacoes>;

export const ROTAS_NOTIFICACOES = {
  listar: { metodo: 'GET', caminho: '/v1/core/notificacoes' },
  lida: { metodo: 'POST', caminho: '/v1/core/notificacoes/:id/lida' },
  todasLidas: { metodo: 'POST', caminho: '/v1/core/notificacoes/lidas' },
  publicacoes: { metodo: 'GET', caminho: '/v1/plataforma/notificacoes' },
  publicar: { metodo: 'POST', caminho: '/v1/plataforma/notificacoes' },
  retirar: { metodo: 'DELETE', caminho: '/v1/plataforma/notificacoes/:publicacao_id' },
} as const;
