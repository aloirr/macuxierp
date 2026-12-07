import { euPlataforma } from '@/lib/config/api';
import { COOKIE_CONFIG } from '@macuxierp/platform-sdk';
import { ConfigNaoAutenticado, ConfigSemPermissao } from '@/lib/config/erros';
import { apagarCookieConfigNaResposta, tokenConfig } from '@/lib/config/sessao';
import { COOKIE_ACESSO, COOKIE_FILIAL, temRefreshBko } from '@/lib/sessao';
import { ROTA_LOGIN } from '@/lib/rota-login';
import { avisoDoMotivo } from '@/lib/sessao-expirada';
import { consultarSessao } from '@/lib/sessao-situacao';
import { redirecionar } from '@/lib/redirecionar';

/**
 * Destino interno do 401/403 de página (um Server Component não apaga cookie). NÃO desloga por GET: só apaga o cookie do /config se a API
 * confirmar agora que a sessão é inválida (401) ou sem permissão (403); com sessão válida, volta ao início sem tocar no cookie.
 * O "Sair" do usuário é POST (server action em `(shell)/sair.ts` e `(portal)/sair.ts`). Location relativo (T-0021).
 */
export async function GET() {
  const token = await tokenConfig();
  if (!token) return redirecionar(ROTA_LOGIN);
  try {
    await euPlataforma(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado || e instanceof ConfigSemPermissao) {
      // O 401 do portal é neutro: a situação (em segundo plano) diz se foi inatividade ou limite, para o login mostrar a mensagem.
      const s =
        e instanceof ConfigNaoAutenticado
          ? await consultarSessao('config', 'GET', `${COOKIE_CONFIG}=${token}`).catch(() => null)
          : null;
      const r = redirecionar(s?.tipo === 'expirou' ? `${ROTA_LOGIN}?aviso=${avisoDoMotivo(s.motivo)}` : ROTA_LOGIN);
      if (!(await temRefreshBko())) {
        r.cookies.delete(COOKIE_ACESSO);
        r.cookies.delete(COOKIE_FILIAL);
      }
      // Sempre por último: mutações posteriores em r.cookies reconstroem Set-Cookie e apagam o header extra do legado /plataforma.
      apagarCookieConfigNaResposta(r);
      return r;
    }
  }
  return redirecionar('/'); // sessão válida (ou API fora do ar): nunca encerra por GET
}
