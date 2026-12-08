/**
 * Configuração da API pelo ambiente (nada de segredo em código; o `.env` de produção fica no servidor). A conexão com o
 * banco usa as variáveis do libpq (`PGHOST`, `PGPORT`, `PGUSER=macuxierp_app`, `PGPASSWORD`, `PGDATABASE`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { lerChaveA1 } from '@macuxierp/core/api';
import { chaveIaDoAmbiente, chaveIntegracaoDoAmbiente, chaveMailDoAmbiente, lerChaveMestra, PADRAO_HEX_32, planosLigados } from '@macuxierp/platform-sdk';
import { lerPepperEntrada } from './entrada/autenticacao';
import { z } from 'zod';
import type { ConfigEmail } from './email/porta';

/** Vazio conta como ausente (o `env.modelo` deixa as variáveis com `=` e nada depois). */
const vazioAusente = <T,>(v: T): T | undefined => (v === '' ? undefined : v);

const Ambiente = z.object({
  MACUXIERP_JWT_SEGREDO: z.string().min(32, 'precisa de 32 caracteres ou mais'),
  MACUXIERP_PORTA: z.coerce.number().int().min(1).max(65_535).default(3000),
  MACUXIERP_HOST: z.string().min(1).default('0.0.0.0'),
  MACUXIERP_VERSAO: z.string().min(1).default('dev'),
  /** `0` só em desenvolvimento local sem HTTPS. */
  MACUXIERP_COOKIE_SEGURO: z.enum(['0', '1']).default('1'),
  MACUXIERP_PG_POOL: z.coerce.number().int().min(1).max(100).default(10),
  /** Chave mestra do A1 (ADR 0005): 32 bytes em hex (64 caracteres) ou base64. */
  MACUXIERP_CHAVE_A1: z.string({ required_error: 'obrigatória' }),
  /** Prova do BFF da apps/web (T-0050): 32 bytes em hex (`openssl rand -hex 32` no preparar-vm.sh). Vazia = ausente. */
  MACUXIERP_SEGREDO_BFF: z.preprocess(vazioAusente, z.string().regex(PADRAO_HEX_32, 'precisa de 64 caracteres hex').optional()),
  /** Senha do papel `macuxierp_config` (T-0090, ADR 0012 §7-A): 64 hex; quando presente liga pool próprio e TOTP obrigatório. */
  MACUXIERP_SENHA_CONFIG: z.preprocess(vazioAusente, z.string().regex(PADRAO_HEX_32, 'precisa de 64 caracteres hex').optional()),
  /** Caminho do socket Unix do controlador local `macuxi-erp-dbctl` (ADR 0028); vazio = indisponível. */
  MACUXIERP_DBCTL_SOCKET: z.preprocess(vazioAusente, z.string().min(1).max(255).optional()),
  /** Pasta dos arquivos de estado de setup (`/etc/macuxi/erp` em produção). */
  MACUXIERP_SETUP_DIR: z.preprocess(vazioAusente, z.string().min(1).max(255).optional()),
  /** Caminho opcional de `email.env` para recarga dinâmica em runtime/testes. */
  MACUXIERP_EMAIL_ENV_ARQUIVO: z.preprocess(vazioAusente, z.string().min(1).max(255).optional()),
});

/**
 * E-mail transacional (T-0076), no formato que o deploy grava em `/opt/macuxierp/email.env` (valores sem aspas):
 * - `MACUXI_EMAIL_TRANSPORTE`: `smtp` | `arquivo` | `desligado` | `pendente`; ausente = `smtp` se houver `MACUXI_SMTP_HOST`, senão `desligado`;
 * - `MACUXI_SMTP_PORTA`: só dígitos, 1..65535; ausente = 587;
 * - `MACUXI_SMTP_TLS`: `tls` (TLS implícito, `secure` do nodemailer) ou `starttls` (STARTTLS obrigatório); ausente = `tls` na
 *   465 e `starttls` nas outras;
 * - `MACUXI_SMTP_HOST`, `MACUXI_SMTP_USUARIO`, `MACUXI_SMTP_SENHA`, `MACUXI_SMTP_REMETENTE`: obrigatórias com o transporte smtp.
 * Falta ou formato inválido NÃO derruba a partida: o e-mail fica `desligado` e cada problema vira um aviso que cita só o NOME
 * da variável, nunca o valor (o `main.ts` emite os avisos no log). Vazio conta como ausente.
 */
export function lerConfigEmail(env: NodeJS.ProcessEnv): { email: ConfigEmail; avisos: string[] } {
  const v = (nome: string) => vazioAusente(env[nome]);
  const desligado = (avisos: string[]) => ({ email: { transporte: 'desligado' } as const, avisos: avisos.map((a) => `e-mail desligado: ${a}`) });

  const transporteLido = v('MACUXI_EMAIL_TRANSPORTE');
  if (
    transporteLido !== undefined &&
    transporteLido !== 'smtp' &&
    transporteLido !== 'arquivo' &&
    transporteLido !== 'desligado' &&
    transporteLido !== 'pendente'
  ) {
    return desligado(['MACUXI_EMAIL_TRANSPORTE fora do formato (use smtp, arquivo ou desligado)']);
  }
  const host = v('MACUXI_SMTP_HOST');
  const transporteNormalizado = transporteLido === 'pendente' ? 'desligado' : transporteLido;
  const transporte = transporteNormalizado ?? (host ? 'smtp' : 'desligado');
  if (transporte !== 'smtp') return { email: { transporte }, avisos: [] };

  const avisos: string[] = [];
  const portaLida = v('MACUXI_SMTP_PORTA');
  let porta = 587;
  if (portaLida !== undefined) {
    porta = /^\d{1,5}$/.test(portaLida) ? Number(portaLida) : 0;
    if (porta < 1 || porta > 65_535) avisos.push('MACUXI_SMTP_PORTA fora do formato (só dígitos, de 1 a 65535)');
  }
  const tlsLido = v('MACUXI_SMTP_TLS');
  if (tlsLido !== undefined && tlsLido !== 'tls' && tlsLido !== 'starttls') avisos.push('MACUXI_SMTP_TLS fora do formato (use tls ou starttls)');
  const obrigatorias = { MACUXI_SMTP_HOST: host, MACUXI_SMTP_USUARIO: v('MACUXI_SMTP_USUARIO'), MACUXI_SMTP_SENHA: v('MACUXI_SMTP_SENHA'), MACUXI_SMTP_REMETENTE: v('MACUXI_SMTP_REMETENTE') };
  for (const [nome, valor] of Object.entries(obrigatorias)) if (!valor) avisos.push(`${nome} ausente (obrigatória com o transporte smtp)`);
  if (avisos.length > 0) return desligado(avisos);

  return {
    email: {
      transporte: 'smtp',
      host: obrigatorias.MACUXI_SMTP_HOST as string,
      porta,
      tls: (tlsLido ?? (porta === 465 ? 'tls' : 'starttls')) === 'tls',
      usuario: obrigatorias.MACUXI_SMTP_USUARIO as string,
      senha: obrigatorias.MACUXI_SMTP_SENHA as string,
      remetente: obrigatorias.MACUXI_SMTP_REMETENTE as string,
    },
    avisos: [],
  };
}

/** Faz parse de arquivo dotenv (`email.env`) compatível com aspas simples/duplas do Docker Compose. */
function parsearEnvEmailArquivo(conteudo: string): NodeJS.ProcessEnv {
  const mapa: NodeJS.ProcessEnv = {};
  for (const linhaBruta of conteudo.split(/\r?\n/)) {
    const linha = linhaBruta.trim();
    if (!linha || linha.startsWith('#')) continue;
    const eq = linha.indexOf('=');
    if (eq <= 0) continue;
    const chave = linha.slice(0, eq).trim();
    let valor = linha.slice(eq + 1).trim();
    if (valor.startsWith("'") && valor.endsWith("'") && valor.length >= 2) {
      valor = valor.slice(1, -1);
    } else if (valor.startsWith('"') && valor.endsWith('"') && valor.length >= 2) {
      valor = valor.slice(1, -1).replace(/\\(["$\\])/g, '$1');
    }
    mapa[chave] = valor;
  }
  return mapa;
}

/** Lê e valida configuração SMTP a partir de um arquivo `email.env` (ausente = `desligado` sem erro). */
export function lerConfigEmailDeArquivo(caminhoArquivo: string): { email: ConfigEmail; avisos: string[] } {
  if (!caminhoArquivo || !existsSync(caminhoArquivo)) {
    return { email: { transporte: 'desligado' }, avisos: [] };
  }
  const conteudo = readFileSync(caminhoArquivo, 'utf8');
  return lerConfigEmail(parsearEnvEmailArquivo(conteudo));
}

/**
 * Contêiner mutável de configuração SMTP em runtime: permite atualizar em memória ou recarregar de arquivo `email.env`
 * sem reiniciar o processo (útil em testes e em ambientes sem recriação imediata de contêiner).
 */
export class ConfigEmailRuntime {
  private atual: ConfigEmail;
  private readonly arquivo: string | null;

  constructor(inicial: ConfigEmail, arquivo: string | null = null) {
    this.atual = inicial;
    this.arquivo = arquivo;
  }

  obter(): ConfigEmail {
    return this.atual;
  }

  atualizar(nova: ConfigEmail): void {
    this.atual = nova;
  }

  recarregarDeArquivo(caminho = this.arquivo): { email: ConfigEmail; avisos: string[] } {
    if (!caminho) return { email: this.atual, avisos: [] };
    const lido = lerConfigEmailDeArquivo(caminho);
    this.atual = lido.email;
    return lido;
  }
}

export interface ConfigApi {
  jwtSegredo: string;
  porta: number;
  host: string;
  versao: string;
  cookieSeguro: boolean;
  poolMax: number;
  /** Lida pelo `lerChaveA1` do core (ADR 0005). */
  chaveA1: Buffer;
  /**
   * `MACUXIERP_CHAVE_INTEGRACAO` (T-0011), pela mesma regra do worker (`chaveIntegracaoDoAmbiente` do SDK). Opcional: ausente =
   * `null` e a API sobe (só o `PUT /v1/plataforma/empresas/:id/integracao-fdv/credencial` do portal responde 503); presente e
   * inválida derruba a partida. Serve só às rotas do portal (ADR 0013); o BKO do tenant é só leitura.
   */
  chaveIntegracao: Buffer | null;
  /**
   * `MACUXIERP_PEPPER_ENTRADA` (ADR 0014, emenda de 26/11): o pepper do HMAC da chave do conector da `/entrada/v1`. Ausente
   * ou fora do formato = `null`, e a API sobe: a `/entrada/v1` e o criar ou trocar a chave no portal respondem 503.
   */
  pepperEntrada: Buffer | null;
  /** `MACUXIERP_SEGREDO_BFF` (T-0050, ver `ipDoCliente`): ausente = `null`; presente e inválido derruba a partida. */
  segredoBff: string | null;
  /** `MACUXIERP_SENHA_CONFIG` (T-0090, ADR 0012 §7-A): quando presente, liga o pool próprio `macuxierp_config` e o TOTP obrigatório. */
  senhaConfig: string | null;
  /** `MACUXIERP_CHAVE_TOTP` (T-0090, ADR 0012 §7-A): 32 bytes hex/base64; obrigatória quando `MACUXIERP_SENHA_CONFIG` está presente. */
  chaveTotp: Buffer | null;
  /** `MACUXIERP_PLANOS=1` (T-0054, ADR 0022 §7): bandeira de planos e travas de licença; padrão `false`. */
  planosAtivos: boolean;
  /** `MACUXIERP_CHAVE_MAIL` (ADR 0029): 32 bytes para o cofre do Macuxi Mail; ausente = `null`. */
  chaveMail?: Buffer | null;
  /** `MACUXIERP_CHAVE_IA` (paridade ADR 0090): 32 bytes para o cofre de provedores de IA; ausente = `null`. */
  chaveIa?: Buffer | null;
  /** Caminho do Unix socket do controlador `macuxi-erp-dbctl` (ADR 0028); ausente = controlador indisponível. */
  dbctlSocket?: string | null;
  /** Pasta dos arquivos de estado de setup (`/etc/macuxi/erp` em produção). */
  setupDir?: string;
  /** `MACUXI_MODO_SETUP=1` ou `MACUXIERP_MODO_SETUP=1`: força detecção de primeira configuração se `setup-concluido.json` não existir. */
  modoSetupForcado?: boolean;
  /** Caminho opcional de `email.env` para recarga dinâmica em runtime/testes. */
  emailEnvArquivo?: string | null;
  /** E-mail transacional (T-0076, `MACUXI_EMAIL_TRANSPORTE` e `MACUXI_SMTP_*`); ver `lerConfigEmail` e `email/porta.ts`. */
  email: ConfigEmail;
  /** Avisos da partida (hoje só do e-mail): citam só nomes de variáveis, nunca valores; o `main.ts` os emite no log. */
  avisos: string[];
}

/** Lê e valida o ambiente; o erro cita só o nome da variável, nunca o valor. */
export function lerConfigApi(env: NodeJS.ProcessEnv): ConfigApi {
  const r = Ambiente.safeParse(env);
  if (!r.success) throw new Error(`configuração inválida: ${r.error.issues.map((i) => `${i.path.join('.')} (${i.message})`).join('; ')}`);
  const e = r.data;
  let chaveA1: Buffer;
  try {
    chaveA1 = lerChaveA1(e.MACUXIERP_CHAVE_A1);
  } catch {
    // A mensagem é fixa: nunca ecoa o valor recebido.
    throw new Error('configuração inválida: MACUXIERP_CHAVE_A1 (precisa de 32 bytes (hex ou base64))');
  }
  const senhaConfig = e.MACUXIERP_SENHA_CONFIG ?? null;
  const brutoTotp = vazioAusente(env.MACUXIERP_CHAVE_TOTP);
  let chaveTotp: Buffer | null = null;
  if (brutoTotp !== undefined) {
    chaveTotp = lerChaveMestra('MACUXIERP_CHAVE_TOTP', brutoTotp);
  } else if (senhaConfig !== null) {
    // ADR 0012 §7-A §1: falha cedo com MACUXIERP_SENHA_CONFIG sem MACUXIERP_CHAVE_TOTP, citando só o nome da variável.
    throw new Error('configuração inválida: MACUXIERP_CHAVE_TOTP (obrigatória quando MACUXIERP_SENHA_CONFIG está definida)');
  }
  const emailEnvArquivo = e.MACUXIERP_EMAIL_ENV_ARQUIVO ?? null;
  const email =
    emailEnvArquivo && !vazioAusente(env.MACUXI_EMAIL_TRANSPORTE) && !vazioAusente(env.MACUXI_SMTP_HOST)
      ? lerConfigEmailDeArquivo(emailEnvArquivo)
      : lerConfigEmail(env);
  return {
    jwtSegredo: e.MACUXIERP_JWT_SEGREDO,
    porta: e.MACUXIERP_PORTA,
    host: e.MACUXIERP_HOST,
    versao: e.MACUXIERP_VERSAO,
    cookieSeguro: e.MACUXIERP_COOKIE_SEGURO === '1',
    poolMax: e.MACUXIERP_PG_POOL,
    chaveA1,
    chaveIntegracao: chaveIntegracaoDoAmbiente(env), // inválida: ErroCifra que cita só o nome da variável
    pepperEntrada: lerPepperEntrada(env),
    segredoBff: e.MACUXIERP_SEGREDO_BFF ?? null,
    senhaConfig,
    chaveTotp,
    chaveMail: chaveMailDoAmbiente(env),
    chaveIa: chaveIaDoAmbiente(env),
    planosAtivos: planosLigados(env),
    dbctlSocket: e.MACUXIERP_DBCTL_SOCKET ?? null,
    ...(e.MACUXIERP_SETUP_DIR ? { setupDir: e.MACUXIERP_SETUP_DIR } : {}),
    ...(env.MACUXI_MODO_SETUP === '1' || env.MACUXIERP_MODO_SETUP === '1' ? { modoSetupForcado: true } : {}),
    ...(emailEnvArquivo ? { emailEnvArquivo } : {}),
    email: email.email,
    avisos: email.avisos,
  };
}
