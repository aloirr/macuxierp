/**
 * Porta PostgreSQL da credencial unificada da API REST Central (migração 0122, ADR 0027 §9.2):
 * - `buscar`: chama `plataforma.api_autenticar(p_conector_id)` (SECURITY DEFINER, EXECUTE exclusivo de `macuxierp_app`,
 *   sem `app.tenant_id`, devolvendo apenas `tenant_id`, `credencial_id`, `chave_hmac` em hex e `escopos`);
 * - `registrarUso`: atualiza apenas `ultimo_uso_em` em `plataforma.api_credencial` na transação com RLS, usando
 *   `FOR UPDATE SKIP LOCKED` para nunca bloquear ou contender requisições concorrentes.
 */
import {
  INTERVALO_ULTIMO_USO_API_REST_S,
  type CredencialApiRestArmazenada,
  type PortaCredencialApiRest,
  type Transacao,
} from '@macuxierp/platform-sdk';

interface LinhaApiAutenticar {
  tenant_id: string;
  credencial_id: string;
  chave_hmac: string;
  escopos: string[] | null;
}

export class PortaCredencialApiRestPg implements PortaCredencialApiRest {
  async buscar(tx: Transacao, conectorId: string): Promise<CredencialApiRestArmazenada | null> {
    const [linha] = await tx.consultar<LinhaApiAutenticar>(
      'SELECT tenant_id, credencial_id, chave_hmac, escopos FROM plataforma.api_autenticar($1)',
      [conectorId],
    );
    if (!linha) return null;
    return {
      tenant_id: linha.tenant_id,
      credencial_id: linha.credencial_id,
      chave_hmac: linha.chave_hmac,
      escopos: Array.isArray(linha.escopos) ? linha.escopos : [],
    };
  }

  async registrarUso(tx: Transacao, credencialId: string, agora: Date): Promise<void> {
    await tx.consultar(
      `UPDATE plataforma.api_credencial
          SET ultimo_uso_em = $2
        WHERE id IN (
          SELECT id
            FROM plataforma.api_credencial
           WHERE id = $1
             AND (ultimo_uso_em IS NULL OR ultimo_uso_em < $2::timestamptz - make_interval(secs => $3))
           FOR UPDATE SKIP LOCKED
        )`,
      [credencialId, agora, INTERVALO_ULTIMO_USO_API_REST_S],
    );
  }
}
