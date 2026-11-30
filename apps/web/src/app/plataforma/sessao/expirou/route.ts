import type { NextRequest } from 'next/server';
import { encerrarPorExpiracao } from '@/lib/sessao-rotas';

/** Fim da sessão do /config por inatividade ou limite (T-0141): apaga o cookie do portal e vai ao login com a mensagem. */
export const GET = (req: NextRequest) => encerrarPorExpiracao('config', req.nextUrl.searchParams.get('motivo'));
