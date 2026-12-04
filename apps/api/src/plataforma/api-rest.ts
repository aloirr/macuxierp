/**
 * Portal `/config` da API REST Central (`/v1/plataforma/empresas/:id/integracoes/*`; T-0168 Fase 3C, ADR 0027 §§6, 7 e 9.2,
 * migração 0123; RF-INF-06..11, RN-INF-15..25, RN-CORE-42).
 *
 * - Consome exclusivamente as 12 funções `SECURITY DEFINER` de lista fechada da 0123 no papel `macuxierp_config`
 *   (respeitando a matriz `integracao × ver/editar/inativar`), sem alterar nem quebrar as rotas legadas de Hub FDV
 *   (`/empresas/:id/integracao-fdv/*`) nem `/empresas/:id/entrada/*`.
 * - Chaves novas nascem com prefixo `mk_live_` + 32 bytes base64url (51 chars), HMAC-SHA256 com `MACUXIERP_PEPPER_ENTRADA`
 *   e cópia cifrada AES-256-GCM (subchave HKDF `api.credencial.copia@v1`, AAD = `aadDoTenant(tenant)`). A chave em claro
 *   sai uma única vez (`cache-control: no-store`) na criação e na rotação, e na cópia autenticada com senha (`RN-CORE-42`).
 * - Segredos de webhook nascem com prefixo `whsec_` + 32 bytes base64url (49 chars), cifrados com AES-256-GCM (subchave
 *   HKDF `webhook.segredo@v1`, AAD = `aadDoTenant(tenant)`). Saem uma única vez (`cache-control: no-store`) na criação e
 *   na rotação com janela dupla de 24 h.
 * - O teste de webhook (`POST .../webhooks/:webhookId/testar`) valida a assinatura via `macuxierp_config` e enfileira
 *   `plataforma.webhook.teste@v1` em `plataforma.api_webhook_entrega` (`macuxierp_app`, RLS ativo) para despacho assinado
 *   HMAC pelo worker (`plataforma.worker_webhook_segredos`), preservando o isolamento de segredos da 0122.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  aadDoTenant,
  abrirChaveCopiada,
  CAMINHOS_API_REST_PLATAFORMA as C,
  cifrarCampo,
  ConfirmarInativacaoLoteApiRestResposta,
  ConsultarDlqWebhookApiRest,
  ConsultarWebhooksApiRest,
  CredenciaisApiRestResposta,
  CredencialApiRestCriada,
  CredencialApiRestResumo,
  CriarCredencialApiRestEntrada,
  CriarWebhookApiRestEntrada,
  definirPluginPlataforma,
  definirRotaPlataforma,
  derivarSubchave,
  DlqWebhookApiRestResposta,
  EditarCredencialApiRestEntrada,
  EditarWebhookApiRestEntrada,
  EntregaWebhookDlqResumo,
  ErroApi,
  erros,
  FINALIDADE_COPIA_API_REST,
  FINALIDADE_SEGREDO_WEBHOOK,
  PREFIXO_CHAVE_API_REST,
  PREFIXO_SEGREDO_WEBHOOK,
  prefixoChaveApiRest,
  TesteWebhookApiRestResposta,
  uuidDaRota,
  WebhookApiRestComSegredo,
  WebhookApiRestResumo,
  WebhooksApiRestResposta,
  type PluginPlataforma,
} from '@macuxierp/platform-sdk';
import { AuditoriaPg } from '@macuxierp/platform-sdk/pg';
import { hmacChaveEntrada } from '../autenticacao-maquina';

const VERSAO_CHAVE_MESTRA = 1;
const NO_STORE = Object.freeze({ 'cache-control': 'no-store' });

function gerarChaveApiRest(): string {
  return `${PREFIXO_CHAVE_API_REST}${randomBytes(32).toString('base64url')}`;
}

function gerarSegredoWebhook(): string {
  return `${PREFIXO_SEGREDO_WEBHOOK}${randomBytes(32).toString('base64url')}`;
}

/** Traduz SQLSTATEs específicos da migração 0123 em `ErroApi` com mensagens fixas (nunca ecoa texto do banco). */
function traduzirErroApiRestConfig(e: unknown): never {
  const err = e as { code?: unknown; detail?: unknown; constraint?: unknown } | null;
  const code = err?.code;
  const detail = typeof err?.detail === 'string' ? err.detail : undefined;
  const constraint = typeof err?.constraint === 'string' ? err.constraint : undefined;

  if (code === '23505') {
    if (detail === 'conector_ativo_existente') {
      throw new ErroApi(
        409,
        'CONFLITO',
        'Já existe credencial ativa para este conector.',
        { conector_id: 'Já existe credencial ativa para este conector.' },
        { codigo: 'conector_ativo_existente' },
      );
    }
    if (detail === 'nome_em_uso' || constraint === 'api_credencial_tenant_nome_ativo_uq') {
      throw new ErroApi(
        409,
        'CONFLITO',
        'Já existe credencial ativa com este nome na empresa.',
        { nome: 'Já existe credencial ativa com este nome na empresa.' },
        { codigo: 'nome_em_uso' },
      );
    }
  }

  if (code === '23514') {
    if (detail === 'conector_em_uso') {
      throw new ErroApi(
        409,
        'CONFLITO',
        'Este código de conector já é usado por outra empresa.',
        { conector_id: 'Este código de conector já é usado por outra empresa.' },
        { codigo: 'conector_em_uso' },
      );
    }
    if (detail === 'entrega_fora_de_dlq') {
      throw new ErroApi(
        409,
        'CONFLITO',
        'Esta entrega não está em DLQ.',
        undefined,
        { codigo: 'entrega_fora_de_dlq' },
      );
    }
    if (detail === 'lote_nao_aguardando_confirmacao') {
      throw new ErroApi(
        412,
        'PRECONDICAO_FALHOU',
        'Este lote não está aguardando confirmação de inativação.',
        undefined,
        { codigo: 'lote_nao_aguardando_confirmacao' },
      );
    }
    if (detail === 'confirmacao_expirada') {
      throw new ErroApi(
        412,
        'PRECONDICAO_FALHOU',
        'O prazo de confirmação de inativação expirou.',
        undefined,
        { codigo: 'confirmacao_expirada' },
      );
    }
  }

  throw e;
}

export interface DependenciasPlataformaApiRest {
  /** `MACUXIERP_PEPPER_ENTRADA`: sem ele, criar/rotacionar chave responde `503 INDISPONIVEL`. */
  pepper: Buffer | null;
  /** `MACUXIERP_CHAVE_INTEGRACAO`: subchaves `api.credencial.copia@v1` e `webhook.segredo@v1`. Nunca vai a log. */
  chaveIntegracao?: Buffer | null;
}

export function criarPluginPlataformaApiRest(d: DependenciasPlataformaApiRest): PluginPlataforma {
  const chaveIntegracao = d.chaveIntegracao ?? null;
  const subchaveCopia = chaveIntegracao ? derivarSubchave(chaveIntegracao, FINALIDADE_COPIA_API_REST) : null;
  const subchaveWebhook = chaveIntegracao ? derivarSubchave(chaveIntegracao, FINALIDADE_SEGREDO_WEBHOOK) : null;

  return definirPluginPlataforma([
    // 1. Listar credenciais da empresa + webhooks associados (integracao × ver)
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.credenciais,
      acao: 'plataforma.api.integracao.ver',
      async executar(c, { params }) {
        const tenant = uuidDaRota(params);
        const [credLinha] = await c.tx.consultar<{ r: { itens: unknown[] } }>(
          'SELECT plataforma.config_api_credencial_listar($1::uuid) AS r',
          [tenant],
        );
        const [whLinha] = await c.tx.consultar<{ r: { itens: unknown[] } }>(
          'SELECT plataforma.config_api_webhook_listar($1::uuid, NULL) AS r',
          [tenant],
        );
        const webhooks = WebhooksApiRestResposta.parse(whLinha!.r).itens;
        const webhooksPorCredencial = new Map<string, WebhookApiRestResumo[]>();
        for (const w of webhooks) {
          const lista = webhooksPorCredencial.get(w.credencial_id);
          if (lista) lista.push(w);
          else webhooksPorCredencial.set(w.credencial_id, [w]);
        }
        const credenciais = (credLinha!.r.itens ?? []).map((item) => {
          const cred = CredencialApiRestResumo.parse(item);
          return { ...cred, webhooks: webhooksPorCredencial.get(cred.id) ?? [] };
        });
        return { corpo: CredenciaisApiRestResposta.parse({ itens: credenciais }) };
      },
    }),

    // 2. Criar credencial (mk_live_, HMAC-SHA256, chave_cifrada com HKDF api.credencial.copia@v1; chave sai 1 vez)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.credenciais,
      acao: 'plataforma.api.credencial.criar',
      corpo: CriarCredencialApiRestEntrada,
      async executar(c, { params, corpo }) {
        const tenant = uuidDaRota(params);
        if (!d.pepper) throw erros.indisponivel('API REST');
        const chave = gerarChaveApiRest();
        const hmac = Buffer.from(hmacChaveEntrada(d.pepper, chave), 'hex');
        const prefixo = prefixoChaveApiRest(chave);
        const cifrado = subchaveCopia
          ? cifrarCampo({ chave: subchaveCopia, tenantId: aadDoTenant(tenant), claro: chave })
          : null;
        try {
          const [linha] = await c.tx.consultar<{ r: Record<string, unknown> }>(
            'SELECT plataforma.config_api_credencial_criar($1::uuid, $2, $3, $4::bytea, $5, $6::bytea, $7::integer, $8::text[], $9) AS r',
            [tenant, corpo.conector_id, corpo.nome, hmac, prefixo, cifrado, cifrado ? VERSAO_CHAVE_MESTRA : null, corpo.escopos, c.request_id],
          );
          return {
            status: 201,
            cabecalhos: NO_STORE,
            corpo: CredencialApiRestCriada.parse({ ...linha!.r, chave }),
          };
        } catch (e) {
          traduzirErroApiRestConfig(e);
        }
      },
    }),

    // 3. Editar credencial (nome e/ou escopos)
    definirRotaPlataforma({
      metodo: 'PATCH',
      caminho: C.credencial,
      acao: 'plataforma.api.credencial.editar',
      corpo: EditarCredencialApiRestEntrada,
      async executar(c, { params, corpo }) {
        const tenant = uuidDaRota(params);
        const credencialId = uuidDaRota(params, 'credencialId');
        try {
          const [linha] = await c.tx.consultar<{ r: unknown }>(
            'SELECT plataforma.config_api_credencial_editar($1::uuid, $2::uuid, $3, $4::text[], $5) AS r',
            [tenant, credencialId, corpo.nome ?? null, corpo.escopos ?? null, c.request_id],
          );
          return { corpo: CredencialApiRestResumo.parse(linha!.r) };
        } catch (e) {
          traduzirErroApiRestConfig(e);
        }
      },
    }),

    // 4. Rotacionar chave da credencial ativa (devolve nova chave mk_live_ uma única vez, no-store)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.credencialRotacionar,
      acao: 'plataforma.api.credencial.rotacionar',
      async executar(c, { params }) {
        const tenant = uuidDaRota(params);
        const credencialId = uuidDaRota(params, 'credencialId');
        if (!d.pepper) throw erros.indisponivel('API REST');
        const chave = gerarChaveApiRest();
        const hmac = Buffer.from(hmacChaveEntrada(d.pepper, chave), 'hex');
        const prefixo = prefixoChaveApiRest(chave);
        const cifrado = subchaveCopia
          ? cifrarCampo({ chave: subchaveCopia, tenantId: aadDoTenant(tenant), claro: chave })
          : null;
        try {
          const [linha] = await c.tx.consultar<{ r: Record<string, unknown> }>(
            'SELECT plataforma.config_api_credencial_rotacionar($1::uuid, $2::uuid, $3::bytea, $4, $5::bytea, $6::integer, $7) AS r',
            [tenant, credencialId, hmac, prefixo, cifrado, cifrado ? VERSAO_CHAVE_MESTRA : null, c.request_id],
          );
          return {
            status: 200,
            cabecalhos: NO_STORE,
            corpo: CredencialApiRestCriada.parse({ ...linha!.r, chave }),
          };
        } catch (e) {
          traduzirErroApiRestConfig(e);
        }
      },
    }),

    // 5. Revogar credencial ativa imediatamente (integracao × inativar)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.credencialRevogar,
      acao: 'plataforma.api.credencial.revogar',
      async executar(c, { params }) {
        const tenant = uuidDaRota(params);
        const credencialId = uuidDaRota(params, 'credencialId');
        try {
          const [linha] = await c.tx.consultar<{ r: unknown }>(
            'SELECT plataforma.config_api_credencial_revogar($1::uuid, $2::uuid, $3) AS r',
            [tenant, credencialId, c.request_id],
          );
          return { corpo: CredencialApiRestResumo.parse(linha!.r) };
        } catch (e) {
          traduzirErroApiRestConfig(e);
        }
      },
    }),

    // 6. Copiar chave ativa (confirmarSenha: true, HKDF api.credencial.copia@v1, 422 RN-CORE-42 sem cifrado)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.credencialCopiar,
      acao: 'plataforma.api.credencial.copiar',
      confirmarSenha: true,
      async executar(c, { params }) {
        const tenant = uuidDaRota(params);
        const credencialId = uuidDaRota(params, 'credencialId');
        if (!chaveIntegracao) throw erros.indisponivel('Copiar chave');
        const [linha] = await c.tx.consultar<{
          credencial_id: string;
          conector_id: string;
          chave_cifrada: Uint8Array | null;
          chave_mestra_versao: number | null;
        }>(
          'SELECT credencial_id, conector_id, chave_cifrada, chave_mestra_versao FROM plataforma.config_api_credencial_copiar($1::uuid, $2::uuid, $3)',
          [tenant, credencialId, c.request_id],
        );
        return {
          corpo: abrirChaveCopiada({
            chave: chaveIntegracao,
            finalidade: FINALIDADE_COPIA_API_REST,
            tenantId: tenant,
            linha: linha ? { chave_cifrada: linha.chave_cifrada, chave_mestra_versao: linha.chave_mestra_versao ?? 0 } : undefined,
            versao: VERSAO_CHAVE_MESTRA,
            ctx: c,
          }),
        };
      },
    }),

    // 7. Listar webhooks da empresa (opcionalmente filtrados por credencial_id; integracao × ver)
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.webhooks,
      acao: 'plataforma.api.integracao.ver',
      consulta: ConsultarWebhooksApiRest,
      async executar(c, { params, consulta }) {
        const tenant = uuidDaRota(params);
        const [linha] = await c.tx.consultar<{ r: unknown }>(
          'SELECT plataforma.config_api_webhook_listar($1::uuid, $2::uuid) AS r',
          [tenant, consulta.credencial_id ?? null],
        );
        return { corpo: WebhooksApiRestResposta.parse(linha!.r) };
      },
    }),

    // 8. Criar webhook (gera segredo whsec_ cifrado com HKDF webhook.segredo@v1; devolve segredo 1 vez, no-store)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.webhooks,
      acao: 'plataforma.api.webhook.criar',
      corpo: CriarWebhookApiRestEntrada,
      async executar(c, { params, corpo }) {
        const tenant = uuidDaRota(params);
        if (!subchaveWebhook) throw erros.indisponivel('Webhooks da API REST');
        const segredo = gerarSegredoWebhook();
        const segredoCifrado = cifrarCampo({ chave: subchaveWebhook, tenantId: aadDoTenant(tenant), claro: segredo });
        try {
          const [linha] = await c.tx.consultar<{ r: Record<string, unknown> }>(
            'SELECT plataforma.config_api_webhook_salvar($1::uuid, NULL, $2::uuid, $3, $4::text[], $5, $6::bytea, $7::integer, $8) AS r',
            [tenant, corpo.credencial_id, corpo.url, corpo.eventos, corpo.ativo ?? true, segredoCifrado, VERSAO_CHAVE_MESTRA, c.request_id],
          );
          return {
            status: 201,
            cabecalhos: NO_STORE,
            corpo: WebhookApiRestComSegredo.parse({ ...linha!.r, segredo }),
          };
        } catch (e) {
          traduzirErroApiRestConfig(e);
        }
      },
    }),

    // 9. Editar webhook existente (sem trocar segredo)
    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: C.webhook,
      acao: 'plataforma.api.webhook.editar',
      corpo: EditarWebhookApiRestEntrada,
      async executar(c, { params, corpo }) {
        const tenant = uuidDaRota(params);
        const webhookId = uuidDaRota(params, 'webhookId');
        try {
          const [linha] = await c.tx.consultar<{ r: unknown }>(
            'SELECT plataforma.config_api_webhook_salvar($1::uuid, $2::uuid, $3::uuid, $4, $5::text[], $6, NULL, NULL, $7) AS r',
            [tenant, webhookId, corpo.credencial_id ?? null, corpo.url, corpo.eventos, corpo.ativo, c.request_id],
          );
          return { corpo: WebhookApiRestResumo.parse(linha!.r) };
        } catch (e) {
          traduzirErroApiRestConfig(e);
        }
      },
    }),

    // 10. Rotacionar segredo do webhook com janela dupla de 24 h (devolve novo segredo whsec_ 1 vez, no-store)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.webhookRotacionarSegredo,
      acao: 'plataforma.api.webhook.rotacionar_segredo',
      async executar(c, { params }) {
        const tenant = uuidDaRota(params);
        const webhookId = uuidDaRota(params, 'webhookId');
        if (!subchaveWebhook) throw erros.indisponivel('Webhooks da API REST');
        const segredo = gerarSegredoWebhook();
        const segredoCifrado = cifrarCampo({ chave: subchaveWebhook, tenantId: aadDoTenant(tenant), claro: segredo });
        try {
          const [linha] = await c.tx.consultar<{ r: Record<string, unknown> }>(
            'SELECT plataforma.config_api_webhook_rotacionar_segredo($1::uuid, $2::uuid, $3::bytea, $4::integer, $5) AS r',
            [tenant, webhookId, segredoCifrado, VERSAO_CHAVE_MESTRA, c.request_id],
          );
          return {
            status: 200,
            cabecalhos: NO_STORE,
            corpo: WebhookApiRestComSegredo.parse({ ...linha!.r, segredo }),
          };
        } catch (e) {
          traduzirErroApiRestConfig(e);
        }
      },
    }),

    // 11. Testar webhook: valida via macuxierp_config e enfileira `plataforma.webhook.teste@v1` para o worker assinar e enviar
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.webhookTestar,
      acao: 'plataforma.api.webhook.testar',
      transacoes: 'por_etapa',
      async executar(c, { params }) {
        const tenant = uuidDaRota(params);
        const webhookId = uuidDaRota(params, 'webhookId');
        const alvo = await c.comPlataforma(async (tx) => {
          const [whLinha] = await tx.consultar<{ r: unknown }>(
            'SELECT plataforma.config_api_webhook_listar($1::uuid, NULL) AS r',
            [tenant],
          );
          const webhook = WebhooksApiRestResposta.parse(whLinha!.r).itens.find((w) => w.id === webhookId);
          if (!webhook) throw erros.naoEncontrado('Webhook');
          if (!webhook.ativo) {
            throw new ErroApi(422, 'REGRA_PLATAFORMA', 'Ative o webhook antes de enviar um teste.', undefined, { codigo: 'webhook_inativo' });
          }
          if (webhook.pausado_em !== null) {
            throw new ErroApi(
              422,
              'REGRA_PLATAFORMA',
              'Reative o webhook ou reprocesse a DLQ antes de enviar um teste.',
              undefined,
              { codigo: 'webhook_pausado' },
            );
          }
          const [credLinha] = await tx.consultar<{ r: { itens: unknown[] } }>(
            'SELECT plataforma.config_api_credencial_listar($1::uuid) AS r',
            [tenant],
          );
          const cred = (credLinha!.r.itens ?? [])
            .map((item) => CredencialApiRestResumo.parse(item))
            .find((x) => x.id === webhook.credencial_id);
          if (!cred?.ativo) {
            throw new ErroApi(
              422,
              'REGRA_PLATAFORMA',
              'A credencial vinculada ao webhook precisa estar ativa.',
              undefined,
              { codigo: 'credencial_inativa' },
            );
          }
          return { webhookId: webhook.id, conectorId: cred.conector_id };
        });

        const eventoId = randomUUID();
        const enviadoEm = c.agora.toISOString();
        const entregaId = await c.comTenant(tenant, async (tx) => {
          const [empresa] = await tx.consultar<{ situacao: string; deleted_at: Date | string | null }>(
            'SELECT situacao, deleted_at FROM plataforma.tenant WHERE id = plataforma.tenant_atual()',
          );
          if (!empresa || empresa.deleted_at !== null || empresa.situacao !== 'ativo') {
            throw new ErroApi(422, 'RN-CORE-02', 'A empresa precisa estar ativa.', undefined, { codigo: 'empresa_inativa' });
          }
          const [inserida] = await tx.consultar<{ id: string }>(
            `INSERT INTO plataforma.api_webhook_entrega (
               tenant_id, webhook_id, evento_id, evento_nome, payload, estado, proxima_tentativa_em
             ) VALUES (
               plataforma.tenant_atual(), $1::uuid, $2::uuid, 'plataforma.webhook.teste@v1', $3::jsonb, 'pendente', $4
             )
             RETURNING id`,
            [alvo.webhookId, eventoId, JSON.stringify({ teste: true, conector_id: alvo.conectorId, enviado_em: enviadoEm }), c.agora],
          );
          const idGerado = inserida!.id;
          await new AuditoriaPg().inserir(tx, {
            tenant_id: tenant,
            usuario_id: null,
            acao: 'plataforma.api.webhook.testar',
            entidade: 'api_webhook',
            entidade_id: alvo.webhookId,
            antes: null,
            depois: {
              entrega_id: idGerado,
              evento_id: eventoId,
              evento: 'plataforma.webhook.teste@v1',
              conector_id: alvo.conectorId,
              superadmin_id: c.sessao.superadmin_id,
            },
            request_id: c.request_id,
            ocorrido_em: c.agora,
          });
          return idGerado;
        });

        return {
          status: 202,
          corpo: TesteWebhookApiRestResposta.parse({
            enfileirado: true,
            entrega_id: entregaId,
            webhook_id: alvo.webhookId,
            evento_id: eventoId,
            evento: 'plataforma.webhook.teste@v1',
            enviado_em: enviadoEm,
          }),
        };
      },
    }),

    // 12. Listar DLQ de webhooks (sem payload, LGPD; integracao × ver)
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.webhookDlq,
      acao: 'plataforma.api.integracao.ver',
      consulta: ConsultarDlqWebhookApiRest,
      async executar(c, { params, consulta }) {
        const tenant = uuidDaRota(params);
        const [linha] = await c.tx.consultar<{ r: unknown }>(
          'SELECT plataforma.config_api_webhook_dlq_listar($1::uuid, $2::uuid, $3::integer) AS r',
          [tenant, consulta.webhook_id ?? null, consulta.limite ?? 50],
        );
        return { corpo: DlqWebhookApiRestResposta.parse(linha!.r) };
      },
    }),

    // 13. Reprocessar entrega em DLQ (e despausar webhook se pausado pelo circuit breaker)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.webhookDlqReprocessar,
      acao: 'plataforma.api.webhook.dlq_reprocessar',
      async executar(c, { params }) {
        const tenant = uuidDaRota(params);
        const entregaId = uuidDaRota(params, 'entregaId');
        try {
          const [linha] = await c.tx.consultar<{ r: unknown }>(
            'SELECT plataforma.config_api_webhook_dlq_reprocessar($1::uuid, $2::uuid, $3) AS r',
            [tenant, entregaId, c.request_id],
          );
          return { corpo: EntregaWebhookDlqResumo.parse(linha!.r) };
        } catch (e) {
          traduzirErroApiRestConfig(e);
        }
      },
    }),

    // 14. Confirmar inativação de carga completa acima de 30% (RN-INF-22)
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.loteConfirmarInativacao,
      acao: 'plataforma.api.lote.confirmar_inativacao',
      async executar(c, { params }) {
        const tenant = uuidDaRota(params);
        const loteId = uuidDaRota(params, 'loteId');
        try {
          const [linha] = await c.tx.consultar<{ r: unknown }>(
            'SELECT plataforma.config_api_lote_confirmar_inativacao($1::uuid, $2::uuid, $3) AS r',
            [tenant, loteId, c.request_id],
          );
          return { corpo: ConfirmarInativacaoLoteApiRestResposta.parse(linha!.r) };
        } catch (e) {
          traduzirErroApiRestConfig(e);
        }
      },
    }),
  ]);
}
