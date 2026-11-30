import { CAMINHOS_EQUIPE_PLATAFORMA, PADRAO_UUID } from '@macuxierp/platform-sdk';

/**
 * Caminhos de `/v1/plataforma` do Acesso (T-0140-B). Fonte única da apps/web. Só `listar` já está no SDK; os demais seguem o
 * contrato fixado no briefing da rodada de 30/11/2026 e passam a `CAMINHOS_EQUIPE_PLATAFORMA` quando o PR do
 * engenheiro-software (SDK) entrar: então esta tabela vira só a leitura do SDK, sem mudar quem a usa.
 */
const idEquipe = (id: string): string => {
  if (!PADRAO_UUID.test(id)) throw new Error('id de equipe inválido'); // só UUID entra no caminho
  return id;
};

export const CAMINHOS_EQUIPE = Object.freeze({
  listar: CAMINHOS_EQUIPE_PLATAFORMA.listar,
  criar: '/equipe',
  editar: (id: string) => `/equipe/${idEquipe(id)}`,
  situacao: (id: string) => `/equipe/${idEquipe(id)}/situacao`,
  auditoria: '/equipe/auditoria',
});
