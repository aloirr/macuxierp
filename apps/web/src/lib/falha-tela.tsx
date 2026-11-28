import { redirect } from 'next/navigation';
import { ApiIndisponivel, DadosInvalidos, NaoAutenticado, SemPermissao } from './api';
import { ROTA_SENHA, TrocarSenhaPendente } from './troca-pendente';
import { TEXTO_SEM_PERMISSAO } from './telas/comum';
import { FalhaIndisponivel } from '@/components/falha-indisponivel';

/**
 * Falha de leitura numa tela do shell (RD-2441): sessão vencida e senha provisória resolvem com redirect; sem permissão e API fora do ar
 * (ou resposta fora do contrato) viram texto fixo, sem dado do registro. Erro que não é destes sobe.
 */
export function falhaDaTela(e: unknown): React.ReactElement {
  if (e instanceof NaoAutenticado) redirect('/sessao/renovar');
  if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
  if (e instanceof SemPermissao) return <p className="erro" role="alert">{TEXTO_SEM_PERMISSAO}</p>;
  if (e instanceof ApiIndisponivel || e instanceof DadosInvalidos) return <FalhaIndisponivel requestId={e instanceof ApiIndisponivel ? e.requestId : undefined} />;
  throw e;
}
