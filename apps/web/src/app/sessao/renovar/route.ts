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

/**
 * Acesso vencido:
 * - Com `mx_refresh` (BKO): troca o refresh por novo acesso + refresh e volta ao destino;
 * - Sem `mx_refresh`, com `mx_config` válido (Superadmin unificado, Fase ERP-1C): renova `mx_acesso` efêmero via
 *   `POST /v1/plataforma/auth/token-empresa` (sem gravar `mx_refresh`) e volta ao destino;
 * - Sem sessão válida: limpa cookies e vai ao login.
 */
export async function GET(req: NextRequest) {
  const destino = destinoSeguro(req.nextUrl?.searchParams?.get('destino'));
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
        // Sem empresa ativa cadastrada (404) ou empresa encerrada (403): mantém mx_config vivo e volta à raiz (Início + Plataforma).
        if (e.status === 404 || e.status === 403) {
          const r = redirecionar('/');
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
