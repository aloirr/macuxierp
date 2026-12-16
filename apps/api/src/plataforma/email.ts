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
  AAD_MAIL_DNS,
  AAD_MAIL_RESEND,
  AssinaturaPadraoMailEntrada,
  AtivarContaMailComHashEntrada,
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
  DOMINIO_BASE_MACUXI,
  ErroApi,
  FINALIDADE_MAIL_DNS_API_TOKEN,
  FINALIDADE_MAIL_RESEND_API_KEY,
  FINALIDADE_MAIL_RESEND_WEBHOOK,
  gerarSenhaTemporaria,
  ListarEntregasMailConsulta,
  ListarEntregasMailResposta,
  mascararSegredoMail,
  PainelEmailPlataformaResposta,
  RedefinirSenhaMailEntrada,
  RedefinirSenhaMailResposta,
  SalvarConfigDnsMailEntrada,
  SalvarConfigResendMailEntrada,
  SENHA_INICIAL_CONTA_MAIL,
  SlugSubdominioEmpresa,
  SubdominioEmpresaMail,
  TestarConexaoResendResposta,
  UsuarioElegivelEmail,
  uuidDaRota,
  type PluginPlataforma,
} from '@macuxierp/platform-sdk';
import { gerarHashSenha } from '../auth/senha';
import { normalizarEmailConta } from './contas-unificadas';
import { noContrato } from './equipe';
import { provisionarSubdominioDnsHttp, type ProvisionarSubdominioDnsFn } from './email-dns';
import { portaIdentidadesFdvVazia, type PortaIdentidadesFdv } from '../identidades-hub';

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
  provisionarSubdominioDns?: ProvisionarSubdominioDnsFn;
  identidadesFdv?: PortaIdentidadesFdv;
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
        try {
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
        } catch (err) {
          const detail = (err as { detail?: unknown } | null)?.detail;
          if (detail === 'conta_permanente') {
            throw new ErroApi(422, 'CONTA_PERMANENTE', 'Esta conta institucional é permanente e não pode ser inativada.');
          }
          throw err;
        }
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

        if (e.corpo.dns_api_token || e.corpo.dns_zone_id !== undefined) {
          let dnsTokenCifrado: Buffer | null = null;
          let dnsTokenMascara: string | null = null;
          if (e.corpo.dns_api_token) {
            const chaveMestra = exigirChaveMail(deps.chaveMail);
            const subDns = derivarSubchave(chaveMestra, FINALIDADE_MAIL_DNS_API_TOKEN);
            dnsTokenCifrado = cifrarCampo({ chave: subDns, tenantId: AAD_MAIL_DNS, claro: e.corpo.dns_api_token });
            dnsTokenMascara = mascararSegredoMail(e.corpo.dns_api_token);
          }
          await c.tx.consultar('SELECT plataforma.mail_dns_config_salvar($1, $2, $3, $4, $5)', [
            dnsTokenCifrado,
            dnsTokenMascara,
            e.corpo.dns_zone_id ?? null,
            false,
            c.request_id,
          ]);
        }

        const [p] = await c.tx.consultar<{ p: unknown }>('SELECT plataforma.mail_painel() AS p');
        return noStore(noContrato(`PUT ${CAMINHOS_EMAIL_PLATAFORMA.config}`, PainelEmailPlataformaResposta, p?.p));
      },
    }),

    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.dnsConfig,
      acao: 'plataforma.email.dns_config_salvar',
      corpo: SalvarConfigDnsMailEntrada,
      async executar(c, e) {
        let dnsTokenCifrado: Buffer | null = null;
        let dnsTokenMascara: string | null = null;
        if (!e.corpo.limpar_token && e.corpo.dns_api_token) {
          const chaveMestra = exigirChaveMail(deps.chaveMail);
          const subDns = derivarSubchave(chaveMestra, FINALIDADE_MAIL_DNS_API_TOKEN);
          dnsTokenCifrado = cifrarCampo({ chave: subDns, tenantId: AAD_MAIL_DNS, claro: e.corpo.dns_api_token });
          dnsTokenMascara = mascararSegredoMail(e.corpo.dns_api_token);
        }
        await c.tx.consultar('SELECT plataforma.mail_dns_config_salvar($1, $2, $3, $4, $5)', [
          dnsTokenCifrado,
          dnsTokenMascara,
          e.corpo.dns_zone_id ?? null,
          e.corpo.limpar_token,
          c.request_id,
        ]);
        const [p] = await c.tx.consultar<{ p: unknown }>('SELECT plataforma.mail_painel() AS p');
        return noStore(noContrato(`PUT ${CAMINHOS_EMAIL_PLATAFORMA.dnsConfig}`, PainelEmailPlataformaResposta, p?.p));
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: '/email/subdominios/:slug/provisionar',
      acao: 'plataforma.email.subdominio_provisionar',
      async executar(c, e) {
        const chaveMestra = exigirChaveMail(deps.chaveMail);
        const slugRaw = decodeURIComponent(String(e.params.slug ?? '')).trim().toLowerCase();
        const ehRaiz = slugRaw === 'raiz' || slugRaw === DOMINIO_BASE_MACUXI;
        const slug = ehRaiz ? null : SlugSubdominioEmpresa.parse(slugRaw);
        const dominioAlvo = ehRaiz ? DOMINIO_BASE_MACUXI : `${slug}.${DOMINIO_BASE_MACUXI}`;

        const [cfgEmail] = await c.tx.consultar<{ dominio: string; api_key_cifrada: Buffer | null }>(
          'SELECT dominio, api_key_cifrada FROM plataforma.mail_config_ler_cifrada()',
        );
        if (!cfgEmail?.api_key_cifrada) {
          throw new ErroApi(400, 'EMAIL_SEM_CHAVE', 'Salve a Chave da API de e-mail antes de provisionar o DNS.');
        }
        const [cfgDns] = await c.tx.consultar<{ dns_api_token_cifrado: Buffer | null; dns_zone_id: string | null }>(
          'SELECT dns_api_token_cifrado, dns_zone_id FROM plataforma.mail_dns_config_ler_cifrada()',
        );
        if (!cfgDns?.dns_api_token_cifrado) {
          throw new ErroApi(400, 'DNS_SEM_TOKEN', 'Salve o Token de API DNS antes de provisionar o subdomínio.');
        }

        const apiKeyEmail = decifrarCampo({
          chave: derivarSubchave(chaveMestra, FINALIDADE_MAIL_RESEND_API_KEY),
          tenantId: AAD_MAIL_RESEND,
          cifrado: cfgEmail.api_key_cifrada,
        }).toString('utf8');
        const dnsApiToken = decifrarCampo({
          chave: derivarSubchave(chaveMestra, FINALIDADE_MAIL_DNS_API_TOKEN),
          tenantId: AAD_MAIL_DNS,
          cifrado: cfgDns.dns_api_token_cifrado,
        }).toString('utf8');

        const [listaSub] = await c.tx.consultar<{ s: Array<{ tenant_id?: string | null; slug_subdominio?: string | null; dominio: string; escopo_nome: string; provedor_domain_id?: string | null }> }>(
          'SELECT plataforma.mail_subdominio_listar() AS s',
        );
        const atual = (listaSub?.s ?? []).find((x) => x.dominio.toLowerCase() === dominioAlvo);

        const provisionar = deps.provisionarSubdominioDns ?? provisionarSubdominioDnsHttp;
        const resultado = await provisionar({
          dominio: dominioAlvo,
          zonaRaiz: cfgEmail.dominio || DOMINIO_BASE_MACUXI,
          apiKeyEmail,
          dnsApiToken,
          dnsZoneId: cfgDns.dns_zone_id,
          provedorDomainIdExistente: atual?.provedor_domain_id ?? null,
          apenasRevalidar: false,
        });

        const [salvo] = await c.tx.consultar<{ s: unknown }>(
          'SELECT plataforma.mail_subdominio_salvar($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10) AS s',
          [
            atual?.tenant_id ?? null,
            slug,
            dominioAlvo,
            atual?.escopo_nome ?? (ehRaiz ? 'Equipe interna' : slug ?? dominioAlvo),
            resultado.provedor_domain_id,
            resultado.regiao,
            JSON.stringify(resultado.registros_dns),
            resultado.situacao,
            resultado.ultimo_erro,
            c.request_id,
          ],
        );

        return noStore({
          subdominio: noContrato('POST /email/subdominios/:slug/provisionar', SubdominioEmpresaMail, salvo?.s),
          registros_criados: resultado.registros_criados,
          registros_atualizados: resultado.registros_atualizados,
        });
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: '/email/subdominios/:slug/revalidar',
      acao: 'plataforma.email.subdominio_provisionar',
      async executar(c, e) {
        const chaveMestra = exigirChaveMail(deps.chaveMail);
        const slugRaw = decodeURIComponent(String(e.params.slug ?? '')).trim().toLowerCase();
        const ehRaiz = slugRaw === 'raiz' || slugRaw === DOMINIO_BASE_MACUXI;
        const slug = ehRaiz ? null : SlugSubdominioEmpresa.parse(slugRaw);
        const dominioAlvo = ehRaiz ? DOMINIO_BASE_MACUXI : `${slug}.${DOMINIO_BASE_MACUXI}`;

        const [cfgEmail] = await c.tx.consultar<{ dominio: string; api_key_cifrada: Buffer | null }>(
          'SELECT dominio, api_key_cifrada FROM plataforma.mail_config_ler_cifrada()',
        );
        if (!cfgEmail?.api_key_cifrada) {
          throw new ErroApi(400, 'EMAIL_SEM_CHAVE', 'Salve a Chave da API de e-mail antes de revalidar o subdomínio.');
        }
        const apiKeyEmail = decifrarCampo({
          chave: derivarSubchave(chaveMestra, FINALIDADE_MAIL_RESEND_API_KEY),
          tenantId: AAD_MAIL_RESEND,
          cifrado: cfgEmail.api_key_cifrada,
        }).toString('utf8');

        const [listaSub] = await c.tx.consultar<{ s: Array<{ tenant_id?: string | null; slug_subdominio?: string | null; dominio: string; escopo_nome: string; provedor_domain_id?: string | null }> }>(
          'SELECT plataforma.mail_subdominio_listar() AS s',
        );
        const atual = (listaSub?.s ?? []).find((x) => x.dominio.toLowerCase() === dominioAlvo);

        const provisionar = deps.provisionarSubdominioDns ?? provisionarSubdominioDnsHttp;
        const resultado = await provisionar({
          dominio: dominioAlvo,
          zonaRaiz: cfgEmail.dominio || DOMINIO_BASE_MACUXI,
          apiKeyEmail,
          dnsApiToken: '',
          provedorDomainIdExistente: atual?.provedor_domain_id ?? null,
          apenasRevalidar: true,
        });

        const [salvo] = await c.tx.consultar<{ s: unknown }>(
          'SELECT plataforma.mail_subdominio_salvar($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10) AS s',
          [
            atual?.tenant_id ?? null,
            slug,
            dominioAlvo,
            atual?.escopo_nome ?? (ehRaiz ? 'Equipe interna' : slug ?? dominioAlvo),
            resultado.provedor_domain_id,
            resultado.regiao,
            JSON.stringify(resultado.registros_dns),
            resultado.situacao,
            resultado.ultimo_erro,
            c.request_id,
          ],
        );

        return noStore({
          subdominio: noContrato('POST /email/subdominios/:slug/revalidar', SubdominioEmpresaMail, salvo?.s),
        });
      },
    }),

    definirRotaPlataforma({
      metodo: 'GET',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.usuariosElegiveis,
      acao: 'plataforma.email.ver',
      async executar(c) {
        const fdv = deps.identidadesFdv ?? portaIdentidadesFdvVazia;
        const [erpRaw] = await c.tx.consultar<{
          d: {
            contas: Array<{
              nome: string;
              email: string;
              empresa_nome: string;
              slug_subdominio: string | null;
              erp_perfil: string | null;
              email_corporativo_ativo: boolean;
              mail_conta_id: string | null;
              mail_totp_status: 'ativo' | 'pendente' | 'desligado';
              mail_cargo: string;
              mail_email_secundario: string | null;
            }>;
          };
        }>('SELECT plataforma.contas_unificadas_listar() AS d');
        const [painelRaw] = await c.tx.consultar<{
          p: {
            contas: Array<{
              id: string;
              nome: string;
              email: string;
              cargo?: string;
              empresa_nome?: string | null;
              totp_status: 'ativo' | 'pendente' | 'desligado';
              ativa: boolean;
              email_secundario?: string | null;
              email_recuperacao?: string | null;
              data_nascimento?: string | null;
              permanente?: boolean;
            }>;
          };
        }>('SELECT plataforma.mail_painel() AS p');
        const equipeLinhas = await c.tx
          .consultar<{
            id: string;
            nome: string;
            email: string;
            situacao: string;
            perfil?: string | null;
            data_nascimento?: Date | string | null;
            email_recuperacao?: string | null;
            permanente?: boolean | null;
          }>('SELECT id, nome, email, situacao, perfil, data_nascimento, email_recuperacao, permanente FROM plataforma.equipe_listar_completo()')
          .catch(() => []);
        const dadosFdv = await fdv.listarContas();

        const mailPorEmail = new Map<string, NonNullable<typeof painelRaw>['p']['contas'][number]>();
        for (const mc of painelRaw?.p?.contas ?? []) {
          const email = normalizarEmailConta(mc.email);
          if (email) mailPorEmail.set(email, mc);
        }

        const mapa = new Map<string, UsuarioElegivelEmail>();

        for (const u of erpRaw?.d?.contas ?? []) {
          const email = normalizarEmailConta(u.email);
          if (!email) continue;
          const mc = mailPorEmail.get(email);
          mapa.set(email, {
            nome: u.nome,
            email,
            empresa_nome: u.empresa_nome,
            slug_subdominio: u.slug_subdominio,
            origem: 'erp',
            cargo: u.mail_cargo || u.erp_perfil || '',
            totp_status: mc?.totp_status ?? u.mail_totp_status ?? 'desligado',
            caixa_ativa: Boolean(mc ? mc.ativa : u.email_corporativo_ativo),
            mail_conta_id: mc?.id ?? u.mail_conta_id ?? null,
            email_secundario: mc?.email_secundario ?? u.mail_email_secundario ?? null,
            email_recuperacao: mc?.email_recuperacao ?? mc?.email_secundario ?? u.mail_email_secundario ?? null,
            data_nascimento: mc?.data_nascimento ?? null,
            permanente: Boolean(mc?.permanente),
          });
        }

        for (const u of dadosFdv.contas ?? []) {
          const email = normalizarEmailConta(u.email);
          if (!email) continue;
          const ex = mapa.get(email);
          const mc = mailPorEmail.get(email);
          if (ex) {
            ex.origem = 'erp_fdv';
          } else {
            mapa.set(email, {
              nome: u.nome,
              email,
              empresa_nome: u.empresa_nome,
              slug_subdominio: u.slug_subdominio,
              origem: 'fdv',
              cargo: mc?.cargo || u.fdv_perfil || '',
              totp_status: mc?.totp_status ?? 'desligado',
              caixa_ativa: Boolean(mc?.ativa),
              mail_conta_id: mc?.id ?? null,
              email_secundario: mc?.email_secundario ?? null,
              email_recuperacao: mc?.email_recuperacao ?? mc?.email_secundario ?? null,
              data_nascimento: mc?.data_nascimento ?? null,
              permanente: Boolean(mc?.permanente),
            });
          }
        }

        // Equipe interna (plataforma.superadmin): todos elegíveis, inclusive superadmin@macuxifdv.com.br
        for (const sa of equipeLinhas) {
          if (sa.situacao === 'inativo') continue;
          const email = normalizarEmailConta(sa.email);
          if (!email) continue;
          const mc = mailPorEmail.get(email);
          const dnIso =
            sa.data_nascimento instanceof Date
              ? sa.data_nascimento.toISOString().slice(0, 10)
              : typeof sa.data_nascimento === 'string'
                ? sa.data_nascimento.slice(0, 10)
                : null;
          if (!mapa.has(email)) {
            mapa.set(email, {
              nome: sa.nome,
              email,
              empresa_nome: 'Equipe Macuxi',
              slug_subdominio: null,
              origem: 'equipe',
              cargo: mc?.cargo || sa.perfil || '',
              totp_status: mc?.totp_status ?? 'desligado',
              caixa_ativa: Boolean(mc?.ativa),
              mail_conta_id: mc?.id ?? null,
              email_secundario: sa.email_recuperacao ?? mc?.email_secundario ?? null,
              email_recuperacao: sa.email_recuperacao ?? mc?.email_recuperacao ?? mc?.email_secundario ?? null,
              data_nascimento: dnIso ?? mc?.data_nascimento ?? null,
              permanente: Boolean(sa.permanente || mc?.permanente),
            });
          }
        }

        // Equipe interna que já tem caixa de e-mail em @macuxifdv.com.br raiz
        for (const [email, mc] of mailPorEmail.entries()) {
          if (!mapa.has(email)) {
            mapa.set(email, {
              nome: mc.nome,
              email,
              empresa_nome: mc.empresa_nome || 'Equipe interna',
              slug_subdominio: null,
              origem: 'equipe',
              cargo: mc.cargo || '',
              totp_status: mc.totp_status,
              caixa_ativa: mc.ativa,
              mail_conta_id: mc.id,
              email_secundario: mc.email_secundario ?? null,
              email_recuperacao: mc.email_recuperacao ?? mc.email_secundario ?? null,
              data_nascimento: mc.data_nascimento ?? null,
              permanente: Boolean(mc.permanente),
            });
          }
        }

        const usuarios = [...mapa.values()]
          .sort((a, b) => `${a.empresa_nome}\0${a.nome}`.localeCompare(`${b.empresa_nome}\0${b.nome}`, 'pt-BR'))
          .map((u) => UsuarioElegivelEmail.parse(u));

        return noStore({ usuarios });
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_EMAIL_PLATAFORMA.contaAtivar,
      acao: 'plataforma.email.conta_ativar',
      corpo: AtivarContaMailComHashEntrada,
      async executar(c, e) {
        const fdv = deps.identidadesFdv ?? portaIdentidadesFdvVazia;
        const email = e.corpo.email.trim().toLowerCase();

        // Busca senha_hash Argon2id do ERP; se não existir no ERP, consulta o FDV via Hub HMAC
        const [uErp] = await c.tx.consultar<{
          email: string;
          nome: string;
          cargo: string;
          tenant_id: string | null;
          senha_hash: string;
        }>('SELECT email, nome, cargo, tenant_id, senha_hash FROM plataforma.conta_obter_hash_por_email($1)', [email]);

        let senhaHash = uErp?.senha_hash ?? null;
        let tenantId: string | null = uErp?.tenant_id ?? null;

        if (!senhaHash) {
          const identFdv = await fdv.consultarPorEmail(email);
          if (identFdv.encontrada && identFdv.senha_hash_argon2id) {
            senhaHash = identFdv.senha_hash_argon2id;
            if (identFdv.slug_subdominio) {
              const [tRow] = await c.tx.consultar<{ id: string }>(
                'SELECT id FROM plataforma.tenant WHERE lower(slug_subdominio) = lower($1) AND deleted_at IS NULL LIMIT 1',
                [identFdv.slug_subdominio],
              );
              tenantId = tRow?.id ?? null;
            }
          }
        }

        if (!senhaHash) {
          throw new ErroApi(
            404,
            'USUARIO_SEM_CREDENCIAIS',
            'Usuário não encontrado no Macuxi ERP nem no Macuxi FDV para aproveitar a senha.',
          );
        }

        const cargo = e.corpo.cargo_assinatura?.trim() ?? '';
        const assinaturaTexto = cargo ? `${e.corpo.nome_exibicao}\n${cargo}` : e.corpo.nome_exibicao;
        const emailSec = e.corpo.email_secundario?.trim() ? e.corpo.email_secundario.trim().toLowerCase() : null;

        const [r] = await c.tx.consultar<{ id: string }>(
          'SELECT plataforma.mail_conta_ativar_com_hash($1, $2, $3, $4::uuid, $5, $6, $7, $8, $9) AS id',
          [
            email,
            e.corpo.nome_exibicao,
            cargo,
            tenantId,
            senhaHash,
            assinaturaTexto,
            '',
            emailSec,
            c.request_id,
          ],
        );

        return noStore({ id: r?.id, email, ativa: true, deve_trocar_senha: false }, 201);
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
          throw new ErroApi(400, 'RESEND_SEM_CHAVE', 'Salve a Chave da API de e-mail antes de testar a conexão.');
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
