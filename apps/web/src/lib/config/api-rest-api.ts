/**
 * Cliente HTTP servidor das rotas `/v1/plataforma/empresas/:id/integracoes/*` (T-0168 Fase 4, ADR 0027 §§6, 7 e 9.2).
 *
 * Só roda no servidor (Server Components e Server Actions): o token de sessão nunca chega ao navegador.
 * Chaves geradas (`mk_live_...`) e segredos de webhook (`whsec_...`) retornam apenas na resposta da ação (sem cache nem log).
 */
import { ChaveIntegracaoCopiada, PADRAO_UUID } from '@macuxierp/platform-sdk';
import {
  CAMINHOS_API_REST_PLATAFORMA as C,
  CredenciaisApiRestResposta,
  CredencialApiRestCriada,
  CredencialApiRestResumo,
  DlqWebhookApiRestResposta,
  EntregaWebhookDlqResumo,
  TesteWebhookApiRestResposta,
  WebhookApiRestComSegredo,
  WebhookApiRestResumo,
  WebhooksApiRestResposta,
  type CriarCredencialApiRestEntrada,
  type CriarWebhookApiRestEntrada,
  type EditarCredencialApiRestEntrada,
  type EditarWebhookApiRestEntrada,
} from '@macuxierp/platform-sdk/portal-api-rest';
import { chamar, idEmpresa, validado } from './api';
import { ErroPlataforma } from './erros';

function uuidParam(valor: string): string {
  if (!PADRAO_UUID.test(valor)) throw new ErroPlataforma(400, 'VALIDACAO');
  return valor;
}

const rotaEmpresa = (modelo: string, empresaId: string) => modelo.replace(':id', idEmpresa(empresaId));

/** `GET /v1/plataforma/empresas/:id/integracoes/credenciais` */
export async function listarCredenciaisApiRest(token: string, empresaId: string): Promise<CredenciaisApiRestResposta> {
  return validado(await chamar('GET', rotaEmpresa(C.credenciais, empresaId), { token }), CredenciaisApiRestResposta);
}

/** `POST /v1/plataforma/empresas/:id/integracoes/credenciais` (201, chave `mk_live_` exibida uma única vez) */
export async function criarCredencialApiRest(
  token: string,
  empresaId: string,
  corpo: CriarCredencialApiRestEntrada,
): Promise<CredencialApiRestCriada> {
  return validado(await chamar('POST', rotaEmpresa(C.credenciais, empresaId), { token, corpo }), CredencialApiRestCriada);
}

/** `PATCH /v1/plataforma/empresas/:id/integracoes/credenciais/:credencialId` */
export async function editarCredencialApiRest(
  token: string,
  empresaId: string,
  credencialId: string,
  corpo: EditarCredencialApiRestEntrada,
): Promise<CredencialApiRestResumo> {
  const caminho = rotaEmpresa(C.credencial, empresaId).replace(':credencialId', uuidParam(credencialId));
  return validado(await chamar('PATCH', caminho, { token, corpo }), CredencialApiRestResumo);
}

/** `POST /v1/plataforma/empresas/:id/integracoes/credenciais/:credencialId/rotacionar` (nova chave `mk_live_` uma única vez) */
export async function rotacionarCredencialApiRest(
  token: string,
  empresaId: string,
  credencialId: string,
): Promise<CredencialApiRestCriada> {
  const caminho = rotaEmpresa(C.credencialRotacionar, empresaId).replace(':credencialId', uuidParam(credencialId));
  return validado(await chamar('POST', caminho, { token }), CredencialApiRestCriada);
}

/** `POST /v1/plataforma/empresas/:id/integracoes/credenciais/:credencialId/revogar` */
export async function revogarCredencialApiRest(
  token: string,
  empresaId: string,
  credencialId: string,
): Promise<CredencialApiRestResumo> {
  const caminho = rotaEmpresa(C.credencialRevogar, empresaId).replace(':credencialId', uuidParam(credencialId));
  return validado(await chamar('POST', caminho, { token }), CredencialApiRestResumo);
}

/** `POST /v1/plataforma/empresas/:id/integracoes/credenciais/:credencialId/copiar` (RN-CORE-42, `confirmarSenha: true`) */
export async function copiarChaveApiRest(
  token: string,
  empresaId: string,
  credencialId: string,
  senha: string,
): Promise<ChaveIntegracaoCopiada> {
  const caminho = rotaEmpresa(C.credencialCopiar, empresaId).replace(':credencialId', uuidParam(credencialId));
  const r = await chamar('POST', caminho, { token, corpo: { senha } });
  if (r.status === 429) {
    const espera = Number(r.headers.get('retry-after'));
    throw new ErroPlataforma(429, 'LIMITE', {}, Number.isFinite(espera) && espera > 0 ? String(espera) : '');
  }
  return validado(r, ChaveIntegracaoCopiada);
}

/** `GET /v1/plataforma/empresas/:id/integracoes/webhooks?credencial_id=` */
export async function listarWebhooksApiRest(
  token: string,
  empresaId: string,
  credencialId?: string,
): Promise<WebhooksApiRestResposta> {
  const base = rotaEmpresa(C.webhooks, empresaId);
  const qs = credencialId ? `?credencial_id=${encodeURIComponent(uuidParam(credencialId))}` : '';
  return validado(await chamar('GET', `${base}${qs}`, { token }), WebhooksApiRestResposta);
}

/** `POST /v1/plataforma/empresas/:id/integracoes/webhooks` (201, segredo `whsec_` exibido uma única vez) */
export async function criarWebhookApiRest(
  token: string,
  empresaId: string,
  corpo: CriarWebhookApiRestEntrada,
): Promise<WebhookApiRestComSegredo> {
  return validado(await chamar('POST', rotaEmpresa(C.webhooks, empresaId), { token, corpo }), WebhookApiRestComSegredo);
}

/** `PUT /v1/plataforma/empresas/:id/integracoes/webhooks/:webhookId` */
export async function editarWebhookApiRest(
  token: string,
  empresaId: string,
  webhookId: string,
  corpo: EditarWebhookApiRestEntrada,
): Promise<WebhookApiRestResumo> {
  const caminho = rotaEmpresa(C.webhook, empresaId).replace(':webhookId', uuidParam(webhookId));
  return validado(await chamar('PUT', caminho, { token, corpo }), WebhookApiRestResumo);
}

/** `POST /v1/plataforma/empresas/:id/integracoes/webhooks/:webhookId/rotacionar-segredo` (novo segredo `whsec_`, janela 24 h) */
export async function rotacionarSegredoWebhookApiRest(
  token: string,
  empresaId: string,
  webhookId: string,
): Promise<WebhookApiRestComSegredo> {
  const caminho = rotaEmpresa(C.webhookRotacionarSegredo, empresaId).replace(':webhookId', uuidParam(webhookId));
  return validado(await chamar('POST', caminho, { token }), WebhookApiRestComSegredo);
}

/** `POST /v1/plataforma/empresas/:id/integracoes/webhooks/:webhookId/testar` (202 Accepted) */
export async function testarWebhookApiRest(
  token: string,
  empresaId: string,
  webhookId: string,
): Promise<TesteWebhookApiRestResposta> {
  const caminho = rotaEmpresa(C.webhookTestar, empresaId).replace(':webhookId', uuidParam(webhookId));
  return validado(await chamar('POST', caminho, { token }), TesteWebhookApiRestResposta);
}

/** `GET /v1/plataforma/empresas/:id/integracoes/webhooks/dlq?webhook_id=&limite=` */
export async function listarDlqWebhookApiRest(
  token: string,
  empresaId: string,
  opcoes: { webhookId?: string; limite?: number } = {},
): Promise<DlqWebhookApiRestResposta> {
  const base = rotaEmpresa(C.webhookDlq, empresaId);
  const qs = new URLSearchParams();
  if (opcoes.webhookId) qs.set('webhook_id', uuidParam(opcoes.webhookId));
  if (opcoes.limite !== undefined) qs.set('limite', String(opcoes.limite));
  const sufixo = qs.toString() ? `?${qs.toString()}` : '';
  return validado(await chamar('GET', `${base}${sufixo}`, { token }), DlqWebhookApiRestResposta);
}

/** `POST /v1/plataforma/empresas/:id/integracoes/webhooks/dlq/:entregaId/reprocessar` */
export async function reprocessarDlqWebhookApiRest(
  token: string,
  empresaId: string,
  entregaId: string,
): Promise<EntregaWebhookDlqResumo> {
  const caminho = rotaEmpresa(C.webhookDlqReprocessar, empresaId).replace(':entregaId', uuidParam(entregaId));
  return validado(await chamar('POST', caminho, { token }), EntregaWebhookDlqResumo);
}
