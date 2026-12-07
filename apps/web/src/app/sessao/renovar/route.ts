import { CODIGO_TROCAR_SENHA, COOKIE_CONFIG } from '@macuxierp/platform-sdk';
import { NextResponse, type NextRequest } from 'next/server';
import { ApiIndisponivel, buscarEu, renovarComMotivo } from '@/lib/api';
import { emitirTokenEmpresaPlataforma } from '@/lib/config/api';
import { COOKIE_CONFIG_WEB, ROTA_SEGUNDO_FATOR, ROTA_SENHA as ROTA_SENHA_CONFIG } from '@/lib/config/constantes';
import { ConfigIndisponivel, ConfigNaoAutenticado, ErroPlataforma } from '@/lib/config/erros';
import { apagarCookieConfigNaResposta } from '@/lib/config/sessao';
import { redirecionar } from '@/lib/redirecionar';
import { ROTA_LOGIN } from '@/lib/rota-login';
import { COOKIE_ACESSO, COOKIE_FILIAL, COOKIE_REFRESH, destinoSeguro, opcoesAcesso, opcoesAcessoComTtl, opcoesLongas } from '@/lib/sessao';
import { avisoDoMotivo } from '@/lib/sessao-expirada';
import { consultarSessao } from '@/lib/sessao-situacao';

/** Rotas internas de autenticação/sessão que nunca devem ser usadas como destino de retorno (evita loops). */
function ehRotaInternaSessao(caminho: string): boolean {
  const pathname = caminho.split('?')[0]?.split('#')[0] ?? '';
  const normalizado = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return (
    normalizado === '/login' ||
    normalizado.startsWith('/login/') ||
    normalizado === '/sessao' ||
    normalizado.startsWith('/sessao/') ||
    normalizado === '/plataforma/sessao' ||
    normalizado.startsWith('/plataforma/sessao/') ||
    normalizado === '/plataforma/segundo-fator' ||
    normalizado.startsWith('/plataforma/segundo-fator/') ||
    normalizado === '/senha' ||
    normalizado.startsWith('/senha/') ||
    normalizado === '/plataforma/senha' ||
    normalizado.startsWith('/plataforma/senha/')
  );
}

function normalizarCabecalhoHost(valor: string | null | undefined): string | null {
  const primeiro = valor?.split(',')[0]?.trim().toLowerCase();
  return primeiro && primeiro.length > 0 ? primeiro : null;
}

function hostDaRequisicao(req: NextRequest): string | null {
  const bruto =
    normalizarCabecalhoHost(req.headers?.get?.('x-forwarded-host')) ??
    normalizarCabecalhoHost(req.headers?.get?.('host')) ??
    normalizarCabecalhoHost(req.nextUrl?.host);
  if (!bruto) return null;
  const proto = normalizarCabecalhoHost(req.headers?.get?.('x-forwarded-proto')) ?? (req.nextUrl?.protocol?.replace(/:$/, '') || 'https');
  try {
    return new URL(`${proto === 'http' ? 'http' : 'https'}://${bruto}`).host.toLowerCase();
  } catch {
    return bruto;
  }
}

/**
 * Extrai `pathname + search` do cabeçalho `Referer` apenas quando o host coincide com o da requisição
 * (ou quando é caminho relativo interno) e fora de rotas internas de autenticação/sessão — prevenindo open-redirect e loops.
 */
function destinoDoReferer(req: NextRequest): string {
  const referer = req.headers?.get?.('referer')?.trim();
  if (!referer) return '/';

  if (referer.startsWith('/') && !referer.startsWith('//')) {
    const relativo = destinoSeguro(referer);
    return ehRotaInternaSessao(relativo) ? '/' : relativo;
  }

  try {
    const url = new URL(referer);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return '/';
    const hostEsperado = hostDaRequisicao(req);
    if (!hostEsperado || url.host.toLowerCase() !== hostEsperado) return '/';
    const candidato = destinoSeguro(`${url.pathname}${url.search}`);
    return ehRotaInternaSessao(candidato) ? '/' : candidato;
  } catch {
    return '/';
  }
}

/**
 * Acesso vencido:
 * - Com `mx_refresh` (BKO): troca o refresh por novo acesso + refresh e volta ao destino;
 * - Sem `mx_refresh`, com `mx_config` válido (Superadmin unificado, Fase ERP-1C): renova `mx_acesso` efêmero via
 *   `POST /v1/plataforma/auth/token-empresa` (sem gravar `mx_refresh`) e volta ao destino;
 * - Sem sessão válida: limpa cookies e vai ao login.
 */
export async function GET(req: NextRequest) {
  const destinoParam = req.nextUrl?.searchParams?.get('destino')?.trim();
  const destino = destinoParam ? destinoSeguro(destinoParam) : destinoDoReferer(req);
  const refresh = req.cookies.get(COOKIE_REFRESH)?.value;
  const todosConfig = typeof req.cookies.getAll === 'function' ? req.cookies.getAll(COOKIE_CONFIG_WEB).map((c) => c.value).filter(Boolean) : [];
  const config = todosConfig.at(-1) ?? req.cookies.get(COOKIE_CONFIG_WEB)?.value;
  const aoLogin = (aviso?: string, limparConfig = false) => {
    const r = redirecionar(aviso ? `${ROTA_LOGIN}?aviso=${aviso}` : ROTA_LOGIN);
    r.cookies.delete(COOKIE_ACESSO);
    r.cookies.delete(COOKIE_REFRESH);
    if (limparConfig) {
      r.cookies.delete(COOKIE_FILIAL);
      apagarCookieConfigNaResposta(r);
    }
    return r;
  };

  if (refresh) {
    try {
      const nova = await renovarComMotivo(refresh);
      if (!nova) return aoLogin();
      if ('expirou' in nova) return aoLogin(avisoDoMotivo(nova.expirou)); // 401 SESSAO_EXPIRADA: o login mostra a mensagem do motivo
      await buscarEu(nova.acesso); // evita laço de redirecionamento se o token novo também for recusado
      const r = redirecionar(destino);
      r.cookies.set(COOKIE_ACESSO, nova.acesso, opcoesAcesso);
      r.cookies.set(COOKIE_REFRESH, nova.refresh, opcoesLongas);
      return r;
    } catch (e) {
      if (e instanceof ApiIndisponivel) return new NextResponse('Serviço indisponível. Tente novamente em instantes.', { status: 503 });
      return aoLogin();
    }
  }

  if (config) {
    try {
      const novo = await emitirTokenEmpresaPlataforma(config);
      await buscarEu(novo.token_acesso); // evita laço de redirecionamento se o token efêmero também for recusado
      const r = redirecionar(destino);
      r.cookies.set(COOKIE_ACESSO, novo.token_acesso, opcoesAcessoComTtl(novo.expira_em_segundos));
      return r;
    } catch (e) {
      if (e instanceof ConfigIndisponivel || e instanceof ApiIndisponivel) {
        return new NextResponse('Serviço indisponível. Tente novamente em instantes.', { status: 503 });
      }
      if (e instanceof ConfigNaoAutenticado) {
        const s = await consultarSessao('config', 'GET', `${COOKIE_CONFIG}=${config}`).catch(() => null);
        return aoLogin(s?.tipo === 'expirou' ? avisoDoMotivo(s.motivo) : undefined, true);
      }
      if (e instanceof ErroPlataforma) {
        if (e.codigo === CODIGO_TROCAR_SENHA) return redirecionar(ROTA_SENHA_CONFIG);
        if (e.status === 401 && e.codigo === 'SEGUNDO_FATOR_PENDENTE') return redirecionar(ROTA_SEGUNDO_FATOR);
        // Sem empresa ativa cadastrada (404) ou empresa encerrada (403): mantém mx_config vivo e preserva rotas /plataforma/*.
        if (e.status === 404 || e.status === 403) {
          const r = redirecionar(destino.startsWith('/plataforma/') ? destino : '/');
          r.cookies.delete(COOKIE_ACESSO);
          r.cookies.delete(COOKIE_FILIAL);
          return r;
        }
      }
      return aoLogin(undefined, true);
    }
  }

  return aoLogin();
}
