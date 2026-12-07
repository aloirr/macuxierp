/**
 * Plugin de plataforma `/v1/plataforma/email/*` — Frente E (`Plataforma › E-mail`, ADR 0029).
 *
 * Garantias de segurança:
 * - Exclusivo do perfil Master (`superadmin`): todas as 11 ações estão fora da matriz (`null`), bloqueando
 *   `administrador` e `consulta_equipe` com `403 PERFIL_SEM_PERMISSAO`; o PostgreSQL revalida via
 *   `plataforma.exigir_perfil_master()` (`MXS13`, migração 0131).
 * - Cofre cifrado: `api_key` e `webhook_secret` são cifrados com AES-256-GCM usando subchaves HKDF-SHA256 derivadas
 *   de `MACUXIERP_CHAVE_MAIL` (`mail.resend.api_key@v1` e `mail.resend.webhook_secret@v1`). Nenhum segredo retorna em
 *   HTTP nem entra em logs.
 * - Todas as respostas carregam `Cache-Control: no-store`.
 */
import { randomInt } from 'node:crypto';
import {
  AAD_MAIL_RESEND,
  AssinaturaPadraoMailEntrada,
  AtualizarCaixaMailEntrada,
  AtualizarContaMailEntrada,
  CAMINHOS_EMAIL_PLATAFORMA,
  cifrarCampo,
  CriarCaixaMailEntrada,
  CriarContaMailEntrada,
  CriarContaMailResposta,
  decifrarCampo,
  DefinirMembrosCaixaMailEntrada,
  definirPluginPlataforma,
  definirRotaPlataforma,
  derivarSubchave,
  ErroApi,
  FINALIDADE_MAIL_RESEND_API_KEY,
  FINALIDADE_MAIL_RESEND_WEBHOOK,
  gerarSenhaTemporaria,
  ListarEntregasMailConsulta,
  ListarEntregasMailResposta,
  mascararSegredoMail,
  PainelEmailPlataformaResposta,
  RedefinirSenhaMailEntrada,
  RedefinirSenhaMailResposta,
  SalvarConfigResendMailEntrada,
  SENHA_INICIAL_CONTA_MAIL,
  TestarConexaoResendResposta,
  uuidDaRota,
  type PluginPlataforma,
} from '@macuxierp/platform-sdk';
import { gerarHashSenha } from '../auth/senha';
import { noContrato } from './equipe';

const NO_STORE = Object.freeze({ 'cache-control': 'no-store', pragma: 'no-cache' });
const noStore = <T>(corpo: T, status = 200) => ({ status, corpo, cabecalhos: NO_STORE });

export interface ResultadoTesteResend {
  ok: boolean;
  dominio_verificado: boolean;
  mx_ativo: boolean;
  mensagem: string;
}

export type VerificarDominioResend = (p: { apiKey: string; dominio: string }) => Promise<ResultadoTesteResend>;

export interface DependenciasEmailPlataforma {
  chaveMail: Buffer | null;
  hashSenha?: (senha: string) => Promise<string>;
  gerarSenha?: () => string;
  verificarDominioResend?: VerificarDominioResend;
}

const sortearPadrao = (limite: number): number => randomInt(0, limite);

/** Consulta a API oficial de domínios do Resend (`GET /domains`) sem jamais ecoar a chave em erros. */
export async function verificarDominioResendHttp(
  p: { apiKey: string; dominio: string },
  fetchFn: typeof fetch = fetch,
): Promise<ResultadoTesteResend> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetchFn('https://api.resend.com/domains', {
      method: 'GET',
      headers: { Authorization: `Bearer ${p.apiKey}`, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        dominio_verificado: false,
        mx_ativo: false,
        mensagem: 'Chave API Resend recusada (401/403). Verifique a credencial informada.',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        dominio_verificado: false,
        mx_ativo: false,
        mensagem: `Resend respondeu HTTP ${res.status} ao consultar domínios.`,
      };
    }
    const json = (await res.json()) as {
      data?: Array<{
        name?: string;
        status?: string;
        records?: Array<{ record?: string; type?: string; status?: string }>;
      }>;
    };
    const lista = Array.isArray(json?.data) ? json.data : [];
    const alvo = lista.find((d) => (d.name ?? '').trim().toLowerCase() === p.dominio.trim().toLowerCase());
    if (!alvo) {
      return {
        ok: true,
        dominio_verificado: false,
        mx_ativo: false,
        mensagem: `Conexão autenticada, mas o domínio ${p.dominio} ainda não está cadastrado no Resend.`,
      };
    }
    const verificado = (alvo.status ?? '').toLowerCase() === 'verified';
    const registros = Array.isArray(alvo.records) ? alvo.records : [];
    const mxAtivo =
      verificado &&
      (registros.length === 0 ||
        registros.some((r) => (r.type ?? '').toUpperCase() === 'MX' && (r.status ?? '').toLowerCase() === 'verified'));
    return {
      ok: true,
      dominio_verificado: verificado,
      mx_ativo: mxAtivo,
      mensagem: verificado
        ? `Conexão confirmada. Domínio ${p.dominio} verificado no Resend.`
        : `Conexão confirmada. Domínio ${p.dominio} com status "${alvo.status ?? 'pending'}" no Resend.`,
    };
  } catch {
    return {
      ok: false,
      dominio_verificado: false,
      mx_ativo: false,
      mensagem: 'Não foi possível conectar à API do Resend dentro do tempo limite.',
    };
  } finally {
    clearTimeout(timer);
  }
}

function exigirChaveMail(chave: Buffer | null): Buffer {
  if (!chave) {
    throw new ErroApi(
      503,
      'COFRE_MAIL_INDISPONIVEL',
      'Cofre de e-mail indisponível: configure MACUXIERP_CHAVE_MAIL no servidor.',
    );
  }
  return chave;
}

export function pluginEmailPlataforma(deps: DependenciasEmailPlataforma): PluginPlataforma {
  const hashSenha = deps.hashSenha ?? ((s: string) => gerarHashSenha(s));
  const gerarSenha = deps.gerarSenha ?? (() => gerarSenhaTemporaria(sortearPadrao));
  const verificarResend = deps.verificarDominioResend ?? verificarDominioResendHttp;

  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.painel,
      acao: 'plataforma.email.ver',
      async executar(c) {
        const [r] = await c.tx.consultar<{ p: unknown }>('SELECT plataforma.mail_painel() AS p');
        return noStore(noContrato(`GET ${CAMINHOS_EMAIL_PLATAFORMA.painel}`, PainelEmailPlataformaResposta, r?.p));
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.contas,
      acao: 'plataforma.email.conta_criar',
      corpo: CriarContaMailEntrada,
      async executar(c, e) {
        const senhaTemp = e.corpo.senha_temporaria ?? SENHA_INICIAL_CONTA_MAIL;
        const hash = await hashSenha(senhaTemp);
        const emailSecundario = e.corpo.email_secundario?.trim()
          ? e.corpo.email_secundario.trim().toLowerCase()
          : null;
        const [r] = await c.tx.consultar<{ id: string }>(
          'SELECT plataforma.mail_conta_criar($1, $2, $3, $4, $5, $6, $7) AS id',
          [
            e.corpo.nome,
            e.corpo.email,
            hash,
            e.corpo.assinatura_texto,
            e.corpo.assinatura_html,
            c.request_id,
            emailSecundario,
          ],
        );
        return noStore(
          noContrato(`POST ${CAMINHOS_EMAIL_PLATAFORMA.contas}`, CriarContaMailResposta, {
            id: r?.id,
            email: e.corpo.email,
            senha_temporaria: senhaTemp,
          }),
          201,
        );
      },
    }),

    definirRotaPlataforma({
      metodo: 'PATCH',
      caminho: '/email/contas/:id',
      acao: 'plataforma.email.conta_editar',
      corpo: AtualizarContaMailEntrada,
      async executar(c, e) {
        const id = uuidDaRota(e.params);
        const limparEmailSecundario = e.corpo.email_secundario === '' || e.corpo.email_secundario === null;
        const emailSecundario =
          !limparEmailSecundario && typeof e.corpo.email_secundario === 'string' && e.corpo.email_secundario.trim() !== ''
            ? e.corpo.email_secundario.trim().toLowerCase()
            : null;
        await c.tx.consultar('SELECT plataforma.mail_conta_atualizar($1::uuid, $2, $3, $4, $5, $6, $7, $8)', [
          id,
          e.corpo.nome ?? null,
          e.corpo.assinatura_texto ?? null,
          e.corpo.assinatura_html ?? null,
          e.corpo.ativa ?? null,
          c.request_id,
          emailSecundario,
          limparEmailSecundario,
        ]);
        return noStore({ ok: true });
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: '/email/contas/:id/redefinir-senha',
      acao: 'plataforma.email.conta_redefinir_senha',
      corpo: RedefinirSenhaMailEntrada,
      async executar(c, e) {
        const id = uuidDaRota(e.params);
        const senhaTemp = e.corpo.senha_temporaria ?? gerarSenha();
        const hash = await hashSenha(senhaTemp);
        await c.tx.consultar('SELECT plataforma.mail_conta_redefinir_senha($1::uuid, $2, $3)', [
          id,
          hash,
          c.request_id,
        ]);
        return noStore(
          noContrato('POST /email/contas/:id/redefinir-senha', RedefinirSenhaMailResposta, {
            id,
            senha_temporaria: senhaTemp,
          }),
        );
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.caixas,
      acao: 'plataforma.email.caixa_criar',
      corpo: CriarCaixaMailEntrada,
      async executar(c, e) {
        const [r] = await c.tx.consultar<{ id: string }>(
          'SELECT plataforma.mail_caixa_criar($1, $2, $3, $4, $5, $6::jsonb, $7) AS id',
          [
            e.corpo.nome,
            e.corpo.email,
            e.corpo.assinatura_nome ?? e.corpo.nome,
            e.corpo.assinatura_texto,
            e.corpo.assinatura_html,
            JSON.stringify(e.corpo.membros),
            c.request_id,
          ],
        );
        return noStore({ id: r?.id, email: e.corpo.email }, 201);
      },
    }),

    definirRotaPlataforma({
      metodo: 'PATCH',
      caminho: '/email/caixas/:id',
      acao: 'plataforma.email.caixa_editar',
      corpo: AtualizarCaixaMailEntrada,
      async executar(c, e) {
        const id = uuidDaRota(e.params);
        await c.tx.consultar('SELECT plataforma.mail_caixa_atualizar($1::uuid, $2, $3, $4, $5, $6, $7)', [
          id,
          e.corpo.nome ?? null,
          e.corpo.assinatura_nome ?? null,
          e.corpo.assinatura_texto ?? null,
          e.corpo.assinatura_html ?? null,
          e.corpo.ativa ?? null,
          c.request_id,
        ]);
        return noStore({ ok: true });
      },
    }),

    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: '/email/caixas/:id/membros',
      acao: 'plataforma.email.caixa_membros',
      corpo: DefinirMembrosCaixaMailEntrada,
      async executar(c, e) {
        const id = uuidDaRota(e.params);
        await c.tx.consultar('SELECT plataforma.mail_caixa_definir_membros($1::uuid, $2::jsonb, $3)', [
          id,
          JSON.stringify(e.corpo.membros),
          c.request_id,
        ]);
        return noStore({ ok: true });
      },
    }),

    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.assinaturaPadrao,
      acao: 'plataforma.email.assinatura_salvar',
      corpo: AssinaturaPadraoMailEntrada,
      async executar(c, e) {
        await c.tx.consultar('SELECT plataforma.mail_assinatura_padrao_salvar($1, $2, $3)', [
          e.corpo.texto,
          e.corpo.html,
          c.request_id,
        ]);
        return noStore({ ok: true });
      },
    }),

    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.config,
      acao: 'plataforma.email.config_salvar',
      corpo: SalvarConfigResendMailEntrada,
      async executar(c, e) {
        let apiKeyCifrada: Buffer | null = null;
        let apiKeyMascara: string | null = null;
        let webhookSecretCifrado: Buffer | null = null;
        let webhookSecretMascara: string | null = null;

        if (e.corpo.api_key || e.corpo.webhook_secret) {
          const chaveMestra = exigirChaveMail(deps.chaveMail);
          if (e.corpo.api_key) {
            const sub = derivarSubchave(chaveMestra, FINALIDADE_MAIL_RESEND_API_KEY);
            apiKeyCifrada = cifrarCampo({ chave: sub, tenantId: AAD_MAIL_RESEND, claro: e.corpo.api_key });
            apiKeyMascara = mascararSegredoMail(e.corpo.api_key);
          }
          if (e.corpo.webhook_secret) {
            const sub = derivarSubchave(chaveMestra, FINALIDADE_MAIL_RESEND_WEBHOOK);
            webhookSecretCifrado = cifrarCampo({ chave: sub, tenantId: AAD_MAIL_RESEND, claro: e.corpo.webhook_secret });
            webhookSecretMascara = mascararSegredoMail(e.corpo.webhook_secret);
          }
        }

        const aviso = e.corpo.aviso_externo_email?.trim() ? e.corpo.aviso_externo_email.trim().toLowerCase() : null;
        await c.tx.consultar(
          'SELECT plataforma.mail_config_salvar($1, $2, $3, $4, $5, $6, $7, $8, $9)',
          [
            e.corpo.dominio,
            apiKeyCifrada,
            apiKeyMascara,
            webhookSecretCifrado,
            webhookSecretMascara,
            aviso,
            e.corpo.limite_diario,
            e.corpo.limite_mensal,
            c.request_id,
          ],
        );

        const [p] = await c.tx.consultar<{ p: unknown }>('SELECT plataforma.mail_painel() AS p');
        return noStore(noContrato(`PUT ${CAMINHOS_EMAIL_PLATAFORMA.config}`, PainelEmailPlataformaResposta, p?.p));
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.configTestar,
      acao: 'plataforma.email.config_testar',
      async executar(c) {
        const chaveMestra = exigirChaveMail(deps.chaveMail);
        const [cfg] = await c.tx.consultar<{ dominio: string; api_key_cifrada: Buffer | null }>(
          'SELECT dominio, api_key_cifrada FROM plataforma.mail_config_ler_cifrada()',
        );
        if (!cfg?.api_key_cifrada) {
          throw new ErroApi(400, 'RESEND_SEM_CHAVE', 'Salve a Chave API Resend antes de testar a conexão.');
        }
        const sub = derivarSubchave(chaveMestra, FINALIDADE_MAIL_RESEND_API_KEY);
        const apiKey = decifrarCampo({
          chave: sub,
          tenantId: AAD_MAIL_RESEND,
          cifrado: cfg.api_key_cifrada,
        }).toString('utf8');

        const resultado = await verificarResend({ apiKey, dominio: cfg.dominio });
        await c.tx.consultar('SELECT plataforma.mail_config_registrar_teste($1, $2, $3, $4, $5)', [
          resultado.dominio_verificado,
          resultado.mx_ativo,
          resultado.ok,
          resultado.mensagem,
          c.request_id,
        ]);

        return noStore(
          noContrato(`POST ${CAMINHOS_EMAIL_PLATAFORMA.configTestar}`, TestarConexaoResendResposta, {
            ok: resultado.ok,
            dominio: cfg.dominio,
            dominio_verificado: resultado.dominio_verificado,
            mx_ativo: resultado.mx_ativo,
            mensagem: resultado.mensagem,
          }),
        );
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.configRevogar,
      acao: 'plataforma.email.config_revogar',
      async executar(c) {
        await c.tx.consultar('SELECT plataforma.mail_config_revogar($1)', [c.request_id]);
        return noStore({ ok: true });
      },
    }),

    definirRotaPlataforma({
      metodo: 'GET',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.entregas,
      acao: 'plataforma.email.ver',
      consulta: ListarEntregasMailConsulta,
      async executar(c, e) {
        const [r] = await c.tx.consultar<{ d: unknown }>(
          'SELECT plataforma.mail_entregas_listar($1, $2, $3) AS d',
          [e.consulta.tipo ?? null, e.consulta.busca ?? null, e.consulta.limite],
        );
        return noStore(noContrato(`GET ${CAMINHOS_EMAIL_PLATAFORMA.entregas}`, ListarEntregasMailResposta, r?.d));
      },
    }),
  ]);
}
