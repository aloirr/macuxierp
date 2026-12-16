/**
 * `RepositorioAuth` no PostgreSQL (migrações 0002 e 0004 do `db/`). Tudo roda na transação do `BancoPg` no papel
 * `macuxierp_app`: o login acha a conta por `plataforma.conta_por_email()` (0079, ADR 0021; sem tenant na transação) e o
 * resto passa pela RLS do tenant (`app.tenant_id`). O e-mail chega normalizado (minúsculas, sem espaços), como a tabela guarda.
 */
import type { Transacao } from '@macuxierp/platform-sdk';
import type { ContaPorEmail, FilialAuth, RepositorioAuth, SessaoRefresh, TenantAuth, ToqueSessao, UsuarioAuth } from './portas';

const USUARIO = `id, tenant_id, nome, email, senha_hash, perfil, filial_ids, ativo, falhas_login, bloqueado_ate, deve_trocar_senha,
  senha_temporaria_hash, senha_temporaria_expira_em, ultimo_acesso_em, foto_data_url,
  to_char(data_nascimento, 'YYYY-MM-DD') AS data_nascimento, email_recuperacao, recuperacao_falhas, recuperacao_bloqueado_ate`;
const SESSAO = 'id, tenant_id, usuario_id, familia, refresh_hash, expira_em, revogada_em, iniciada_em, ultimo_uso_em';

/** Linha crua da `plataforma.conta_por_email` (0079): `suspensa` boolean ou, conforme a versão da função, `situacao_tenant`. */
export interface LinhaContaPorEmail {
  tipo: unknown;
  tenant_id: unknown;
  suspensa?: unknown;
  situacao_tenant?: unknown;
}

/**
 * Mapeia a linha da `conta_por_email` para a `ContaPorEmail`. Aceita os dois formatos da coluna da empresa suspensa
 * (`suspensa = true` ou `situacao_tenant = 'suspensa'`); linha fora do formato (tipo desconhecido, usuário sem tenant) =
 * nenhuma conta, que dá a mesma falha neutra do e-mail inexistente.
 */
export function contaDaLinha(l: LinhaContaPorEmail | null | undefined): ContaPorEmail | null {
  if (!l) return null;
  if (l.tipo === 'superadmin') return { tipo: 'superadmin', tenant_id: null, suspensa: false };
  if (l.tipo !== 'usuario' || typeof l.tenant_id !== 'string' || l.tenant_id === '') return null;
  return { tipo: 'usuario', tenant_id: l.tenant_id, suspensa: l.suspensa === true || l.situacao_tenant === 'suspensa' };
}

const primeira = async <L>(linhas: Promise<L[]>): Promise<L | null> => (await linhas)[0] ?? null;

export class RepositorioAuthPg implements RepositorioAuth {
  async contaPorEmail(tx: Transacao, email: string) {
    // A 0079 devolve no máximo uma linha de cada tipo, o usuário antes do superadmin (ADR 0021 §7, opção A); a ordem e o
    // LIMIT aqui garantem a regra mesmo se a função devolver as duas.
    const sql = "SELECT * FROM plataforma.conta_por_email($1) ORDER BY (tipo = 'usuario') DESC LIMIT 1";
    return contaDaLinha(await primeira(tx.consultar<LinhaContaPorEmail>(sql, [email])));
  }

  tenantPorId(tx: Transacao, id: string) {
    return primeira(
      tx.consultar<TenantAuth>(
        'SELECT id, slug, nome AS razao_social, fuso, situacao FROM plataforma.tenant WHERE id = $1 AND deleted_at IS NULL',
        [id],
      ),
    );
  }

  /**
   * RN-CORE-46 (ADR 0025 §7): o usuário sem acesso ao sistema não entra nem recebe senha temporária; para o login e o
   * "Esqueci a senha" ele não existe, com a mesma resposta da credencial inválida (a 0097 já filtra a `conta_por_email`).
   */
  usuarioPorEmail(tx: Transacao, email: string) {
    return primeira(tx.consultar<UsuarioAuth>(`SELECT ${USUARIO} FROM plataforma.usuario WHERE email = $1 AND acessa_sistema AND deleted_at IS NULL`, [email]));
  }

  usuarioPorId(tx: Transacao, id: string) {
    return primeira(tx.consultar<UsuarioAuth>(`SELECT ${USUARIO} FROM plataforma.usuario WHERE id = $1 AND deleted_at IS NULL`, [id]));
  }

  async filiaisPorIds(tx: Transacao, ids: readonly string[]) {
    if (ids.length === 0) return [];
    const linhas = await tx.consultar<FilialAuth>('SELECT id, tenant_id, nome, cnpj FROM cadastros.filial_resumo WHERE id = ANY($1::uuid[])', [ids]);
    return ids.flatMap((id) => linhas.filter((f) => f.id === id));
  }

  filiaisDoTenant(tx: Transacao) {
    return tx.consultar<FilialAuth>('SELECT id, tenant_id, nome, cnpj FROM cadastros.filial_resumo ORDER BY nome, id');
  }

  async registrarFalha(tx: Transacao, usuarioId: string, falhas: number, bloqueadoAte: Date | null) {
    await tx.consultar('UPDATE plataforma.usuario SET falhas_login = $2, bloqueado_ate = $3 WHERE id = $1', [usuarioId, falhas, bloqueadoAte]);
  }

  async registrarAcesso(tx: Transacao, usuarioId: string, agora: Date) {
    await tx.consultar('UPDATE plataforma.usuario SET falhas_login = 0, bloqueado_ate = NULL, ultimo_acesso_em = $2 WHERE id = $1', [usuarioId, agora]);
  }

  async criarSessao(tx: Transacao, s: SessaoRefresh) {
    await tx.consultar(
      `INSERT INTO plataforma.sessao (${SESSAO}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [s.id, s.tenant_id, s.usuario_id, s.familia, s.refresh_hash, s.expira_em, s.revogada_em, s.iniciada_em, s.ultimo_uso_em],
    );
  }

  sessaoPorHash(tx: Transacao, refreshHash: string) {
    return primeira(tx.consultar<SessaoRefresh>(`SELECT ${SESSAO} FROM plataforma.sessao WHERE refresh_hash = $1`, [refreshHash]));
  }

  async revogarSessao(tx: Transacao, id: string, agora: Date) {
    await tx.consultar('UPDATE plataforma.sessao SET revogada_em = $2 WHERE id = $1 AND revogada_em IS NULL', [id, agora]);
  }

  async revogarFamilia(tx: Transacao, familia: string, agora: Date) {
    await tx.consultar('UPDATE plataforma.sessao SET revogada_em = $2 WHERE familia = $1 AND revogada_em IS NULL', [familia, agora]);
  }

  /**
   * Consumo atômico e de uso único (T-0076): no READ COMMITTED, quem perde a corrida espera o lock, reavalia o WHERE
   * na linha nova, vê o hash nulo e sai sem linha. Zera também a trava (hotfix).
   */
  async consumirTemporaria(tx: Transacao, usuarioId: string) {
    const linhas = await tx.consultar<{ id: string }>(
      `UPDATE plataforma.usuario SET senha_temporaria_hash = NULL, senha_temporaria_expira_em = NULL, deve_trocar_senha = true,
          falhas_login = 0, bloqueado_ate = NULL
        WHERE id = $1 AND senha_temporaria_hash IS NOT NULL AND senha_temporaria_expira_em > now()
        RETURNING id`,
      [usuarioId],
    );
    return linhas.length === 1;
  }

  async trocarSenha(tx: Transacao, usuarioId: string, senhaHash: string) {
    await tx.consultar(
      'UPDATE plataforma.usuario SET senha_hash = $2, deve_trocar_senha = false, senha_temporaria_hash = NULL, senha_temporaria_expira_em = NULL WHERE id = $1',
      [usuarioId, senhaHash],
    );
  }

  /** `plataforma.sessao_tocar` (0094; SECURITY INVOKER, RLS do tenant): sempre uma linha; os intervalos vêm do SDK. */
  async tocarSessao(tx: Transacao, familia: string, contarUso: boolean, limites: { ociosidadeMs: number; maximoMs: number }) {
    const [l] = await tx.consultar<ToqueSessao>(
      `SELECT estado, iniciada_em, ultimo_uso_em, agora
         FROM plataforma.sessao_tocar($1::uuid, $2, make_interval(secs => $3::double precision), make_interval(secs => $4::double precision))`,
      [familia, contarUso, limites.ociosidadeMs / 1000, limites.maximoMs / 1000],
    );
    if (!l) throw new Error('sessao_tocar sem linha');
    return l;
  }

  async revogarOutrasSessoes(tx: Transacao, usuarioId: string, exceto: string | null, agora: Date) {
    const linhas = await tx.consultar<{ id: string }>(
      `UPDATE plataforma.sessao SET revogada_em = $3
       WHERE usuario_id = $1 AND revogada_em IS NULL AND ($2::uuid IS NULL OR familia <> $2::uuid) RETURNING id`,
      [usuarioId, exceto, agora],
    );
    return linhas.length;
  }

  async revogarExcessoSessoes(tx: Transacao, usuarioId: string, manterMaximo: number, excetoFamilia: string, agora: Date) {
    const linhas = await tx.consultar<{ familia: string }>(
      `WITH familias_vivas AS (
         SELECT familia
           FROM plataforma.sessao
          WHERE usuario_id = $1
            AND revogada_em IS NULL
            AND expira_em > $4
            AND familia <> $3::uuid
          GROUP BY familia
          ORDER BY max(iniciada_em) DESC, max(created_at) DESC, familia DESC
         OFFSET $2
       )
       UPDATE plataforma.sessao s
          SET revogada_em = $4
         FROM familias_vivas f
        WHERE s.usuario_id = $1
          AND s.familia = f.familia
          AND s.revogada_em IS NULL
       RETURNING s.familia`,
      [usuarioId, Math.max(0, manterMaximo), excetoFamilia, agora],
    );
    return [...new Set(linhas.map((l) => l.familia))];
  }

  async atualizarFotoPerfil(tx: Transacao, usuarioId: string, fotoDataUrl: string | null) {
    await tx.consultar('UPDATE plataforma.usuario SET foto_data_url = $2 WHERE id = $1 AND deleted_at IS NULL', [usuarioId, fotoDataUrl]);
  }

  async registrarFalhaRecuperacao(tx: Transacao, usuarioId: string) {
    const [l] = await tx.consultar<{
      recuperacao_falhas: number;
      recuperacao_bloqueado_ate: Date | string | null;
    }>(
      `UPDATE plataforma.usuario
          SET recuperacao_falhas = CASE
                WHEN recuperacao_bloqueado_ate IS NOT NULL AND recuperacao_bloqueado_ate <= now() THEN 1
                ELSE recuperacao_falhas + 1
              END,
              recuperacao_bloqueado_ate = CASE
                WHEN (
                  CASE
                    WHEN recuperacao_bloqueado_ate IS NOT NULL AND recuperacao_bloqueado_ate <= now() THEN 1
                    ELSE recuperacao_falhas + 1
                  END
                ) >= 5 THEN now() + interval '15 minutes'
                WHEN recuperacao_bloqueado_ate IS NOT NULL AND recuperacao_bloqueado_ate <= now() THEN NULL
                ELSE recuperacao_bloqueado_ate
              END
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING recuperacao_falhas, recuperacao_bloqueado_ate`,
      [usuarioId],
    );
    return l
      ? {
          recuperacao_falhas: Number(l.recuperacao_falhas),
          recuperacao_bloqueado_ate: l.recuperacao_bloqueado_ate ? new Date(l.recuperacao_bloqueado_ate) : null,
        }
      : { recuperacao_falhas: 0, recuperacao_bloqueado_ate: null };
  }

  async limparFalhasRecuperacao(tx: Transacao, usuarioId: string) {
    await tx.consultar(
      'UPDATE plataforma.usuario SET recuperacao_falhas = 0, recuperacao_bloqueado_ate = NULL WHERE id = $1 AND deleted_at IS NULL',
      [usuarioId],
    );
  }

  async salvarEmailRecuperacao(tx: Transacao, usuarioId: string, emailRecuperacao: string) {
    await tx.consultar(
      'UPDATE plataforma.usuario SET email_recuperacao = $2, recuperacao_falhas = 0, recuperacao_bloqueado_ate = NULL WHERE id = $1 AND deleted_at IS NULL',
      [usuarioId, emailRecuperacao.trim().toLowerCase()],
    );
  }
}
