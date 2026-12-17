import { CODIGO_TROCAR_SENHA } from '@macuxierp/platform-sdk';
import type { NextRequest } from 'next/server';
import { definirEmpresaAtivaPlataforma, emitirTokenEmpresaPlataforma } from '@/lib/config/api';
import { ROTA_ACESSO_INDISPONIVEL } from '@/lib/config/constantes';
import { ConfigNaoAutenticado, ConfigSemPermissao, ErroPlataforma } from '@/lib/config/erros';
import { ROTA_ENCERRAR, ROTA_SEGUNDO_FATOR, ROTA_SENHA, tokenConfig } from '@/lib/config/sessao';
import { redirecionar } from '@/lib/redirecionar';
import { ROTA_LOGIN } from '@/lib/rota-login';
import { COOKIE_ACESSO, COOKIE_FILIAL, destinoSeguro, opcoesAcessoComTtl, temRefreshBko } from '@/lib/sessao';
import { UUID_COMPLETO } from '@/lib/uuid';

const DESTINO_PADRAO = '/empresa/dados-cadastrais';
const DESTINOS_PERMITIDOS = [
  '/empresa/dados-cadastrais',
  '/empresa/integracao',
  '/empresa/licencas',
  '/acesso/usuarios',
  '/cadastros/filiais',
] as const;

/** Aceita apenas caminhos canônicos da empresa no BKO (com query opcional, ex.: `?aba=api` ou `?criada=1`), evitando redirect aberto. */
export function destinoEmpresaSeguro(raw: string | null | undefined): string {
  const seguro = destinoSeguro(raw);
  const caminho = seguro.split(/[?#]/)[0] ?? '';
  return DESTINOS_PERMITIDOS.includes(caminho as (typeof DESTINOS_PERMITIDOS)[number]) ? seguro : DESTINO_PADRAO;
}

/**
 * Route Handler de troca de empresa ativa via URL (Fase ERP-1D):
 * persiste `empresa_ativa = id` na API de plataforma, emite novo `mx_acesso` efêmero para o Superadmin
 * (limpando `mx_filial` anterior) e redireciona para a tela canônica do BKO (`/empresa/dados-cadastrais`,
 * `/empresa/integracao?aba=api`, `/empresa/licencas`, `/acesso/usuarios` ou `/cadastros/filiais`).
 */
export async function GET(req: NextRequest, contextoRota: { params: Promise<{ id: string }> }) {
  const { id } = await contextoRota.params;
  if (!UUID_COMPLETO.test(id)) return redirecionar('/plataforma');

  const destino = destinoEmpresaSeguro(req.nextUrl?.searchParams?.get('destino'));
  const token = await tokenConfig();
  if (!token) return redirecionar(ROTA_LOGIN);

  try {
    await definirEmpresaAtivaPlataforma(token, id);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) return redirecionar(ROTA_ENCERRAR);
    if (e instanceof ConfigSemPermissao) return redirecionar(ROTA_ACESSO_INDISPONIVEL);
    if (e instanceof ErroPlataforma) {
      if (e.codigo === CODIGO_TROCAR_SENHA) return redirecionar(ROTA_SENHA);
      if (e.status === 401 && e.codigo === 'SEGUNDO_FATOR_PENDENTE') return redirecionar(ROTA_SEGUNDO_FATOR);
    }
    return redirecionar('/plataforma');
  }

  const resposta = redirecionar(destino);
  if (!(await temRefreshBko())) {
    try {
      const emitido = await emitirTokenEmpresaPlataforma(token, id);
      resposta.cookies.set(COOKIE_ACESSO, emitido.token_acesso, opcoesAcessoComTtl(emitido.expira_em_segundos));
      resposta.cookies.delete(COOKIE_FILIAL);
    } catch {
      resposta.cookies.delete(COOKIE_ACESSO);
      resposta.cookies.delete(COOKIE_FILIAL);
    }
  }
  return resposta;
}
