/**
 * Lógica pura da nova tela `Plataforma › Integração` (API REST v1 e Webhooks — T-0168 Fase 4, ADR 0027).
 *
 * 100% browser-safe (sem `node:*`, importando apenas subpaths limpos do `@macuxierp/platform-sdk`).
 * Fonte única para a matriz de 12 recursos × 4 permissões, validação de formulários,
 * filtros, formatação de chave/instantes e resumos de escopos/webhooks.
 *
 * Estrutura mantida limpa e consistente para paridade 1:1 com a Fase 4 do Macuxi FDV.
 */
import {
  ACOES_ESCOPO_REST,
  EVENTOS_WEBHOOK_ASSINAVEIS,
  METADADOS_RECURSOS_REST,
  PREFIXO_CHAVE_API_REST,
  RECURSOS_CADASTROS_REST,
  RECURSOS_OPERACIONAIS_REST,
  montarEscopoRest,
  type AcaoEscopoRest,
  type EscopoApiRest,
  type EventoWebhookAssinavel,
  type RecursoApiRest,
} from '@macuxierp/platform-sdk/api-v1';
import {
  CriarCredencialApiRestEntrada,
  EditarCredencialApiRestEntrada,
  UrlWebhookApiRest,
  type CredencialApiRestComWebhooks,
  type CredencialApiRestResumo,
  type WebhookApiRestResumo,
} from '@macuxierp/platform-sdk/portal-api-rest';

/** URL base pública canônica da API REST v1, caminho do OpenAPI 3.1 e caminho do Guia da API em PDF (ADR 0027 §§1 e 8). */
export const URL_BASE_API_REST = 'https://erp.macuxifdv.com.br/v1' as const;
export const CAMINHO_OPENAPI_API_REST = '/v1/openapi.json' as const;
export const CAMINHO_GUIA_API_PDF = '/plataforma/integracoes/guia.pdf' as const;

export const PLACEHOLDER_NOME_SOFTWARE = 'Ex.: WinThor, Totvs, Simulador, FDV externo' as const;
export const PLACEHOLDER_CODIGO_CONECTOR = 'Ex.: sistema-cliente-prod' as const;

export const ROTULO_ACAO_ESCOPO: Readonly<Record<AcaoEscopoRest, string>> = Object.freeze({
  ler: 'Ler',
  escrever: 'Escrever',
  lote: 'Lote',
  webhook: 'Webhook',
});

type RecursoApiRestAtivo = Exclude<RecursoApiRest, 'enderecos' | 'catalogo'>;

const ROTULO_RECURSO_REST: Readonly<Partial<Record<RecursoApiRest, string>>> = Object.freeze({
  filiais: 'Filiais',
  vendedores: 'Vendedores',
  'formas-pagamento': 'Formas de pagamento',
  'prazos-pagamento': 'Prazos de pagamento',
  produtos: 'Produtos',
  precos: 'Tabelas de preço',
  estoque: 'Estoque por filial',
  clientes: 'Clientes',
  pedidos: 'Pedidos',
  'pre-cadastros': 'Pré-cadastros',
  titulos: 'Títulos',
  'notas-fiscais': 'Notas fiscais',
});

export interface ItemMatrizRecurso {
  readonly recurso: RecursoApiRestAtivo;
  readonly rota: `/v1/${RecursoApiRestAtivo}`;
  readonly nome: string;
  readonly grupo: 'cadastros' | 'operacionais';
  readonly podeLer: boolean;
  readonly podeEscrever: boolean;
  readonly podeLote: boolean;
  readonly podeWebhook: boolean;
  readonly imutavelFiscal: boolean;
}

function montarItemMatriz(recurso: RecursoApiRestAtivo): ItemMatrizRecurso {
  const meta = METADADOS_RECURSOS_REST[recurso];
  return Object.freeze({
    recurso,
    rota: `/v1/${recurso}` as const,
    nome: ROTULO_RECURSO_REST[recurso] ?? recurso,
    grupo: meta.grupo,
    podeLer: meta.acoesPermitidas.includes('ler'),
    podeEscrever: meta.acoesPermitidas.includes('escrever'),
    podeLote: meta.acoesPermitidas.includes('lote'),
    podeWebhook: meta.acoesPermitidas.includes('webhook'),
    imutavelFiscal: meta.imutavelFiscal === true,
  });
}

/** 8 recursos de Cadastros (Grupo A — sem `/v1/enderecos`, sem `/v1/catalogo` e sem `/v1/produtos/:id/unidades`; ADR 0035). */
export const RECURSOS_MATRIZ_CADASTROS: readonly ItemMatrizRecurso[] = Object.freeze(
  RECURSOS_CADASTROS_REST
    .filter(
      (r): r is Exclude<(typeof RECURSOS_CADASTROS_REST)[number], 'enderecos' | 'catalogo'> =>
        (r as string) !== 'enderecos' && (r as string) !== 'catalogo',
    )
    .map(montarItemMatriz),
);

/** 4 recursos Operacionais (Grupo B, ADR 0027 §2). */
export const RECURSOS_MATRIZ_OPERACIONAIS: readonly ItemMatrizRecurso[] = Object.freeze(
  RECURSOS_OPERACIONAIS_REST.map(montarItemMatriz),
);

/** Os 6 eventos em destaque no bloco rápido de Webhook da simulação r2 (padrão canônico `<modulo>.<entidade>.<fato>@v1`). */
export const EVENTOS_WEBHOOK_DESTAQUE: readonly EventoWebhookAssinavel[] = Object.freeze([
  'cadastros.produto.alterado@v1',
  'cadastros.preco.alterado@v1',
  'cadastros.estoque.alterado@v1',
  'pedido.pedido.faturado@v1',
  'faturamento.nota.autorizada@v1',
  'faturamento.nota.cancelada@v1',
]);

interface GrupoEventosWebhook {
  readonly id: 'cadastros' | 'pedido' | 'faturamento';
  readonly titulo: string;
  readonly eventos: readonly EventoWebhookAssinavel[];
}

/** Todos os 17 eventos assináveis agrupados por módulo (sem `cadastros.cliente_endereco.alterado@v1` nem `cadastros.catalogo_no.alterado@v1`; ADR 0035). */
export const EVENTOS_WEBHOOK_ATIVOS: readonly EventoWebhookAssinavel[] = Object.freeze(
  EVENTOS_WEBHOOK_ASSINAVEIS.filter(
    (e) =>
      (e as string) !== 'cadastros.cliente_endereco.alterado@v1' &&
      (e as string) !== 'cadastros.catalogo_no.alterado@v1',
  ),
);

export const GRUPOS_EVENTOS_WEBHOOK: readonly GrupoEventosWebhook[] = Object.freeze([
  Object.freeze({
    id: 'cadastros',
    titulo: 'Cadastros',
    eventos: EVENTOS_WEBHOOK_ATIVOS.filter((e) => e.startsWith('cadastros.')),
  }),
  Object.freeze({
    id: 'pedido',
    titulo: 'Pedidos',
    eventos: EVENTOS_WEBHOOK_ATIVOS.filter((e) => e.startsWith('pedido.')),
  }),
  Object.freeze({
    id: 'faturamento',
    titulo: 'Faturamento e Fiscal',
    eventos: EVENTOS_WEBHOOK_ATIVOS.filter((e) => e.startsWith('faturamento.')),
  }),
]);

/** Alterna um par `(recurso, acao)` na lista de escopos; ignora pares proibidos (ex.: `notas-fiscais:escrever`). */
export function alternarEscopoMatriz(
  escoposAtuais: readonly EscopoApiRest[],
  recurso: RecursoApiRest,
  acao: AcaoEscopoRest,
  marcado: boolean,
): EscopoApiRest[] {
  if ((recurso as string) === 'catalogo') return TODOS_ESCOPOS_MATRIZ.filter((e) => escoposAtuais.includes(e));
  const alvo = montarEscopoRest(recurso, acao);
  if (!alvo) return [...escoposAtuais];
  const conjunto = new Set<EscopoApiRest>(escoposAtuais);
  if (marcado) conjunto.add(alvo);
  else conjunto.delete(alvo);
  return TODOS_ESCOPOS_MATRIZ.filter((e) => conjunto.has(e));
}

/** Lista todos os escopos válidos de uma linha da matriz, respeitando bloqueios (ex.: RN-INF-19 em notas-fiscais). */
export function escoposDoRecursoMatriz(recurso: RecursoApiRest): EscopoApiRest[] {
  if ((recurso as string) === 'catalogo') return [];
  const resultado: EscopoApiRest[] = [];
  for (const acao of ACOES_ESCOPO_REST) {
    const escopo = montarEscopoRest(recurso, acao);
    if (escopo) resultado.push(escopo);
  }
  return resultado;
}

/** Todos os escopos válidos dos 12 recursos visíveis na matriz (sem `/v1/enderecos` nem `/v1/catalogo`; ADR 0035). */
export const TODOS_ESCOPOS_MATRIZ: readonly EscopoApiRest[] = Object.freeze(
  [...RECURSOS_MATRIZ_CADASTROS, ...RECURSOS_MATRIZ_OPERACIONAIS].flatMap((item) =>
    escoposDoRecursoMatriz(item.recurso),
  ),
);

/** Marca ou desmarca todos os escopos permitidos de um recurso (linha inteira da matriz). */
export function alternarLinhaMatriz(
  escoposAtuais: readonly EscopoApiRest[],
  recurso: RecursoApiRest,
  marcado: boolean,
): EscopoApiRest[] {
  const conjunto = new Set<EscopoApiRest>(escoposAtuais);
  for (const escopo of escoposDoRecursoMatriz(recurso)) {
    if (marcado) conjunto.add(escopo);
    else conjunto.delete(escopo);
  }
  return TODOS_ESCOPOS_MATRIZ.filter((e) => conjunto.has(e));
}

/** Marca ou desmarca todos os escopos válidos dos 12 recursos da matriz. */
export function alternarTodosEscoposMatriz(marcado: boolean): EscopoApiRest[] {
  return marcado ? [...TODOS_ESCOPOS_MATRIZ] : [];
}

/** Calcula o estado tri-state (todos / parcial) para checkboxes de linha ou da matriz inteira. */
export function estadoSelecaoEscopos(
  selecionados: ReadonlySet<EscopoApiRest>,
  alvo: readonly EscopoApiRest[],
): { readonly todos: boolean; readonly parcial: boolean } {
  if (alvo.length === 0) return { todos: false, parcial: false };
  let marcados = 0;
  for (const escopo of alvo) {
    if (selecionados.has(escopo)) marcados += 1;
  }
  return {
    todos: marcados === alvo.length,
    parcial: marcados > 0 && marcados < alvo.length,
  };
}

/** Gera slug padrão de `conector_id` a partir do nome do software (igual à simulação r2). */
export function gerarSlugConector(nome: string): string {
  return nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/** Exibe apenas a máscara segura usando o prefixo público de 8 caracteres (`mk_live_<prefixo>••••••••`). */
export function mascararChaveApiRest(prefixo: string): string {
  const limpo = prefixo.trim();
  return `${PREFIXO_CHAVE_API_REST}${limpo}••••••••`;
}

type SituacaoCredencialRest = 'ativa' | 'em_rotacao' | 'revogada' | 'inativa';

interface InfoSituacaoCredencial {
  readonly codigo: SituacaoCredencialRest;
  readonly rotulo: string;
  /** Selo exibido somente na exceção (manual §4.3: ativa normal não leva selo). */
  readonly mostrarSelo: boolean;
  readonly classeSelo: 'selo-inativo' | 'selo-aviso' | null;
}

/** Calcula a situação real da credencial para exibição (selo só na exceção: Em rotação / Revogada / Inativa). */
export function situacaoCredencialApiRest(
  cred: Pick<CredencialApiRestResumo, 'ativo' | 'revogada_em' | 'substituida_em'>,
): InfoSituacaoCredencial {
  if (cred.revogada_em !== null) {
    return { codigo: 'revogada', rotulo: 'Revogada', mostrarSelo: true, classeSelo: 'selo-inativo' };
  }
  if (!cred.ativo) {
    return { codigo: 'inativa', rotulo: 'Inativa', mostrarSelo: true, classeSelo: 'selo-inativo' };
  }
  if (cred.substituida_em !== null) {
    return { codigo: 'em_rotacao', rotulo: 'Em rotação', mostrarSelo: true, classeSelo: 'selo-aviso' };
  }
  return { codigo: 'ativa', rotulo: 'Ativa', mostrarSelo: false, classeSelo: null };
}

/** Resumo enxuto de escopos no cartão e no modal de chave gerada: ex. `"12 recursos · Ler, Escrever, Webhook"`. */
export function resumirEscoposApiRest(escopos: readonly string[]): string {
  const recursos = new Set<string>();
  const acoes = new Set<AcaoEscopoRest>();
  for (const escopo of escopos) {
    const i = escopo.indexOf(':');
    if (i <= 0) continue;
    const rec = escopo.slice(0, i);
    const acao = escopo.slice(i + 1) as AcaoEscopoRest;
    recursos.add(rec);
    if ((ACOES_ESCOPO_REST as readonly string[]).includes(acao)) acoes.add(acao);
  }
  if (recursos.size === 0) return 'Nenhum escopo selecionado';
  const rotulosAcoes = ACOES_ESCOPO_REST.filter((a) => acoes.has(a)).map((a) => ROTULO_ACAO_ESCOPO[a]);
  const sufixoRecurso = recursos.size === 1 ? 'recurso' : 'recursos';
  return `${recursos.size} ${sufixoRecurso} · ${rotulosAcoes.join(', ')}`;
}

/** Rótulo curto da coluna "Tipo" na tabela Modelo 1 de Integração (1 dado só por coluna). */
export function tipoIntegracaoApiRest(
  cred: Pick<CredencialApiRestComWebhooks, 'escopos' | 'webhooks'>,
): string {
  const temWebhook =
    cred.webhooks.length > 0 || cred.escopos.some((e) => e.endsWith(':webhook'));
  const temEscrita = cred.escopos.some((e) => e.endsWith(':escrever') || e.endsWith(':lote'));
  if (temWebhook) return 'REST + Webhook';
  if (cred.escopos.length > 0 && !temEscrita) return 'Somente leitura';
  return 'API REST';
}

export type FiltroSituacaoRest = 'todos' | 'ativa' | 'inativa';

/** Filtra credenciais por busca (nome ou código) e situação (`todos`, `ativa` ou `inativa`). */
export function filtrarCredenciaisApiRest<T extends Pick<CredencialApiRestComWebhooks, 'nome' | 'conector_id' | 'ativo' | 'revogada_em' | 'substituida_em'>>(
  itens: readonly T[],
  busca: string,
  situacao: FiltroSituacaoRest,
): T[] {
  const termo = busca.trim().toLowerCase();
  return itens.filter((item) => {
    const st = situacaoCredencialApiRest(item);
    const ehAtiva = st.codigo === 'ativa' || st.codigo === 'em_rotacao';
    if (situacao === 'ativa' && !ehAtiva) return false;
    if (situacao === 'inativa' && ehAtiva) return false;
    if (!termo) return true;
    return item.nome.toLowerCase().includes(termo) || item.conector_id.toLowerCase().includes(termo);
  });
}

/** Contador da barra de filtros: ex. `"4 integrações · 3 ativas"`. */
export function contarIntegracoesTexto(
  visiveis: readonly Pick<CredencialApiRestResumo, 'ativo' | 'revogada_em' | 'substituida_em'>[],
): string {
  const total = visiveis.length;
  const ativas = visiveis.filter((c) => {
    const s = situacaoCredencialApiRest(c).codigo;
    return s === 'ativa' || s === 'em_rotacao';
  }).length;
  const rTotal = total === 1 ? 'integração' : 'integrações';
  const rAtiva = ativas === 1 ? 'ativa' : 'ativas';
  return `${total} ${rTotal} · ${ativas} ${rAtiva}`;
}

type ValidacaoFormulario<T> =
  | { readonly ok: true; readonly dados: T }
  | { readonly ok: false; readonly campos: Record<string, string> };

/** Valida criação de nova credencial REST: Nome do software obrigatório, Código obrigatório e >= 1 escopo. */
export function validarNovaCredencialApiRest(entrada: {
  nome: string;
  conector_id: string;
  escopos: readonly EscopoApiRest[];
}): ValidacaoFormulario<{ nome: string; conector_id: string; escopos: EscopoApiRest[] }> {
  const campos: Record<string, string> = {};
  const nome = entrada.nome.trim();
  const conectorId = entrada.conector_id.trim();

  if (!nome) campos.nome = 'Informe o nome do software.';
  if (!conectorId) campos.conector_id = 'Informe o código identificador.';
  if (entrada.escopos.length === 0) campos.escopos = 'Selecione pelo menos uma permissão na matriz.';
  if (Object.keys(campos).length > 0) return { ok: false, campos };

  const parsed = CriarCredencialApiRestEntrada.safeParse({
    nome,
    conector_id: conectorId,
    escopos: [...entrada.escopos],
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const chave = String(issue.path[0] ?? 'geral');
      if (!campos[chave]) {
        if (chave === 'conector_id') {
          campos[chave] = 'Use letras, números, ponto, hífen ou sublinhado (até 100 caracteres).';
        } else if (chave === 'nome') {
          campos[chave] = 'Informe um nome válido (até 80 caracteres, sem caractere de controle).';
        } else {
          campos[chave] = issue.message;
        }
      }
    }
    return { ok: false, campos };
  }
  return { ok: true, dados: parsed.data };
}

/** Valida edição de nome e/ou escopos de credencial REST existente. */
export function validarEdicaoCredencialApiRest(entrada: {
  nome: string;
  escopos: readonly EscopoApiRest[];
}): ValidacaoFormulario<{ nome: string; escopos: EscopoApiRest[] }> {
  const campos: Record<string, string> = {};
  const nome = entrada.nome.trim();
  if (!nome) campos.nome = 'Informe o nome do software.';
  if (entrada.escopos.length === 0) campos.escopos = 'Selecione pelo menos uma permissão na matriz.';
  if (Object.keys(campos).length > 0) return { ok: false, campos };

  const parsed = EditarCredencialApiRestEntrada.safeParse({
    nome,
    escopos: [...entrada.escopos],
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const chave = String(issue.path[0] ?? 'geral');
      if (!campos[chave]) campos[chave] = issue.message;
    }
    return { ok: false, campos };
  }
  return { ok: true, dados: { nome: parsed.data.nome ?? nome, escopos: parsed.data.escopos ?? [...entrada.escopos] } };
}

/** Valida formulário de criação/edição de webhook REST (URL HTTPS/HTTP e ao menos 1 evento). */
export function validarWebhookApiRest(entrada: {
  url: string;
  eventos: readonly EventoWebhookAssinavel[];
}): ValidacaoFormulario<{ url: string; eventos: EventoWebhookAssinavel[] }> {
  const campos: Record<string, string> = {};
  const url = entrada.url.trim();
  const parsedUrl = UrlWebhookApiRest.safeParse(url);
  if (!parsedUrl.success) {
    campos.url = parsedUrl.error.issues[0]?.message ?? 'Informe uma URL válida começando com https://.';
  }
  const unicos = Array.from(new Set(entrada.eventos));
  if (unicos.length === 0) {
    campos.eventos = 'Selecione pelo menos um evento para assinar.';
  }
  if (Object.keys(campos).length > 0) return { ok: false, campos };
  return { ok: true, dados: { url: parsedUrl.data!, eventos: unicos } };
}

/** Valida o bloco rápido de webhook no modal Endpoints: se já há webhook cadastrado, apagar a URL exige pausa explícita. */
export function validarWebhookModalEndpoints(entrada: {
  url: string;
  eventos: readonly EventoWebhookAssinavel[];
  possuiWebhook: boolean;
}): ValidacaoFormulario<{ url: string; eventos: EventoWebhookAssinavel[] } | null> {
  const url = entrada.url.trim();
  if (url === '') {
    if (entrada.possuiWebhook) {
      return {
        ok: false,
        campos: {
          url: 'Informe a URL de destino do webhook. Para desativá-lo, pause em "Gerenciar webhooks e fila de falhas".',
        },
      };
    }
    return { ok: true, dados: null };
  }
  return validarWebhookApiRest({ url, eventos: entrada.eventos });
}

/** Formata instante ISO-8601 no fuso da empresa (`dd/mm/aaaa hh:mm`) ou `"Nunca"`. */
export function formatarInstanteApiRest(iso: string | null | undefined, fuso: string): string {
  if (!iso) return 'Nunca';
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return '—';
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: fuso,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(data);
  const p = (tipo: string) => partes.find((x) => x.type === tipo)?.value ?? '';
  return `${p('day')}/${p('month')}/${p('year')} ${p('hour')}:${p('minute')}`;
}

/** Formata data curta (`dd/mm hh:mm`) para o resumo de último envio do webhook. */
function formatarInstanteCurtoApiRest(iso: string | null | undefined, fuso: string): string {
  if (!iso) return '—';
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return '—';
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: fuso,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(data);
  const p = (tipo: string) => partes.find((x) => x.type === tipo)?.value ?? '';
  return `${p('day')}/${p('month')} ${p('hour')}:${p('minute')}`;
}

/** Linha única de assinatura e último envio do webhook (ex.: `"HMAC-SHA256 · 04/12 05:51 (200, 142 ms)"`). */
export function formatarUltimoEnvioWebhook(webhook: WebhookApiRestResumo | null | undefined, fuso: string): string {
  if (!webhook || !webhook.ultimo_envio_em) return 'HMAC-SHA256 · Nenhum envio ainda';
  const quando = formatarInstanteCurtoApiRest(webhook.ultimo_envio_em, fuso);
  const detalhes: string[] = [];
  if (webhook.ultimo_http !== null) detalhes.push(String(webhook.ultimo_http));
  if (webhook.ultima_latencia_ms !== null) detalhes.push(`${webhook.ultima_latencia_ms} ms`);
  return detalhes.length > 0 ? `HMAC-SHA256 · ${quando} (${detalhes.join(', ')})` : `HMAC-SHA256 · ${quando}`;
}

/** Situação resumida de um webhook (Ativo, Pausado por falhas ou Inativo). */
export function situacaoWebhookApiRest(webhook: Pick<WebhookApiRestResumo, 'ativo' | 'pausado_em'>): {
  readonly rotulo: string;
  readonly classeSelo: 'selo-inativo' | 'selo-aviso' | null;
} {
  if (webhook.pausado_em !== null) return { rotulo: 'Pausado por falhas', classeSelo: 'selo-aviso' };
  if (!webhook.ativo) return { rotulo: 'Inativo', classeSelo: 'selo-inativo' };
  return { rotulo: 'Ativo', classeSelo: null };
}

/** Exemplo oficial de cabeçalhos REST para o modal pós-criação/rotação. */
export function exemploCabecalhosRest(conectorId: string): string {
  return `Authorization: Bearer <sua-chave-copiada>\nX-Macuxi-Conector-Id: ${conectorId}`;
}
