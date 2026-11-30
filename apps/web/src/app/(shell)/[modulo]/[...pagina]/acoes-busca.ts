'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ApiIndisponivel, NaoAutenticado, SemPermissao, getValidado } from '@/lib/api';
import { ROTA_SENHA, TrocarSenhaPendente } from '@/lib/troca-pendente';
import { temAcessoAoModulo } from '@/lib/acesso-modulo';
import { SESSAO_EXPIRADA } from '@/lib/descritor/escrita';
import { SEM_RESPOSTA } from '@/lib/textos';
import { RespostaFonte, opcoesDaResposta, type Opcao } from '@/lib/descritor/fontes';
import { caminhoDaBusca, fonteComBusca } from '@/lib/descritor/busca';
import { COOKIE_ACESSO, contexto } from '@/lib/sessao';

export type ResultadoBusca = { ok: true; opcoes: Opcao[] } | { ok: false; mensagem: string };

/**
 * Sugestões do seletor com busca (T-0150): `GET /v1/cadastros/<produtos|clientes>?busca=<texto>&limite=20` com o token do cookie
 * httpOnly. Só essas duas fontes e só de 2 caracteres em diante; confere licença do cadastros e `cadastros.ver` antes (a API revalida, RN-CORE-02).
 * O rótulo segue o perfil (o vendedor não vê documento de cliente, LGPD). Nada do texto digitado vai a log.
 */
export async function buscarOpcoes(fonte: string, texto: string): Promise<ResultadoBusca> {
  const caminho = typeof fonte === 'string' && typeof texto === 'string' && fonteComBusca(fonte) ? caminhoDaBusca(fonte, texto) : null;
  if (caminho === null) return { ok: true, opcoes: [] };
  if (!(await temAcessoAoModulo('cadastros', 'cadastros.ver'))) return { ok: false, mensagem: 'Seu perfil não pode ver estes dados.' };
  const acesso = (await cookies()).get(COOKIE_ACESSO)?.value;
  if (!acesso) return { ok: false, mensagem: SESSAO_EXPIRADA };
  const { eu } = await contexto();
  try {
    return { ok: true, opcoes: opcoesDaResposta(fonte, await getValidado(caminho, RespostaFonte, acesso, 'busca', true), eu.usuario.perfil) };
  } catch (e) {
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof NaoAutenticado) return { ok: false, mensagem: SESSAO_EXPIRADA };
    if (e instanceof SemPermissao) return { ok: false, mensagem: 'Seu perfil não pode ver estes dados.' };
    if (e instanceof ApiIndisponivel) return { ok: false, mensagem: SEM_RESPOSTA };
    return { ok: false, mensagem: 'Não foi possível buscar agora.' };
  }
}
