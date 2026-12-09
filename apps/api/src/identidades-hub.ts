/**
 * Hub de Identidades ERP ↔ FDV (T-0238 — zero cruzamento direto de tabelas entre bancos).
 *
 * - Rotas internas assinadas por HMAC-SHA256:
 *   - `POST /v1/identidades/consultar` (e alias `/integracao/v1/identidades/consultar`)
 *   - `POST /v1/identidades/sincronizar` (e alias `/integracao/v1/identidades/sincronizar`)
 * - Cliente HTTP HMAC `ClienteIdentidadesFdv` para o ERP consultar/sincronizar identidades no FDV.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  assinarRequisicaoIdentidadeHmac,
  CABECALHOS_IDENTIDADE_HMAC,
  ConsultarIdentidadeEntrada,
  IdentidadeHubResposta,
  SincronizarIdentidadeEntrada,
  verificarRequisicaoIdentidadeHmac,
  type Banco,
} from '@macuxierp/platform-sdk';

export interface ContaRemotaFdv {
  usuario_id: string;
  nome: string;
  email: string;
  tenant_id: string;
  empresa_nome: string;
  slug_subdominio: string | null;
  fdv_ativo: boolean;
  fdv_perfil: string | null;
  fdv_modulos: string[];
  ativo: boolean;
}

export interface EmpresaRemotaFdv {
  id: string;
  nome: string;
  slug_subdominio: string | null;
  status: string;
  modulos_fdv: string[];
}

export interface PortaIdentidadesFdv {
  consultarPorEmail(email: string): Promise<IdentidadeHubResposta>;
  liberarAcesso(entrada: {
    email: string;
    slug_subdominio: string;
    nome: string;
    perfil: string;
    senha_hash_argon2id: string;
  }): Promise<{ ok: boolean; erro?: string }>;
  sincronizar(entrada: {
    email: string;
    senha_hash_argon2id?: string;
    ativa?: boolean;
    nome?: string;
  }): Promise<{ ok: boolean }>;
  atualizarAcesso(entrada: {
    email: string;
    ativa?: boolean;
    perfil?: string;
    modulos_tenant?: string[];
  }): Promise<{ ok: boolean; erro?: string }>;
  listarContas(): Promise<{ contas: ContaRemotaFdv[]; empresas: EmpresaRemotaFdv[] }>;
}

/** Cliente HTTP HMAC para o ERP falar com o Hub de Identidades do FDV (sem nunca tocar no banco do FDV). */
export function criarClienteIdentidadesFdvHttp(cfg: {
  baseUrl: string;
  segredo: string;
  fetchFn?: typeof fetch;
}): PortaIdentidadesFdv {
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const fetchFn = cfg.fetchFn ?? fetch;

  async function postAssinado<T>(caminho: string, corpo: unknown): Promise<{ status: number; json: T | null }> {
    const { corpoUtf8, cabecalhos } = assinarRequisicaoIdentidadeHmac({ segredo: cfg.segredo, corpo });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    try {
      const res = await fetchFn(`${base}${caminho}`, {
        method: 'POST',
        headers: cabecalhos,
        body: corpoUtf8,
        signal: controller.signal,
      });
      const texto = await res.text();
      let json: T | null = null;
      try {
        json = texto ? (JSON.parse(texto) as T) : null;
      } catch {
        json = null;
      }
      return { status: res.status, json };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async consultarPorEmail(email) {
      try {
        const { status, json } = await postAssinado<unknown>('/integracao/v1/identidades/consultar', { email });
        if (status >= 200 && status < 300 && json) {
          return IdentidadeHubResposta.parse(json);
        }
      } catch {
        // Falha de rede não derruba a tela; retorna não encontrada
      }
      return { encontrada: false };
    },

    async liberarAcesso(entrada) {
      const { status, json } = await postAssinado<{ ok?: boolean; mensagem?: string }>(
        '/integracao/v1/identidades/sincronizar',
        {
          acao: 'liberar_acesso',
          email: entrada.email,
          slug_subdominio: entrada.slug_subdominio,
          nome: entrada.nome,
          perfil: entrada.perfil,
          senha_hash_argon2id: entrada.senha_hash_argon2id,
        },
      );
      if (status >= 200 && status < 300) return { ok: true };
      return { ok: false, erro: json?.mensagem ?? `FDV respondeu HTTP ${status}.` };
    },

    async sincronizar(entrada) {
      try {
        const { status } = await postAssinado('/integracao/v1/identidades/sincronizar', {
          acao: 'sincronizar',
          email: entrada.email,
          ...(entrada.senha_hash_argon2id ? { senha_hash_argon2id: entrada.senha_hash_argon2id } : {}),
          ...(entrada.ativa !== undefined ? { ativa: entrada.ativa } : {}),
          ...(entrada.nome ? { nome: entrada.nome } : {}),
        });
        return { ok: status >= 200 && status < 300 };
      } catch {
        return { ok: false };
      }
    },

    async atualizarAcesso(entrada) {
      const { status, json } = await postAssinado<{ ok?: boolean; mensagem?: string }>(
        '/integracao/v1/identidades/sincronizar',
        {
          acao: 'atualizar_acesso',
          email: entrada.email,
          ...(entrada.ativa !== undefined ? { ativa: entrada.ativa } : {}),
          ...(entrada.perfil ? { perfil: entrada.perfil } : {}),
          ...(entrada.modulos_tenant ? { modulos_tenant: entrada.modulos_tenant } : {}),
        },
      );
      if (status >= 200 && status < 300) return { ok: true };
      return { ok: false, erro: json?.mensagem ?? `FDV respondeu HTTP ${status}.` };
    },

    async listarContas() {
      try {
        const { status, json } = await postAssinado<{ contas?: ContaRemotaFdv[]; empresas?: EmpresaRemotaFdv[] }>(
          '/integracao/v1/identidades/sincronizar',
          { acao: 'listar_contas' },
        );
        if (status >= 200 && status < 300 && json) {
          return {
            contas: Array.isArray(json.contas) ? json.contas : [],
            empresas: Array.isArray(json.empresas) ? json.empresas : [],
          };
        }
      } catch {
        // fallback seguro sem derrubar o painel do ERP
      }
      return { contas: [], empresas: [] };
    },
  };
}

export const portaIdentidadesFdvVazia: PortaIdentidadesFdv = {
  async consultarPorEmail() {
    return { encontrada: false };
  },
  async liberarAcesso() {
    return { ok: false, erro: 'Integração de identidades com o Macuxi FDV não configurada.' };
  },
  async sincronizar() {
    return { ok: false };
  },
  async atualizarAcesso() {
    return { ok: false, erro: 'Integração de identidades com o Macuxi FDV não configurada.' };
  },
  async listarContas() {
    return { contas: [], empresas: [] };
  },
};

/** Monta as rotas HMAC do Hub de Identidades no Macuxi ERP (para o FDV consultar/sincronizar). */
export function registrarRotasIdentidadesHubErp(
  app: FastifyInstance,
  deps: { banco: Banco; segredoHmac: string | null },
): void {
  const exigirHmac = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (!deps.segredoHmac || deps.segredoHmac.trim().length < 16) {
      void reply.status(503).send({ codigo: 'HUB_IDENTIDADE_INDISPONIVEL', mensagem: 'Chave HMAC de identidades não configurada.' });
      return false;
    }
    const corpoUtf8 = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    const ok = verificarRequisicaoIdentidadeHmac({
      segredo: deps.segredoHmac,
      timestampCabecalho: req.headers[CABECALHOS_IDENTIDADE_HMAC.timestamp] as string | undefined,
      assinaturaCabecalho: req.headers[CABECALHOS_IDENTIDADE_HMAC.assinatura] as string | undefined,
      corpoUtf8,
    });
    if (!ok) {
      void reply.status(401).send({ codigo: 'ASSINATURA_HMAC_INVALIDA', mensagem: 'Assinatura HMAC inválida ou expirada.' });
      return false;
    }
    return true;
  };

  const handlerConsultar = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!exigirHmac(req, reply)) return;
    const entrada = ConsultarIdentidadeEntrada.parse(req.body);
    const res = await deps.banco.semTenant(async (tx) => {
      const [r] = await tx.consultar<{ d: unknown }>(
        'SELECT plataforma.identidade_consultar_por_email($1) AS d',
        [entrada.email],
      );
      return r?.d ?? { encontrada: false };
    });
    return reply.header('cache-control', 'no-store').send(IdentidadeHubResposta.parse(res));
  };

  const handlerSincronizar = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!exigirHmac(req, reply)) return;
    const entrada = SincronizarIdentidadeEntrada.parse(req.body);

    if (entrada.acao === 'sincronizar') {
      if (!entrada.email) {
        return reply.status(400).send({ codigo: 'EMAIL_OBRIGATORIO', mensagem: 'Informe o e-mail para sincronizar.' });
      }
      const res = await deps.banco.semTenant(async (tx) => {
        const [r] = await tx.consultar<{ d: unknown }>(
          'SELECT plataforma.identidade_sincronizar_local($1, $2, $3, $4) AS d',
          [
            entrada.email,
            entrada.senha_hash_argon2id ?? null,
            entrada.ativa ?? null,
            entrada.nome ?? null,
          ],
        );
        return r?.d;
      });
      return reply.header('cache-control', 'no-store').send({ ok: true, resultado: res });
    }

    if (entrada.acao === 'liberar_acesso') {
      if (!entrada.email || !entrada.slug_subdominio || !entrada.nome || !entrada.senha_hash_argon2id) {
        return reply.status(400).send({
          codigo: 'DADOS_INCOMPLETOS',
          mensagem: 'Informe email, slug_subdominio, nome e senha_hash_argon2id para liberar acesso.',
        });
      }
      const res = await deps.banco.semTenant(async (tx) => {
        const [tenant] = await tx.consultar<{ id: string }>(
          `SELECT id FROM plataforma.tenant WHERE lower(slug_subdominio) = lower($1) AND deleted_at IS NULL LIMIT 1`,
          [entrada.slug_subdominio],
        );
        if (!tenant) {
          return { erro: 404 as const, mensagem: 'Empresa não encontrada no Macuxi ERP para este subdomínio.' };
        }
        const [r] = await tx.consultar<{ d: unknown }>(
          'SELECT plataforma.identidade_liberar_acesso($1::uuid, $2, $3, $4, $5, $6::uuid[], $7) AS d',
          [
            tenant.id,
            entrada.email,
            entrada.nome,
            entrada.perfil ?? 'operador',
            entrada.senha_hash_argon2id,
            [],
            req.id,
          ],
        );
        return { erro: null, dados: r?.d };
      });
      if (res.erro === 404) {
        return reply.status(404).send({ codigo: 'EMPRESA_NAO_ENCONTRADA', mensagem: res.mensagem });
      }
      return reply.header('cache-control', 'no-store').status(201).send({ ok: true, usuario: res.dados });
    }

    if (entrada.acao === 'listar_contas') {
      const dados = await deps.banco.semTenant(async (tx) => {
        const contas = await tx.consultar<Record<string, unknown>>(
          `SELECT u.id AS usuario_id, u.nome, u.email, u.tenant_id, t.nome AS empresa_nome, t.slug_subdominio,
                  u.ativo AS erp_ativo, u.perfil AS erp_perfil,
                  coalesce((
                    SELECT jsonb_agg(tm.modulo ORDER BY tm.modulo)
                      FROM plataforma.tenant_modulo tm
                     WHERE tm.tenant_id = u.tenant_id AND tm.ativo AND tm.deleted_at IS NULL
                       AND (tm.valido_ate IS NULL OR tm.valido_ate > now())
                  ), '[]'::jsonb) AS erp_modulos,
                  u.ativo
             FROM plataforma.usuario u
             JOIN plataforma.tenant t ON t.id = u.tenant_id AND t.deleted_at IS NULL
            WHERE u.deleted_at IS NULL AND t.slug <> 'referencia'
            ORDER BY lower(t.nome), lower(u.nome)`,
        );
        const empresas = await tx.consultar<Record<string, unknown>>(
          `SELECT t.id, t.nome, t.slug_subdominio, t.situacao,
                  coalesce((
                    SELECT jsonb_agg(tm.modulo ORDER BY tm.modulo)
                      FROM plataforma.tenant_modulo tm
                     WHERE tm.tenant_id = t.id AND tm.ativo AND tm.deleted_at IS NULL
                       AND (tm.valido_ate IS NULL OR tm.valido_ate > now())
                  ), '[]'::jsonb) AS modulos_erp
             FROM plataforma.tenant t
            WHERE t.deleted_at IS NULL AND t.slug <> 'referencia'
            ORDER BY lower(t.nome)`,
        );
        return { contas, empresas };
      });
      return reply.header('cache-control', 'no-store').send(dados);
    }

    return reply.status(400).send({ codigo: 'ACAO_NAO_SUPORTADA', mensagem: 'Ação não suportada.' });
  };

  for (const prefixo of ['/v1/identidades', '/integracao/v1/identidades']) {
    app.post(`${prefixo}/consultar`, { config: { apiRestPublica: true } }, handlerConsultar);
    app.post(`${prefixo}/sincronizar`, { config: { apiRestPublica: true } }, handlerSincronizar);
  }
}
