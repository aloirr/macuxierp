import type { NextRequest } from 'next/server';
import { COOKIE_REFRESH } from '@/lib/sessao';
import { encerrarPorExpiracao } from '@/lib/sessao-rotas';

/** Fim da sessão do /config por inatividade ou limite (T-0141): apaga o cookie do portal (atual e legado) e vai ao login com a mensagem. */
export const GET = (req: NextRequest) =>
  encerrarPorExpiracao('config', req.nextUrl.searchParams.get('motivo'), {
    manterBko: Boolean(req.cookies.get(COOKIE_REFRESH)?.value),
  });
