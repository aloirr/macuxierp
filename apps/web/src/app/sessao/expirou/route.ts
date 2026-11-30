import type { NextRequest } from 'next/server';
import { encerrarPorExpiracao } from '@/lib/sessao-rotas';

/** Fim da sessão do BKO por inatividade ou limite (T-0141): apaga os cookies e vai ao login com a mensagem. */
export const GET = (req: NextRequest) => encerrarPorExpiracao('bko', req.nextUrl.searchParams.get('motivo'));
