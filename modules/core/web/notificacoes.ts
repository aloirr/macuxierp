/**
 * Telas do sino (T-0153), em dados para o shell do BKO montar (como `paginas.ts` e `listas.ts`):
 * 1. página "Notificações" (Ver todas), paginada por cursor, aberta a qualquer usuário da empresa;
 * 2. tela de publicação na Plataforma (`/config`), só superadministrador: lista de publicações e formulário.
 * Layout (regras 11 e 12 do CLAUDE.md): grade de 12 colunas do `packages/ui`, campo curto em 1 a 2 colunas, uma barra de
 * botões por bloco, no rodapé do bloco, com os de ação à esquerda e o destrutivo (Retirar, em vermelho) à direita.
 * Sem largura nem altura fixa: tudo vem dos tokens do `packages/ui`. Dado só de leitura vira texto, não campo.
 * A proteção real é da API; a UI só reflete. Sem dado pessoal em log.
 */
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import { z } from 'zod';
import {
  LIMITES_NOTIFICACAO,
  ListaNotificacoes,
  ListaPublicacoes,
  Notificacao,
  NotificacaoPublicar,
  ROTAS_NOTIFICACOES,
  type NotificacaoPublicacao,
  type NotificacaoTipo,
} from '../contracts';
import { avaliarPublicacao } from '../domain/notificacoes';
import { ErroCliente, type Fetch } from './cliente';

export const ROTULO_TIPO_NOTIFICACAO: Readonly<Record<NotificacaoTipo, string>> = {
  lancamento: 'Lançamento',
  versao: 'Versão',
  aviso: 'Aviso',
};

/** Tom do selo do tipo (tokens de status do `packages/ui`): sem cor nova, sem emoji. */
export const TOM_TIPO_NOTIFICACAO: Readonly<Record<NotificacaoTipo, 'ok' | 'alerta' | 'neutro'>> = {
  lancamento: 'ok',
  versao: 'neutro',
  aviso: 'alerta',
};

export const TEXTOS_NOTIFICACOES = {
  titulo: 'Notificações',
  vazio: 'Nenhuma notificação por aqui.',
  maisAntigas: 'Mais antigas',
  marcarTodas: 'Marcar todas como lidas',
  naoLidas: (n: number) => (n === 0 ? 'Nenhuma não lida' : n === 1 ? '1 não lida' : `${n} não lidas`),
  /** `aria-label` do sino, igual ao do app: "Notificações, N não lidas". */
  rotuloDoSino: (n: number) => `Notificações, ${n} ${n === 1 ? 'não lida' : 'não lidas'}`,
} as const;

/** Página "Ver todas": qualquer usuário autenticado da empresa; não depende de ação do menu do módulo. */
export const PAGINA_NOTIFICACOES = Object.freeze({
  id: 'notificacoes',
  rota: '/notificacoes',
  titulo: TEXTOS_NOTIFICACOES.titulo,
  api: ROTAS_NOTIFICACOES.listar.caminho,
  /** Filtro na URL: só o cursor (a lista é única e cronológica). */
  filtros: ['cursor'] as readonly string[],
  limitePadrao: 20,
  exportaCsv: false,
  colunas: [
    { id: 'titulo', titulo: 'Comunicado', span: 6 },
    { id: 'tipo', titulo: 'Tipo', span: 2, tipo: 'status' },
    { id: 'publicado_em', titulo: 'Publicado em', span: 2, tipo: 'data' },
    { id: 'lida', titulo: 'Situação', span: 2, tipo: 'status' },
  ],
  /** Barra do rodapé do bloco, uma só: ação à esquerda. */
  rodape: [{ id: 'marcar-todas', rotulo: TEXTOS_NOTIFICACOES.marcarTodas, destrutivo: false }],
} as const);

export interface LinhaNotificacaoTela {
  id: string;
  titulo: string;
  texto: string;
  link: string | null;
  tipo: string;
  tom_tipo: 'ok' | 'alerta' | 'neutro';
  publicado_em: string;
  situacao: 'Lida' | 'Não lida';
  /** Não lida = ponto + título em negrito (componentes.md §5.4). */
  negrito: boolean;
}

export function linhaNotificacao(n: Notificacao, fuso: string): LinhaNotificacaoTela {
  return {
    id: n.id,
    titulo: n.titulo,
    texto: n.texto,
    link: n.link,
    tipo: ROTULO_TIPO_NOTIFICACAO[n.tipo],
    tom_tipo: TOM_TIPO_NOTIFICACAO[n.tipo],
    publicado_em: formatarDataHora(n.publicado_em, fuso),
    situacao: n.lida ? 'Lida' : 'Não lida',
    negrito: !n.lida,
  };
}

// ---- Plataforma: publicar comunicado ----

export const TEXTOS_PUBLICACAO = {
  titulo: 'Notificações',
  subtitulo: 'Comunicados para o sino das empresas',
  vazio: 'Nenhum comunicado publicado.',
  publicar: 'Publicar',
  retirar: 'Retirar',
  confirmaRetirar: 'Retirar este comunicado de todas as empresas?',
  sucesso: (empresas: number) => `Publicado para ${empresas} ${empresas === 1 ? 'empresa' : 'empresas'}.`,
  jaPublicado: 'Este comunicado já estava publicado.',
  destinoTodas: 'Todas as empresas ativas',
  contador: (usado: number, limite: number) => `${usado}/${limite}`,
} as const;

export type DestinoPublicacao = 'todas' | 'empresa';

/** Campos do formulário na grade de 12 colunas: curtos em 2 colunas, o texto em 8; a linha fecha em 12. */
export const CAMPOS_PUBLICACAO = [
  { id: 'tipo', rotulo: 'Tipo', span: 2, linha: 1, controle: 'selecao', obrigatorio: true },
  { id: 'titulo', rotulo: 'Título', span: 6, linha: 1, controle: 'texto', obrigatorio: true, maximo: LIMITES_NOTIFICACAO.titulo },
  { id: 'destino', rotulo: 'Destino', span: 2, linha: 1, controle: 'selecao', obrigatorio: true },
  { id: 'empresa', rotulo: 'Empresa', span: 2, linha: 1, controle: 'selecao', obrigatorio: false, soSeDestino: 'empresa' },
  { id: 'texto', rotulo: 'Texto', span: 8, linha: 2, controle: 'area', obrigatorio: false, maximo: LIMITES_NOTIFICACAO.texto },
  { id: 'link', rotulo: 'Link', span: 4, linha: 2, controle: 'texto', obrigatorio: false, maximo: LIMITES_NOTIFICACAO.link },
] as const;

/** Bloco da lista de publicações: colunas na grade de 12; a busca no título do bloco não existe (lista curta, por cursor). */
export const PAGINA_PUBLICACOES = Object.freeze({
  id: 'plataforma-notificacoes',
  rota: '/config/notificacoes',
  titulo: TEXTOS_PUBLICACAO.titulo,
  api: ROTAS_NOTIFICACOES.publicacoes.caminho,
  exportaCsv: false,
  colunas: [
    { id: 'titulo', titulo: 'Título', span: 5 },
    { id: 'tipo', titulo: 'Tipo', span: 2, tipo: 'status' },
    { id: 'publicado_em', titulo: 'Publicado em', span: 2, tipo: 'data' },
    { id: 'empresas', titulo: 'Empresas', span: 1 },
    { id: 'situacao', titulo: 'Situação', span: 2, tipo: 'status' },
  ],
  /** Barra do rodapé do bloco, uma só: Publicar à esquerda, Retirar (vermelho) à direita; Retirar pede confirmação. */
  rodape: [
    { id: 'publicar', rotulo: TEXTOS_PUBLICACAO.publicar, destrutivo: false, posicao: 'esquerda' },
    { id: 'retirar', rotulo: TEXTOS_PUBLICACAO.retirar, destrutivo: true, posicao: 'direita', confirma: true },
  ],
} as const);

export interface LinhaPublicacaoTela {
  publicacao_id: string;
  titulo: string;
  tipo: string;
  tom_tipo: 'ok' | 'alerta' | 'neutro';
  publicado_em: string;
  empresas: string;
  situacao: 'Publicado' | 'Retirado';
  /** Só publicação ainda no ar pode ser retirada (o botão fica desabilitado). */
  pode_retirar: boolean;
}

export function linhaPublicacao(p: NotificacaoPublicacao, fuso: string): LinhaPublicacaoTela {
  return {
    publicacao_id: p.publicacao_id,
    titulo: p.titulo,
    tipo: ROTULO_TIPO_NOTIFICACAO[p.tipo],
    tom_tipo: TOM_TIPO_NOTIFICACAO[p.tipo],
    publicado_em: formatarDataHora(p.publicado_em, fuso),
    empresas: String(p.empresas),
    situacao: p.retirada ? 'Retirado' : 'Publicado',
    pode_retirar: !p.retirada,
  };
}

export interface FormularioPublicacao {
  tipo: NotificacaoTipo;
  titulo: string;
  texto: string;
  link: string;
  destino: DestinoPublicacao;
  empresa_id: string;
}

/**
 * Monta o corpo do POST. O `publicacao_id` nasce na abertura do formulário (e é reusado no reenvio: é a chave de
 * idempotência). Devolve os erros por campo, com as mesmas mensagens do domain, antes de ir à API; a API revalida.
 */
export function corpoDaPublicacao(f: FormularioPublicacao, publicacaoId: string): { ok: true; corpo: NotificacaoPublicar } | { ok: false; erros: Record<string, string> } {
  const erros: Record<string, string> = {};
  const link = f.link.trim() === '' ? null : f.link.trim();
  const r = avaliarPublicacao({ tipo: f.tipo, titulo: f.titulo, texto: f.texto, link });
  if (!r.ok) for (const v of r.violacoes) erros[v.campo] ??= v.mensagem;
  if (f.destino === 'empresa' && !z.string().uuid().safeParse(f.empresa_id).success) erros.empresa = 'Escolha a empresa de destino.';
  if (Object.keys(erros).length > 0) return { ok: false, erros };
  return {
    ok: true,
    corpo: { publicacao_id: publicacaoId, tipo: f.tipo, titulo: f.titulo.trim(), texto: f.texto, link, tenant_id: f.destino === 'empresa' ? f.empresa_id : null },
  };
}

// ---- Clientes tipados ----

const MarcadaLida = z.object({ id: z.string().uuid(), lida: z.literal(true), nao_lidas: z.number().int().min(0) });
const TodasMarcadas = z.object({ marcadas: z.number().int().min(0), nao_lidas: z.number().int().min(0) });
const Publicada = z.object({ publicacao_id: z.string().uuid(), empresas: z.number().int().min(0), repetida: z.boolean() });
const Retirada = z.object({ publicacao_id: z.string().uuid(), retiradas: z.number().int().min(0) });

interface ConfigCliente {
  baseUrl: string;
  token: () => string;
  fetch: Fetch;
}

async function chamarJson<T>(cfg: ConfigCliente, metodo: string, caminho: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, corpo?: unknown, cabecalhos: Record<string, string> = {}): Promise<T> {
  const r = await cfg.fetch(`${cfg.baseUrl}${caminho}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${cfg.token()}`, ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }), ...cabecalhos },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const json = await r.json();
  if (r.status >= 400) {
    const e = z.object({ codigo: z.string(), mensagem: z.string() }).safeParse(json);
    throw new ErroCliente(r.status, e.success ? e.data.codigo : 'ERRO', e.success ? e.data.mensagem : 'Erro inesperado');
  }
  return schema.parse(json);
}

const consulta = (p: { cursor?: string; limite?: number }): string => {
  const q = new URLSearchParams();
  if (p.cursor) q.set('cursor', p.cursor);
  if (p.limite) q.set('limite', String(p.limite));
  const s = q.toString();
  return s ? `?${s}` : '';
};

/** O sino e a página "Ver todas": o tenant e o usuário vêm da sessão do token. */
export function criarClienteNotificacoes(cfg: ConfigCliente) {
  return {
    listar: (p: { cursor?: string; limite?: number } = {}) => chamarJson(cfg, 'GET', `${ROTAS_NOTIFICACOES.listar.caminho}${consulta(p)}`, ListaNotificacoes),
    marcarLida: (id: string) => chamarJson(cfg, 'POST', ROTAS_NOTIFICACOES.lida.caminho.replace(':id', encodeURIComponent(id)), MarcadaLida, {}),
    marcarTodasLidas: () => chamarJson(cfg, 'POST', ROTAS_NOTIFICACOES.todasLidas.caminho, TodasMarcadas, {}),
  };
}

/** Plataforma (`/config`): o `Idempotency-Key` da publicação é o próprio `publicacao_id`. */
export function criarClientePublicacoes(cfg: ConfigCliente) {
  return {
    listar: (p: { cursor?: string; limite?: number } = {}) => chamarJson(cfg, 'GET', `${ROTAS_NOTIFICACOES.publicacoes.caminho}${consulta(p)}`, ListaPublicacoes),
    publicar: (corpo: NotificacaoPublicar) =>
      chamarJson(cfg, 'POST', ROTAS_NOTIFICACOES.publicar.caminho, Publicada, NotificacaoPublicar.parse(corpo), { 'Idempotency-Key': corpo.publicacao_id }),
    retirar: (publicacaoId: string) => chamarJson(cfg, 'DELETE', ROTAS_NOTIFICACOES.retirar.caminho.replace(':publicacao_id', encodeURIComponent(publicacaoId)), Retirada),
  };
}
