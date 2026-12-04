'use server';
/**
 * Server Actions da nova tela `Plataforma › Integração` (API REST v1 e Webhooks — T-0168 Fase 4).
 *
 * Toda chamada passa pela sessão de plataforma (`executarConfig`) e valida a entrada com os schemas
 * oficiais de `@macuxierp/platform-sdk/portal-api-rest`. Chaves (`mk_live_...`) e segredos (`whsec_...`)
 * existem apenas na memória desta resposta (nunca logados nem persistidos em cache).
 */
import { PADRAO_UUID, type ChaveIntegracaoCopiada } from '@macuxierp/platform-sdk';
import {
  CriarCredencialApiRestEntrada,
  CriarWebhookApiRestEntrada,
  EditarCredencialApiRestEntrada,
  EditarWebhookApiRestEntrada,
  type CredenciaisApiRestResposta,
  type CredencialApiRestCriada,
  type CredencialApiRestResumo,
  type DlqWebhookApiRestResposta,
  type EntregaWebhookDlqResumo,
  type TesteWebhookApiRestResposta,
  type WebhookApiRestComSegredo,
  type WebhookApiRestResumo,
  type WebhooksApiRestResposta,
} from '@macuxierp/platform-sdk/portal-api-rest';
import { revalidatePath } from 'next/cache';
import {
  copiarChaveApiRest,
  criarCredencialApiRest,
  criarWebhookApiRest,
  editarCredencialApiRest,
  editarWebhookApiRest,
  listarCredenciaisApiRest,
  listarDlqWebhookApiRest,
  listarWebhooksApiRest,
  reprocessarDlqWebhookApiRest,
  revogarCredencialApiRest,
  rotacionarCredencialApiRest,
  rotacionarSegredoWebhookApiRest,
  testarWebhookApiRest,
} from '@/lib/config/api-rest-api';
import { ERRO_SENHA_VAZIA } from '@/lib/config/copiar-chave-textos';
import { executarConfig, falha, type Resultado } from '@/lib/config/executar';

const atualizar = (empresaId: string) => {
  revalidatePath('/plataforma/integracoes');
  revalidatePath(`/plataforma/empresas/${empresaId}`);
};

function validarUuid(valor: string, rotulo: string): Resultado<never> | null {
  return PADRAO_UUID.test(valor) ? null : falha(`${rotulo} inválido.`);
}

export async function lerCredenciaisApiRestAcao(empresaId: string): Promise<Resultado<CredenciaisApiRestResposta>> {
  return executarConfig('api_rest', (t) => listarCredenciaisApiRest(t, empresaId));
}

export async function criarCredencialApiRestAcao(
  empresaId: string,
  entrada: { nome: string; conector_id: string; escopos: string[] },
): Promise<Resultado<CredencialApiRestCriada>> {
  const parsed = CriarCredencialApiRestEntrada.safeParse({
    nome: entrada.nome.trim(),
    conector_id: entrada.conector_id.trim(),
    escopos: entrada.escopos,
  });
  if (!parsed.success) {
    const campos: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const k = String(issue.path[0] ?? 'geral');
      if (!campos[k]) campos[k] = issue.message;
    }
    return falha('', campos);
  }
  const r = await executarConfig('api_rest', (t) => criarCredencialApiRest(t, empresaId, parsed.data));
  if (r.ok) atualizar(empresaId);
  return r;
}

export async function editarCredencialApiRestAcao(
  empresaId: string,
  credencialId: string,
  entrada: { nome?: string; escopos?: string[] },
): Promise<Resultado<CredencialApiRestResumo>> {
  const errUuid = validarUuid(credencialId, 'Identificador da credencial');
  if (errUuid) return errUuid;
  const parsed = EditarCredencialApiRestEntrada.safeParse({
    ...(entrada.nome !== undefined ? { nome: entrada.nome.trim() } : {}),
    ...(entrada.escopos !== undefined ? { escopos: entrada.escopos } : {}),
  });
  if (!parsed.success) {
    const campos: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const k = String(issue.path[0] ?? 'geral');
      if (!campos[k]) campos[k] = issue.message;
    }
    return falha('', campos);
  }
  const r = await executarConfig('api_rest', (t) => editarCredencialApiRest(t, empresaId, credencialId, parsed.data));
  if (r.ok) atualizar(empresaId);
  return r;
}

export async function rotacionarCredencialApiRestAcao(
  empresaId: string,
  credencialId: string,
): Promise<Resultado<CredencialApiRestCriada>> {
  const errUuid = validarUuid(credencialId, 'Identificador da credencial');
  if (errUuid) return errUuid;
  const r = await executarConfig('api_rest', (t) => rotacionarCredencialApiRest(t, empresaId, credencialId));
  if (r.ok) atualizar(empresaId);
  return r;
}

export async function revogarCredencialApiRestAcao(
  empresaId: string,
  credencialId: string,
): Promise<Resultado<CredencialApiRestResumo>> {
  const errUuid = validarUuid(credencialId, 'Identificador da credencial');
  if (errUuid) return errUuid;
  const r = await executarConfig('api_rest', (t) => revogarCredencialApiRest(t, empresaId, credencialId));
  if (r.ok) atualizar(empresaId);
  return r;
}

/** Cópia autenticada com senha (RN-CORE-42, `confirmarSenha: true`): sem `revalidatePath` e sem log. */
export async function copiarChaveApiRestAcao(
  empresaId: string,
  credencialId: string,
  senha: string,
): Promise<Resultado<ChaveIntegracaoCopiada>> {
  if (senha === '') return falha('', { senha: ERRO_SENHA_VAZIA });
  const errUuid = validarUuid(credencialId, 'Identificador da credencial');
  if (errUuid) return errUuid;
  return executarConfig('copiar_chave', (t) => copiarChaveApiRest(t, empresaId, credencialId, senha));
}

export async function listarWebhooksApiRestAcao(
  empresaId: string,
  credencialId?: string,
): Promise<Resultado<WebhooksApiRestResposta>> {
  if (credencialId) {
    const errUuid = validarUuid(credencialId, 'Identificador da credencial');
    if (errUuid) return errUuid;
  }
  return executarConfig('api_rest', (t) => listarWebhooksApiRest(t, empresaId, credencialId));
}

export async function criarWebhookApiRestAcao(
  empresaId: string,
  entrada: { credencial_id: string; url: string; eventos: string[]; ativo?: boolean },
): Promise<Resultado<WebhookApiRestComSegredo>> {
  const parsed = CriarWebhookApiRestEntrada.safeParse({
    credencial_id: entrada.credencial_id,
    url: entrada.url.trim(),
    eventos: entrada.eventos,
    ...(entrada.ativo !== undefined ? { ativo: entrada.ativo } : {}),
  });
  if (!parsed.success) {
    const campos: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const k = String(issue.path[0] ?? 'geral');
      if (!campos[k]) campos[k] = issue.message;
    }
    return falha('', campos);
  }
  const r = await executarConfig('api_rest', (t) => criarWebhookApiRest(t, empresaId, parsed.data));
  if (r.ok) atualizar(empresaId);
  return r;
}

export async function editarWebhookApiRestAcao(
  empresaId: string,
  webhookId: string,
  entrada: { credencial_id?: string; url: string; eventos: string[]; ativo: boolean },
): Promise<Resultado<WebhookApiRestResumo>> {
  const errUuid = validarUuid(webhookId, 'Identificador do webhook');
  if (errUuid) return errUuid;
  const parsed = EditarWebhookApiRestEntrada.safeParse({
    ...(entrada.credencial_id ? { credencial_id: entrada.credencial_id } : {}),
    url: entrada.url.trim(),
    eventos: entrada.eventos,
    ativo: entrada.ativo,
  });
  if (!parsed.success) {
    const campos: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const k = String(issue.path[0] ?? 'geral');
      if (!campos[k]) campos[k] = issue.message;
    }
    return falha('', campos);
  }
  const r = await executarConfig('api_rest', (t) => editarWebhookApiRest(t, empresaId, webhookId, parsed.data));
  if (r.ok) atualizar(empresaId);
  return r;
}

export async function rotacionarSegredoWebhookApiRestAcao(
  empresaId: string,
  webhookId: string,
): Promise<Resultado<WebhookApiRestComSegredo>> {
  const errUuid = validarUuid(webhookId, 'Identificador do webhook');
  if (errUuid) return errUuid;
  const r = await executarConfig('api_rest', (t) => rotacionarSegredoWebhookApiRest(t, empresaId, webhookId));
  if (r.ok) atualizar(empresaId);
  return r;
}

export async function testarWebhookApiRestAcao(
  empresaId: string,
  webhookId: string,
): Promise<Resultado<TesteWebhookApiRestResposta>> {
  const errUuid = validarUuid(webhookId, 'Identificador do webhook');
  if (errUuid) return errUuid;
  return executarConfig('api_rest', (t) => testarWebhookApiRest(t, empresaId, webhookId));
}

export async function listarDlqWebhookApiRestAcao(
  empresaId: string,
  opcoes: { webhookId?: string; limite?: number } = {},
): Promise<Resultado<DlqWebhookApiRestResposta>> {
  if (opcoes.webhookId) {
    const errUuid = validarUuid(opcoes.webhookId, 'Identificador do webhook');
    if (errUuid) return errUuid;
  }
  return executarConfig('api_rest', (t) => listarDlqWebhookApiRest(t, empresaId, opcoes));
}

export async function reprocessarDlqWebhookApiRestAcao(
  empresaId: string,
  entregaId: string,
): Promise<Resultado<EntregaWebhookDlqResumo>> {
  const errUuid = validarUuid(entregaId, 'Identificador da entrega');
  if (errUuid) return errUuid;
  const r = await executarConfig('api_rest', (t) => reprocessarDlqWebhookApiRest(t, empresaId, entregaId));
  if (r.ok) atualizar(empresaId);
  return r;
}
