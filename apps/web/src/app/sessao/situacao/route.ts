import { responderSituacao } from '@/lib/sessao-rotas';

/** Situação da sessão do BKO para o aviso de inatividade (T-0141). Em segundo plano: não conta como uso. */
export const dynamic = 'force-dynamic';
export const GET = () => responderSituacao('bko');
