/**
 * Plataforma › Repositórios de programas (REP aprovado, 03/12/2026; migração 0119).
 * Lista e gerencia programas paralelos (ex.: Simulador Macuxi em Python) pelas funções SECURITY DEFINER da 0119.
 */
import {
  CAMINHOS_PROGRAMAS_PLATAFORMA,
  CriarProgramaRepositorioEntrada,
  definirPluginPlataforma,
  definirRotaPlataforma,
  EditarProgramaRepositorioEntrada,
  PREFIXO_PLATAFORMA,
  ProgramaRepositorio,
  ProgramasRepositorioResposta,
  uuidDaRota,
  type PluginPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { noContrato } from './equipe';

/** Normaliza `timestamptz` serializado pelo PostgreSQL (`+00:00`) para ISO UTC (`Z`) exigido por `Instante`. */
const isoUtc = (v: unknown): unknown =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : v;

const normalizarPrograma = (x: unknown): unknown =>
  x && typeof x === 'object' && !Array.isArray(x)
    ? {
        ...x,
        created_at: isoUtc((x as Record<string, unknown>).created_at),
        updated_at: isoUtc((x as Record<string, unknown>).updated_at),
      }
    : x;

const normalizarLista = (r: unknown): unknown =>
  r && typeof r === 'object' && !Array.isArray(r) && Array.isArray((r as { itens?: unknown }).itens)
    ? { ...r, itens: (r as { itens: unknown[] }).itens.map(normalizarPrograma) }
    : r;

const TTL_CACHE_RELEASE_MS = 5 * 60 * 1000;
const TIMEOUT_RELEASE_MS = 2_000;
const MAX_TAMANHO_VERSAO = 40;
const RE_GITHUB_RELEASE_LATEST =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/releases\/latest\/download\/[^?#\s]+(?:[?#].*)?$/;
const RE_PATH_TAG_GITHUB =
  /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases\/tag\/([^/?#\s]+)\/?$/;
const RE_TAG_SEGURA = /^[A-Za-z0-9._+-]{1,40}$/;

const cacheReleasesGitHub = new Map<string, { versao: string; expiraEm: number }>();

export interface OpcoesResolverVersaoGitHub {
  fetchImpl?: typeof fetch;
  agora?: () => number;
  ttlMs?: number;
  timeoutMs?: number;
  ignorarCache?: boolean;
  permitirRedeEmTeste?: boolean;
}

/** Limpa o cache em memória de versões resolvidas do GitHub (útil para testes). */
export function limparCacheVersoesGitHub(): void {
  cacheReleasesGitHub.clear();
}

/**
 * Extrai `owner` e `repo` somente de URLs públicas `https://github.com/<owner>/<repo>/releases/latest/download/<arquivo>`.
 * Rejeita qualquer outro host, protocolo, credencial, porta ou segmento `.`/`..` (SSRF-safe).
 */
export function extrairRepoGitHubReleaseLatest(url: string): { owner: string; repo: string } | null {
  const texto = url.trim();
  const match = RE_GITHUB_RELEASE_LATEST.exec(texto);
  if (!match) return null;
  let parsed: URL;
  try {
    parsed = new URL(texto);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com' || parsed.username || parsed.password || parsed.port) {
    return null;
  }
  const owner = match[1];
  const repo = match[2];
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    return null;
  }
  return { owner, repo };
}

/**
 * Extrai e sanitiza a tag (até 40 chars) do cabeçalho `Location` de redirect do GitHub (`.../releases/tag/<tag>`).
 */
export function extrairTagDoRedirectGitHub(location: string | null | undefined): string | null {
  if (!location) return null;
  const texto = location.trim();
  if (!texto) return null;

  let pathname: string;
  if (texto.startsWith('/') && !texto.startsWith('//')) {
    pathname = texto.split(/[?#]/, 1)[0] ?? '';
  } else {
    let parsed: URL;
    try {
      parsed = new URL(texto);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com' || parsed.username || parsed.password || parsed.port) {
      return null;
    }
    pathname = parsed.pathname;
  }

  const match = RE_PATH_TAG_GITHUB.exec(pathname);
  if (!match?.[1]) return null;

  let tag: string;
  try {
    tag = decodeURIComponent(match[1]).trim();
  } catch {
    return null;
  }
  if (tag.length === 0 || tag.length > MAX_TAMANHO_VERSAO || !RE_TAG_SEGURA.test(tag)) {
    return null;
  }
  return tag;
}

/**
 * Resolve a tag da última Release pública do GitHub via `HEAD /<owner>/<repo>/releases/latest` com `redirect: 'manual'`
 * (sem token e sem cota da API REST), cache em memória de 5 minutos por `owner/repo` e timeout de 2s.
 * Em ambiente de teste (`VITEST` / `NODE_ENV === 'test'`), não faz rede real a menos que `fetchImpl` seja injetado.
 */
export async function resolverVersaoGitHubRelease(
  url: string,
  opcoes?: OpcoesResolverVersaoGitHub,
): Promise<string | null> {
  const repo = extrairRepoGitHubReleaseLatest(url);
  if (!repo) return null;

  const emTeste = Boolean(process.env.VITEST) || process.env.NODE_ENV === 'test';
  if (emTeste && !opcoes?.fetchImpl && !opcoes?.permitirRedeEmTeste) {
    return null;
  }

  const agora = opcoes?.agora ?? Date.now;
  const ttlMs = opcoes?.ttlMs ?? TTL_CACHE_RELEASE_MS;
  const timeoutMs = opcoes?.timeoutMs ?? TIMEOUT_RELEASE_MS;
  const chave = `${repo.owner.toLowerCase()}/${repo.repo.toLowerCase()}`;

  if (!opcoes?.ignorarCache) {
    const entrada = cacheReleasesGitHub.get(chave);
    if (entrada && entrada.expiraEm > agora()) {
      return entrada.versao;
    }
  }

  const fetchFn = opcoes?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') return null;

  const urlLatest = `https://github.com/${repo.owner}/${repo.repo}/releases/latest`;
  try {
    const resposta = await fetchFn(urlLatest, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (resposta.status < 300 || resposta.status >= 400) return null;
    const tag = extrairTagDoRedirectGitHub(resposta.headers.get('location'));
    if (!tag) return null;
    cacheReleasesGitHub.set(chave, { versao: tag, expiraEm: agora() + ttlMs });
    return tag;
  } catch {
    return null;
  }
}

/**
 * Enriquece a lista de programas com a tag real da última Release do GitHub (fora da transação SQL).
 * Em qualquer erro ou timeout, mantém o `item.versao` salvo no banco sem falhar a listagem.
 */
export async function enriquecerVersoesProgramas(
  lista: ProgramasRepositorioResposta,
  opcoes?: OpcoesResolverVersaoGitHub,
): Promise<ProgramasRepositorioResposta> {
  const emAndamento = new Map<string, Promise<string | null>>();
  const itens = await Promise.all(
    lista.itens.map(async (item) => {
      const repo = extrairRepoGitHubReleaseLatest(item.url_download);
      if (!repo) return item;
      const chave = `${repo.owner.toLowerCase()}/${repo.repo.toLowerCase()}`;
      let consulta = emAndamento.get(chave);
      if (!consulta) {
        consulta = resolverVersaoGitHubRelease(item.url_download, opcoes).catch(() => null);
        emAndamento.set(chave, consulta);
      }
      const tagResolvida = await consulta;
      return tagResolvida ? { ...item, versao: tagResolvida } : item;
    }),
  );
  return { ...lista, itens };
}

/** Leitura aberta a qualquer membro autenticado da equipe (igual à `0119`, montada em `rotas.ts`). */
export async function listarProgramasPlataforma(tx: Transacao): Promise<ProgramasRepositorioResposta> {
  const [l] = await tx.consultar<{ r: unknown }>('SELECT plataforma.programas_listar() AS r');
  return noContrato(
    `GET ${PREFIXO_PLATAFORMA}${CAMINHOS_PROGRAMAS_PLATAFORMA.listar}`,
    ProgramasRepositorioResposta,
    normalizarLista(l?.r),
  );
}

/** Escritas de `Plataforma › Repositórios de programas` (`integracao × editar`, sem `no-store` para preservar Idempotency-Key). */
export function pluginProgramasPlataforma(): PluginPlataforma {
  const C = CAMINHOS_PROGRAMAS_PLATAFORMA;
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.criar,
      acao: 'plataforma.programa.gerir',
      idempotencia: 'opcional',
      corpo: CriarProgramaRepositorioEntrada,
      async executar(c, { corpo }) {
        const [l] = await c.tx.consultar<{ r: unknown }>(
          'SELECT plataforma.programa_criar($1, $2, $3, $4, $5, $6, $7) AS r',
          [corpo.nome, corpo.descricao, corpo.plataforma, corpo.versao, corpo.url_download, corpo.ordem ?? 100, c.request_id],
        );
        // Sem no-store: programa não contém segredo nem dado pessoal, e o reenvio da mesma Idempotency-Key repete a resposta.
        return { status: 201, corpo: noContrato(`POST ${PREFIXO_PLATAFORMA}${C.criar}`, ProgramaRepositorio, normalizarPrograma(l?.r)) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: C.item,
      acao: 'plataforma.programa.gerir',
      idempotencia: 'opcional',
      corpo: EditarProgramaRepositorioEntrada,
      async executar(c, { params, corpo }) {
        const id = uuidDaRota(params);
        const [l] = await c.tx.consultar<{ r: unknown }>(
          'SELECT plataforma.programa_editar($1::uuid, $2, $3, $4, $5, $6, $7, $8) AS r',
          [id, corpo.nome, corpo.descricao, corpo.plataforma, corpo.versao, corpo.url_download, corpo.ordem ?? null, c.request_id],
        );
        return { status: 200, corpo: noContrato(`PUT ${PREFIXO_PLATAFORMA}${C.item}`, ProgramaRepositorio, normalizarPrograma(l?.r)) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'DELETE',
      caminho: C.item,
      acao: 'plataforma.programa.gerir',
      async executar(c, { params }) {
        const id = uuidDaRota(params);
        await c.tx.consultar('SELECT plataforma.programa_excluir($1::uuid, $2)', [id, c.request_id]);
        return { status: 204 };
      },
    }),
  ]);
}
