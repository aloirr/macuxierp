import { CODIGO_TROCAR_SENHA, type EuPlataforma } from '@macuxierp/platform-sdk';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { euPlataforma } from './api';
import { ConfigNaoAutenticado, ConfigSemPermissao, ErroPlataforma } from './erros';
import { ROTA_ENCERRAR, ROTA_SEGUNDO_FATOR, ROTA_SENHA, tokenConfig } from './sessao';
import { temRefreshBko } from '../sessao';

export interface SessaoPlataformaOpcional {
  token: string;
  eu: EuPlataforma;
}

/**
 * Lê a sessão de plataforma (`mx_config`) de forma opcional nas telas canônicas do BKO
 * (`/empresa/dados-cadastrais`, `/empresa/licencas`, `/empresa/integracao`, `/perfil`):
 * - Sem `mx_config`: retorna `null` sem chamar a API;
 * - Com `mx_config` válido: devolve `{ token, eu }` (reutilizado no mesmo request via `cache`);
 * - Com pendência de senha/2FA na plataforma: redireciona para o fluxo correspondente;
 * - Em 401/403: mantém o usuário BKO real (`mx_refresh`) operando normalmente (`null`) e encerra o Superadmin puro.
 */
export const lerSessaoPlataformaOpcional = cache(async (): Promise<SessaoPlataformaOpcional | null> => {
  const token = await tokenConfig();
  if (!token) return null;
  let eu: EuPlataforma;
  try {
    eu = await euPlataforma(token);
  } catch (e) {
    if (e instanceof ErroPlataforma && e.codigo === CODIGO_TROCAR_SENHA) redirect(ROTA_SENHA);
    if (e instanceof ErroPlataforma && e.status === 401 && e.codigo === 'SEGUNDO_FATOR_PENDENTE') redirect(ROTA_SEGUNDO_FATOR);
    if (e instanceof ConfigNaoAutenticado || e instanceof ConfigSemPermissao) {
      if (await temRefreshBko()) return null;
      redirect(ROTA_ENCERRAR);
    }
    if (await temRefreshBko()) return null;
    throw e;
  }
  if (eu.deve_trocar_senha) redirect(ROTA_SENHA);
  if (eu.segundo_fator_pendente || eu.proximo_passo === 'cadastrar_totp' || eu.proximo_passo === 'segundo_fator') {
    redirect(ROTA_SEGUNDO_FATOR);
  }
  return { token, eu };
});
