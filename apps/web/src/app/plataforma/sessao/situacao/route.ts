import { responderSituacao } from '@/lib/sessao-rotas';

/** Situação da sessão do /config para o aviso de inatividade (T-0141). Sob `/plataforma` por causa do path do cookie. */
export const dynamic = 'force-dynamic';
export const GET = () => responderSituacao('config');
