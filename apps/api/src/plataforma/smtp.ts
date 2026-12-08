/**
 * Plugin de plataforma `/v1/plataforma/smtp/*` — Painel E-mail SMTP transacional pós-setup (paridade 1:1 com FDV).
 *
 * Garantias de segurança:
 * - Exclusivo do Master (`superadmin`): todas as 3 ações (`plataforma.smtp.*`) estão fora da matriz (`null`),
 *   passando por anti-CSRF, cookie `COOKIE_CONFIG`, bloqueio de troca de senha pendente e 2FA (`segundo_fator_pendente`)
 *   em `executarRotaPlataforma`.
 * - Sem transação envolvente (`transacoes: 'sem_transacao'`): não segura conexão do pool durante operações de rede/dbctl.
 * - Zero vazamento de senha: todas as respostas passam pelos schemas estritos do SDK e levam `Cache-Control: no-store`.
 */
import {
  CAMINHOS_SMTP_PLATAFORMA,
  ConfigSmtpEntradaSchema,
  EnviarTesteSmtpEntradaSchema,
  EnviarTesteSmtpRespostaSchema,
  StatusSmtpSchema,
  TestarConexaoSmtpEntradaSchema,
  TestarConexaoSmtpRespostaSchema,
  definirPluginPlataforma,
  definirRotaPlataforma,
  type PluginPlataforma,
} from '@macuxierp/platform-sdk';
import type { GerenciadorSetupESmtp } from '../setup/estado';

const NO_STORE = Object.freeze({ 'cache-control': 'no-store', pragma: 'no-cache' });
const noStore = <T>(corpo: T, status = 200) => ({ status, corpo, cabecalhos: NO_STORE });

export interface DependenciasSmtpPlataforma {
  gerenciador: GerenciadorSetupESmtp;
}

export function pluginSmtpPlataforma(d: DependenciasSmtpPlataforma): PluginPlataforma {
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: CAMINHOS_SMTP_PLATAFORMA.status,
      acao: 'plataforma.smtp.ver',
      transacoes: 'sem_transacao',
      executar: async () => {
        const status = await d.gerenciador.statusSmtp();
        return noStore(StatusSmtpSchema.parse(status));
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_SMTP_PLATAFORMA.testarConexao,
      acao: 'plataforma.smtp.testar',
      transacoes: 'sem_transacao',
      corpo: TestarConexaoSmtpEntradaSchema,
      executar: async (ctx, e) => {
        const res = await d.gerenciador.testarConexaoSmtp(e.corpo, ctx.sessao.superadmin_id, ctx.request_id);
        return noStore(TestarConexaoSmtpRespostaSchema.parse(res));
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_SMTP_PLATAFORMA.enviarTeste,
      acao: 'plataforma.smtp.testar',
      transacoes: 'sem_transacao',
      corpo: EnviarTesteSmtpEntradaSchema,
      executar: async (ctx, e) => {
        const res = await d.gerenciador.enviarTesteSmtp(e.corpo, ctx.sessao.superadmin_id, ctx.request_id);
        return noStore(EnviarTesteSmtpRespostaSchema.parse(res));
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_SMTP_PLATAFORMA.salvar,
      acao: 'plataforma.smtp.salvar',
      transacoes: 'sem_transacao',
      corpo: ConfigSmtpEntradaSchema,
      executar: async (ctx, e) => {
        const status = await d.gerenciador.salvarSmtp(e.corpo, ctx.sessao.superadmin_id, ctx.request_id);
        return noStore(StatusSmtpSchema.parse(status));
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_SMTP_PLATAFORMA.pendente,
      acao: 'plataforma.smtp.salvar',
      transacoes: 'sem_transacao',
      executar: async (ctx) => {
        const status = await d.gerenciador.marcarSmtpPendente(ctx.sessao.superadmin_id, ctx.request_id);
        return noStore(StatusSmtpSchema.parse(status));
      },
    }),
  ]);
}
