/**
 * Porta da autenticação da `/entrada/v1` no PostgreSQL (T-0057 E3, B1): a `cadastros.entrada_autenticar` da 0071
 * (SECURITY DEFINER, só `macuxierp_app`) roda antes do tenant e devolve só tenant, credencial e o HMAC em hex.
 * T-0166 (IN2): o `ultimo_uso_em` (coluna da 0071 que nada gravava; o `macuxierp_app` só tem UPDATE dela), na transação
 * da rota, com a RLS do tenant.
 */
import { INTERVALO_ULTIMO_USO_ENTRADA_S, type CredencialEntradaArmazenada, type PortaCredencialEntrada, type Transacao } from '@macuxierp/platform-sdk';

export class PortaCredencialEntradaPg implements PortaCredencialEntrada {
  async buscar(tx: Transacao, conectorId: string): Promise<CredencialEntradaArmazenada | null> {
    const [linha] = await tx.consultar<CredencialEntradaArmazenada>(
      'SELECT tenant_id, credencial_id, chave_hmac FROM cadastros.entrada_autenticar($1)',
      [conectorId],
    );
    return linha ?? null;
  }

  async registrarUso(tx: Transacao, credencialId: string, agora: Date): Promise<void> {
    await tx.consultar(
      `UPDATE cadastros.entrada_credencial SET ultimo_uso_em = $2
        WHERE id = $1 AND (ultimo_uso_em IS NULL OR ultimo_uso_em < $2::timestamptz - make_interval(secs => $3))`,
      [credencialId, agora, INTERVALO_ULTIMO_USO_ENTRADA_S],
    );
  }
}
