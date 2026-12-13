/**
 * E-mails da gestão de contas pela equipe (T-0165, ADR 0012 §1-C §4 e §5; RN-CORE-56 a RN-CORE-58): fonte única, com os
 * textos exatos do design (`docs/design/emails/senha-temporaria-equipe/`, `boas-vindas/` e `email-alterado/`, #1351), em
 * texto e HTML, no molde da `emailSenhaTemporaria` (RN-CORE-13). Funções puras, sem Node (a apps/web pode pré-visualizar).
 * - "Sua senha temporária" (enviada pela equipe) e "Boas-vindas" levam o e-mail do próprio destinatário, a senha
 *   temporária (24 h, uso único) e o botão com o mesmo link do "Esqueci a senha" (`urlEntrarPreenchida`); a senha nunca vai
 *   no link.
 * - "Seu e-mail de acesso foi alterado" vai só ao e-mail ANTIGO: data e hora de Manaus, sem o e-mail novo, sem nome, sem link.
 * Nenhum dos três vai a log, recado ou auditoria.
 */
import { MODELO_HTML_BOAS_VINDAS, MODELO_HTML_EMAIL_ALTERADO, MODELO_HTML_SENHA_TEMPORARIA_EQUIPE } from './email-equipe-html';
import { escaparHtmlEmail, formatarEmailHtml, RODAPE_EMAIL_MACUXI_ERP, urlEntrarPreenchida, type EmailSenhaTemporaria } from './esqueci-senha';
/** O `FUSO_PADRAO` de `rotas.ts` (que importa Node): o modelo diz "(Manaus)" de propósito. */
const FUSO_MANAUS = 'America/Manaus';

/**
 * Validade da senha temporária enviada pela equipe e do e-mail de boas-vindas (RN-CORE-57, D5 A): 24 h. O "Esqueci a
 * senha" segue com `VALIDADE_SENHA_TEMPORARIA_HORAS` (72 h). Igual ao `interval '24 hours'` da 0110.
 */
export const VALIDADE_SENHA_TEMPORARIA_ENVIO_HORAS = 24;

/** Os modelos com senha (mesmo cartão de dados e mesmos placeholders). */
export const MODELOS_EMAIL_COM_SENHA = Object.freeze(['senha_temporaria_equipe', 'boas_vindas'] as const);
export type ModeloEmailComSenha = (typeof MODELOS_EMAIL_COM_SENHA)[number];

const AVISO_24H = `Vale por ${VALIDADE_SENHA_TEMPORARIA_ENVIO_HORAS} horas e serve para entrar uma vez só. No primeiro acesso, você troca por uma senha sua.`;

const TEXTOS: Readonly<Record<ModeloEmailComSenha, { assunto: string; titulo: string; abertura: string; html: string }>> = Object.freeze({
  senha_temporaria_equipe: {
    assunto: 'Sua senha temporária do Macuxi ERP',
    titulo: 'Sua senha temporária',
    abertura: 'O administrador criou uma senha temporária para você entrar no Macuxi ERP. Se não esperava este e-mail, fale com ele.',
    html: MODELO_HTML_SENHA_TEMPORARIA_EQUIPE,
  },
  boas_vindas: {
    assunto: 'Boas-vindas ao Macuxi ERP',
    titulo: 'Boas-vindas ao Macuxi ERP',
    abertura: 'Seu acesso está pronto. Use a senha temporária abaixo para entrar.',
    html: MODELO_HTML_BOAS_VINDAS,
  },
});

function emailComSenha(modelo: ModeloEmailComSenha, e: { senha: string; email: string }): EmailSenhaTemporaria {
  const nome = modelo === 'boas_vindas' ? 'emailBoasVindas' : 'emailSenhaTemporariaEquipe';
  if (e.senha.trim() === '' || /[\r\n]/.test(e.senha)) throw new RangeError(`${nome}: senha vazia ou com quebra de linha`);
  if (e.email.trim() === '') throw new RangeError(`${nome}: o e-mail é obrigatório`);
  const t = TEXTOS[modelo];
  const email = e.email.trim();
  const campos: Record<string, string> = { assunto: t.assunto, email, senha_temporaria: e.senha, url_entrar: urlEntrarPreenchida(email) };
  const texto = [
    t.titulo,
    '',
    t.abertura,
    '',
    `E-mail: ${email}`,
    `Senha temporária: ${e.senha}`,
    '',
    AVISO_24H,
    '',
    `Abrir o Macuxi ERP: ${campos.url_entrar}`,
    '',
    '--',
    RODAPE_EMAIL_MACUXI_ERP,
  ].join('\n');
  // Troca simples de texto, só depois do escape; nenhum outro campo entra no modelo (README do design).
  const html = t.html.replace(/\{\{(assunto|email|senha_temporaria|url_entrar)\}\}/g, (_m, k: string) =>
    k === 'email' ? formatarEmailHtml(campos[k]!) : escaparHtmlEmail(campos[k]!),
  );
  return { assunto: t.assunto, texto, html };
}

/** "Sua senha temporária do Macuxi ERP" (RN-CORE-57): o "Enviar senha temporária" da equipe (Usuários e /config). */
export function emailSenhaTemporariaEquipe(e: { senha: string; email: string }): EmailSenhaTemporaria {
  return emailComSenha('senha_temporaria_equipe', e);
}

/** "Boas-vindas ao Macuxi ERP" (RN-CORE-58): a conta criada pela equipe nasce sem senha conhecida e recebe a temporária. */
export function emailBoasVindas(e: { senha: string; email: string }): EmailSenhaTemporaria {
  return emailComSenha('boas_vindas', e);
}

/** O e-mail do modelo com senha (a API escolhe pelo fluxo: criar = boas-vindas; enviar = senha temporária). */
export function emailComSenhaTemporaria(modelo: ModeloEmailComSenha, e: { senha: string; email: string }): EmailSenhaTemporaria {
  return emailComSenha(modelo, e);
}

const FORMATO_MANAUS = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO_MANAUS,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Data (DD/MM/AAAA) e hora (HHhMM) de Manaus do instante (o modelo diz "(Manaus)"). */
export function dataHoraManausEmail(quando: Date): { data: string; hora: string } {
  if (Number.isNaN(quando.getTime())) throw new RangeError('dataHoraManausEmail: data inválida');
  const p = Object.fromEntries(FORMATO_MANAUS.formatToParts(quando).map((x) => [x.type, x.value]));
  return { data: `${p.day}/${p.month}/${p.year}`, hora: `${p.hour}h${p.minute}` };
}

/**
 * "Seu e-mail de acesso foi alterado" (RN-CORE-56): ao e-mail ANTIGO, depois da troca, com a data e a hora de Manaus.
 * Não recebe o e-mail novo nem o nome (não há como citá-los). Função pura.
 */
export function emailEmailAlterado(e: { quando: Date }): EmailSenhaTemporaria {
  const assunto = 'Seu e-mail de acesso foi alterado';
  const { data, hora } = dataHoraManausEmail(e.quando);
  const texto = [
    assunto,
    '',
    `O e-mail de acesso da sua conta Macuxi ERP foi alterado em ${data} às ${hora} (Manaus). Se você não reconhece a mudança, fale com o administrador.`,
    '',
    '--',
    RODAPE_EMAIL_MACUXI_ERP,
  ].join('\n');
  const campos: Record<string, string> = { assunto, data, hora };
  const html = MODELO_HTML_EMAIL_ALTERADO.replace(/\{\{(assunto|data|hora)\}\}/g, (_m, k: string) => escaparHtmlEmail(campos[k]!));
  return { assunto, texto, html };
}
