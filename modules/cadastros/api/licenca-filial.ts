import {
  CODIGOS_ERRO_PLANOS,
  conferirNovoUsuario,
  ErroApi,
  MENSAGEM_TESTE_VENCIDO,
  mensagemLicencasEsgotadas,
  planosLigados,
} from '@macuxierp/platform-sdk';
import type { Repositorios } from './portas';

/**
 * RN-PLA-04 (T-0054, ADR 0022 §4): confere vaga de `filiais_emissoras` na mesma transação quando `MACUXIERP_PLANOS=1`.
 * Sem assinatura ou com bandeira desligada, nunca trava.
 */
export async function exigirVagaFilialEmissora(r: Repositorios, delta = 1): Promise<void> {
  if (!planosLigados() || delta <= 0 || !r.situacaoLicencas) return;
  const sit = await r.situacaoLicencas();
  const conf = conferirNovoUsuario(sit, { item: 'filiais_emissoras', delta });
  if (conf.ok) return;
  if (conf.codigo === CODIGOS_ERRO_PLANOS.testeVencido) {
    throw new ErroApi(422, CODIGOS_ERRO_PLANOS.testeVencido, MENSAGEM_TESTE_VENCIDO);
  }
  throw new ErroApi(422, CODIGOS_ERRO_PLANOS.licencasEsgotadas, mensagemLicencasEsgotadas('filiais_emissoras'), undefined, {
    item: conf.detalhes.item,
    contratado: conf.detalhes.contratado,
    em_uso: conf.detalhes.em_uso,
  });
}
