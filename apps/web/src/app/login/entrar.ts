'use server';
import { LoginEntrada, textoMuitasTentativas } from '@macuxierp/platform-sdk';
import { buscarEu } from '@/lib/api';
import { euPlataforma } from '@/lib/config/api';
import { cookies } from 'next/headers';
import { COOKIE_CONFIG_WEB, opcoesConfig, ROTA_SEGUNDO_FATOR, ROTA_SENHA as ROTA_SENHA_CONFIG } from '@/lib/config/sessao';
import { registrarFalha } from '@/lib/falha-log';
import { loginUnico, type SessaoAberta } from '@/lib/login-unico';
import { contaBloqueada, TEXTOS_LOGIN, validarComSdk, type ErrosLogin } from '@/lib/login-regras';
import { COOKIE_ACESSO, COOKIE_FILIAL, COOKIE_REFRESH, emitirEGravarTokenEmpresa, opcoesAcesso, opcoesLongas } from '@/lib/sessao';
import { ROTA_SENHA } from '@/lib/troca-pendente';

/** Volta sempre com algo a mostrar ou, entrando, com o `entrou` (destino e rota). A senha nunca volta. */
export interface EstadoLogin {
  erro?: string;
  campos?: ErrosLogin;
  /** Conta bloqueada (ver `contaBloqueada`): a tela mostra o aviso e o "Recuperar a senha", sem `erro`. */
  bloqueada?: boolean;
  /** Login aceito: o cliente navega para `para`. Nunca carrega senha nem token. */
  entrou?: { destino: 'bko' | 'config'; para: string };
}

async function gravarSessao(s: SessaoAberta): Promise<void> {
  const jar = await cookies();
  if (s.destino === 'config') {
    jar.set(COOKIE_CONFIG_WEB, s.token, opcoesConfig(s.expira_em));
    // Evita que um mx_refresh residual de sessão BKO anterior conflite com o superadmin recém-autenticado.
    jar.delete?.(COOKIE_REFRESH);
  } else {
    jar.set(COOKIE_ACESSO, s.acesso, opcoesAcesso);
    jar.set(COOKIE_REFRESH, s.refresh, opcoesLongas);
  }
}

/**
 * Pós-login unificado (RN-CORE-13 + Fase ERP-1C):
 * - BKO: confere `deve_trocar_senha` em `/v1/auth/eu` (falha segue ao `/`).
 * - Plataforma (`config`): confere `deve_trocar_senha` e 2FA em `euPlataforma`. Se pronto e houver `empresa_ativa`
 *   (não encerrada), já emite e grava `mx_acesso` efêmero (sem `mx_refresh`) e navega para `/` (casca única).
 *   Se não houver nenhuma empresa cadastrada ainda, navega para `/` também (Tela de Início + menu `Plataforma`).
 */
async function resolverDestinoPosLogin(s: SessaoAberta): Promise<string> {
  if (s.destino === 'bko') {
    try {
      return (await buscarEu(s.acesso)).usuario.deve_trocar_senha === true ? ROTA_SENHA : '/';
    } catch {
      return '/';
    }
  }
  try {
    const eu = await euPlataforma(s.token);
    if (eu.deve_trocar_senha) return ROTA_SENHA_CONFIG;
    if (eu.segundo_fator_pendente || eu.proximo_passo === 'cadastrar_totp' || eu.proximo_passo === 'segundo_fator') {
      return ROTA_SEGUNDO_FATOR;
    }
    if (eu.empresa_ativa && eu.empresa_ativa.situacao !== 'encerrado') {
      await emitirEGravarTokenEmpresa(s.token, { empresaId: eu.empresa_ativa.id, limparFilial: true });
    } else {
      const jar = await cookies();
      jar.delete?.(COOKIE_ACESSO);
      jar.delete?.(COOKIE_FILIAL);
    }
  } catch {
    // Falha ao ler `euPlataforma` segue para `/`: a Casca cuida da guarda e da renovação.
  }
  return '/';
}

/**
 * Login único (T-0076, Fase ERP-1C): uma ação para empresa e superadmin, só com e-mail e senha (ADR 0021). Quem decide o destino é a API (`bko` ou `config`); o web grava os cookies e navega para `/` (ou troca de senha / 2FA quando pendentes). Nada de senha em log.
 */
export async function entrarAction(dados: FormData): Promise<EstadoLogin> {
  try {
    return await entrar(dados);
  } catch (e) {
    registrarFalha('login.acao', e); // exceção inesperada nunca vira "indisponível" sem rastro (só o tipo e o build, sem dado pessoal)
    return { erro: TEXTOS_LOGIN.indisponivel };
  }
}

async function entrar(dados: FormData): Promise<EstadoLogin> {
  const bruto = { email: String(dados.get('email') ?? ''), senha: String(dados.get('senha') ?? '') };
  const v = validarComSdk(LoginEntrada, ['email', 'senha'], bruto);
  if (!v.ok) return { campos: v.erros };
  const r = await loginUnico(v.dados);

  if (r.tipo === 'campos') return { campos: r.erros };
  if (contaBloqueada(r)) return { bloqueada: true };
  if (r.tipo === 'limite') return { erro: textoMuitasTentativas(r.retry_after_s) };
  if (r.tipo === 'recusado') return { erro: r.mensagem };
  if (r.tipo === 'indisponivel') return { erro: TEXTOS_LOGIN.indisponivel };
  if (r.tipo === 'suspensa') return { erro: TEXTOS_LOGIN.suspensa };
  if (r.tipo === 'credencial') return { erro: TEXTOS_LOGIN.credencial };
  await gravarSessao(r.sessao);
  const destino = r.sessao.destino;
  const para = await resolverDestinoPosLogin(r.sessao);
  return { entrou: { destino, para } };
}
