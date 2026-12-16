/**
 * Repositório PostgreSQL do core sobre a `Transacao` do tenant (RLS por `app.tenant_id`; as inserções usam
 * `plataforma.tenant_atual()`). Só o schema `core` e as tabelas da plataforma que o core administra (usuário,
 * licença, auditoria, arquivo). O certificado: o app nunca lê `pfx_cifrado` nem `senha_cifrada` (ADR 0005), então o
 * SELECT de resumo lista as colunas uma a uma.
 */
import { erros, FUSO_PADRAO, type Transacao } from '@macuxierp/platform-sdk';
import type { HierarquiaDoUsuario, ResumoUsuario } from '../contracts';
import { ORIGEM_CERTIFICADO_PADRAO } from '@macuxierp/platform-sdk/certificado-origem';
import { MENSAGEM_FUSO_INVALIDO } from '../domain/parametros-geral';
import { ehCodigoPerfilEmUso, ehEmailEmUso, ehExternalIdEmUso, ehNomePerfilEmUso, erroPgPlano, sqlstate } from './erro-pg';
import type {
  CandidatoSuperiorLinha,
  FiltroUsuarios,
  LinhaHistoricoSuperior,
  LinhaAmbiente,
  LinhaAuditoria,
  LinhaCertificado,
  LinhaEmpresa,
  LinhaExportacao,
  LinhaLicenca,
  LinhaUsuario,
  PatchUsuario,
  NovoCertificado,
  NovoUsuario,
  LinhaNotificacao,
  LinhaPerfilAcesso,
  NovoPerfilAcesso,
  EditarPerfilAcessoBanco,
  RepositorioCore,
} from './portas';

/** RN-CORE-05: texto fixo, sem eco do external_id. */
export const MENSAGEM_EXTERNAL_ID_EM_USO = 'O identificador externo já pertence a um usuário desta empresa (inclusive excluído)';

const COLUNAS_USUARIO =
  "id, nome, email::text AS email, perfil, filial_ids, ativo, external_id, acessa_sistema, telefone, to_char(data_nascimento, 'YYYY-MM-DD') AS data_nascimento, email_recuperacao, superior_id, ultimo_acesso_em, bloqueado_ate, updated_at";
const COLUNAS_CERTIFICADO = 'id, filial_id, titular, cnpj::text AS cnpj, valido_de, valido_ate, impressao_digital::text AS impressao_digital, ativo, origem';
const COLUNAS_EMPRESA = 'id, razao_social, nome_fantasia, cnpj::text AS cnpj, ie, updated_at';

/**
 * Concorrência otimista atômica: o token é o `updated_at` lido, com precisão de ms (o ISO do JS); o `updated_at` do banco
 * tem µs, então a comparação trunca para ms. O token vai na condição do próprio UPDATE (sem token, a escrita segue);
 * 0 linhas = alguém gravou no meio, e a rota responde 409.
 */
const igualToken = (n: number) => `date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $${n}::timestamptz)`;

/** Escapa `%`, `_` e `\` para o ILIKE da busca. */
const likeSeguro = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export class RepositorioCoreSql implements RepositorioCore {
  async empresa(tx: Transacao): Promise<LinhaEmpresa | null> {
    const [e] = await tx.consultar<LinhaEmpresa>(`SELECT ${COLUNAS_EMPRESA} FROM core.empresa WHERE deleted_at IS NULL`);
    return e ?? null;
  }

  async atualizarEmpresa(tx: Transacao, d: Pick<LinhaEmpresa, 'razao_social' | 'nome_fantasia' | 'ie'>, _agora?: Date, token?: Date): Promise<LinhaEmpresa | null> {
    const [e] = await tx.consultar<LinhaEmpresa>(
      `UPDATE core.empresa SET razao_social = $1, nome_fantasia = $2, ie = $3 WHERE deleted_at IS NULL AND ($4::timestamptz IS NULL OR ${igualToken(4)}) RETURNING ${COLUNAS_EMPRESA}`,
      [d.razao_social, d.nome_fantasia, d.ie, token ?? null],
    );
    return e ?? null;
  }

  async listarUsuarios(tx: Transacao, f: FiltroUsuarios): Promise<LinhaUsuario[]> {
    return tx.consultar<LinhaUsuario>(
      `SELECT ${COLUNAS_USUARIO} FROM plataforma.usuario
        WHERE deleted_at IS NULL AND ($1::boolean OR ativo)
          AND ($2::uuid IS NULL OR id > $2::uuid)
          AND ($3::text IS NULL OR nome ILIKE '%' || $3 || '%' OR email::text ILIKE '%' || $3 || '%')
          AND ($5::text IS NULL OR perfil = $5)
          AND ($6::uuid IS NULL OR superior_id = $6::uuid)
          AND ($7::boolean IS NULL OR acessa_sistema = $7)
          AND ($8::uuid[] IS NULL OR id = ANY($8::uuid[]))
        ORDER BY id LIMIT $4`,
      [f.inativos, f.cursor ?? null, f.busca ? likeSeguro(f.busca) : null, f.limite, f.perfil ?? null, f.superior_id ?? null, f.acessa_sistema ?? null, f.restrito_a ?? null],
    );
  }

  async hierarquias(tx: Transacao, ids: readonly string[]): Promise<HierarquiaDoUsuario[]> {
    if (ids.length === 0) return [];
    return tx.consultar<HierarquiaDoUsuario>(
      'SELECT h.usuario_id, h.perfil, h.superior_id, h.supervisor_id, h.gerente_id FROM unnest($1::uuid[]) AS i(id), LATERAL plataforma.hierarquia_do_usuario(i.id) AS h',
      [ids],
    );
  }

  async subordinados(tx: Transacao, usuarioId: string, perfil?: string): Promise<string[]> {
    const linhas = await tx.consultar<{ id: string }>(
      `SELECT s AS id FROM plataforma.subordinados($1::uuid) AS s
        WHERE $2::text IS NULL OR EXISTS (SELECT 1 FROM plataforma.usuario u WHERE u.id = s AND u.perfil = $2)`,
      [usuarioId, perfil ?? null],
    );
    return linhas.map((l) => l.id);
  }

  async contarSubordinadosDiretos(tx: Transacao, usuarioId: string): Promise<number> {
    const [r] = await tx.consultar<{ n: string }>('SELECT count(*)::text AS n FROM plataforma.usuario WHERE superior_id = $1 AND deleted_at IS NULL', [usuarioId]);
    return Number(r?.n ?? 0);
  }

  async resumos(tx: Transacao, ids: readonly string[]): Promise<ResumoUsuario[]> {
    if (ids.length === 0) return [];
    return tx.consultar<ResumoUsuario>('SELECT id, nome, external_id FROM plataforma.usuario WHERE id = ANY($1::uuid[])', [ids]);
  }

  async candidatosSuperior(tx: Transacao, perfis: readonly string[]): Promise<CandidatoSuperiorLinha[]> {
    if (perfis.length === 0) return [];
    return tx.consultar<CandidatoSuperiorLinha>(
      'SELECT id, nome, external_id, perfil FROM plataforma.usuario WHERE deleted_at IS NULL AND ativo AND perfil = ANY($1::text[]) ORDER BY nome, id',
      [perfis],
    );
  }

  async historicoSuperior(tx: Transacao, usuarioId: string, f: { limite: number; cursor?: string }): Promise<LinhaHistoricoSuperior[]> {
    // Só ids na tabela; o nome sai aqui, na leitura (ADR 0025 §8). Ordem: mais recente primeiro; cursor = id da última linha (uuid, como as outras listas).
    const linhas = await tx.consultar<{
      id: string; perfil: LinhaHistoricoSuperior['perfil']; alterado_em: Date; autor: string | null;
      de_id: string | null; de_nome: string | null; de_ext: string | null; para_id: string | null; para_nome: string | null; para_ext: string | null;
    }>(
      `SELECT h.id, h.perfil, h.alterado_em, a.nome AS autor,
              d.id AS de_id, d.nome AS de_nome, d.external_id AS de_ext, p.id AS para_id, p.nome AS para_nome, p.external_id AS para_ext
         FROM plataforma.usuario_superior_historico h
         LEFT JOIN plataforma.usuario a ON a.id = h.alterado_por
         LEFT JOIN plataforma.usuario d ON d.id = h.superior_de
         LEFT JOIN plataforma.usuario p ON p.id = h.superior_para
        WHERE h.usuario_id = $1 AND h.deleted_at IS NULL
          AND ($2::uuid IS NULL OR (h.alterado_em, h.id) < (SELECT c.alterado_em, c.id FROM plataforma.usuario_superior_historico c WHERE c.id = $2::uuid))
        ORDER BY h.alterado_em DESC, h.id DESC LIMIT $3`,
      [usuarioId, f.cursor ?? null, f.limite],
    );
    const resumo = (id: string | null, nome: string | null, ext: string | null): ResumoUsuario | null => (id ? { id, nome: nome ?? '', external_id: ext } : null);
    return linhas.map((l) => ({
      id: l.id,
      perfil: l.perfil,
      alterado_em: l.alterado_em,
      alterado_por_nome: l.autor,
      superior_de: resumo(l.de_id, l.de_nome, l.de_ext),
      superior_para: resumo(l.para_id, l.para_nome, l.para_ext),
    }));
  }

  async definirAutor(tx: Transacao, usuarioId: string): Promise<void> {
    await tx.consultar("SELECT set_config('app.usuario_id', $1, true)", [usuarioId]);
  }

  /**
   * RN-CORE-46: pela função `plataforma.garantir_vendedor_sem_acesso` (0102, SECURITY DEFINER; o worker não tem INSERT
   * em `plataforma.usuario`). Idempotente. MXU21 (formato) vira 422; MXU20 (sem tenant) e MXU22 (id de outro tenant)
   * viram erro interno com texto fixo: nem nome, nem external_id, nem id saem na mensagem.
   */
  async garantirVendedorSemAcesso(tx: Transacao, d: { id: string; nome: string; filial_id: string; external_id: string | null; ativo?: boolean }): Promise<void> {
    try {
      await tx.consultar('SELECT plataforma.garantir_vendedor_sem_acesso($1, $2, $3, $4, $5)', [d.id, d.nome, d.filial_id, d.external_id, d.ativo ?? true]);
    } catch (e) {
      const detalhe = (e as { detail?: unknown } | null)?.detail;
      if (sqlstate(e) === '23514' && detalhe === 'MXU21') throw erros.regra('RN-CORE-46', 'Os dados do vendedor foram recusados', { vendedor: 'Dados inválidos' });
      if (detalhe === 'MXU20' || detalhe === 'MXU22') throw new Error(`Falha ao garantir o vendedor sem acesso (${String(detalhe)})`);
      throw e;
    }
  }

  async usuarioPorId(tx: Transacao, id: string): Promise<LinhaUsuario | null> {
    const [u] = await tx.consultar<LinhaUsuario>(`SELECT ${COLUNAS_USUARIO} FROM plataforma.usuario WHERE id = $1 AND deleted_at IS NULL`, [id]);
    return u ?? null;
  }

  async usuarioPorEmail(tx: Transacao, email: string): Promise<LinhaUsuario | null> {
    const [u] = await tx.consultar<LinhaUsuario>(`SELECT ${COLUNAS_USUARIO} FROM plataforma.usuario WHERE email = $1 AND deleted_at IS NULL`, [email]);
    return u ?? null;
  }

  async usuarioPorExternalId(tx: Transacao, externalId: string): Promise<LinhaUsuario | null> {
    const [u] = await tx.consultar<LinhaUsuario>(`SELECT ${COLUNAS_USUARIO} FROM plataforma.usuario WHERE external_id = $1 AND deleted_at IS NULL`, [externalId]);
    return u ?? null;
  }

  async filiaisDoTenant(tx: Transacao, ids: readonly string[]): Promise<string[]> {
    const [r] = await tx.consultar<{ ids: string[] | null }>('SELECT plataforma.filiais_do_tenant($1::uuid[]) AS ids', [ids]);
    return r?.ids ?? [];
  }

  async criarUsuario(tx: Transacao, u: NovoUsuario): Promise<LinhaUsuario> {
    const [linha] = await tx
      .consultar<LinhaUsuario>(
      // T-0052: a senha inicial é provisória, então o primeiro acesso exige a troca.
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, filial_ids, ativo, external_id, deve_trocar_senha, acessa_sistema, telefone, data_nascimento, email_recuperacao, superior_id)
       VALUES ($1, plataforma.tenant_atual(), $2, $3, $4, $5, $6::uuid[], $7, $8, $4::text IS NOT NULL, $9, $10, $11::date, $12, $13) RETURNING ${COLUNAS_USUARIO}`,
      [
        u.id,
        u.email,
        u.nome,
        u.senha_hash,
        u.perfil,
        u.filial_ids,
        u.ativo,
        u.external_id,
        u.acessa_sistema ?? true,
        u.telefone ?? null,
        u.data_nascimento ?? null,
        u.email_recuperacao ?? null,
        u.superior_id ?? null,
      ],
    )
      .catch((e: unknown) => {
        // RN-CORE-18 (0079): o índice global pega o e-mail de outra empresa, que a RLS esconde da busca da rota.
        if (ehEmailEmUso(e)) throw erros.emailEmUso();
        // RN-CORE-05: o external_id de usuário excluído continua no índice; o reenvio é 409 (não reativa, não vira 500).
        if (ehExternalIdEmUso(e)) throw erros.conflito(MENSAGEM_EXTERNAL_ID_EM_USO);
        throw e;
      });
    if (!linha) throw new Error('plataforma.usuario: insert sem retorno');
    return linha;
  }

  /** 2A-02 (RN-CORE-17, RN-CORE-58): revoga todas as sessões vivas do usuário em `plataforma.sessao` na mesma transação (RLS isola o tenant). */
  async revogarSessoesUsuario(tx: Transacao, usuarioId: string): Promise<number> {
    const linhas = await tx.consultar<{ id: string }>(
      'UPDATE plataforma.sessao SET revogada_em = now() WHERE usuario_id = $1 AND revogada_em IS NULL RETURNING id',
      [usuarioId],
    );
    return linhas.length;
  }

  async atualizarUsuario(tx: Transacao, id: string, p: PatchUsuario, _agora?: Date, token?: Date): Promise<LinhaUsuario | null> {
    // Nulos explícitos (limpar telefone, data_nascimento, email_recuperacao, tirar o superior) vão por "tem a chave?" + valor; o resto segue o COALESCE.
    const [linha] = await tx.consultar<LinhaUsuario>(
      `UPDATE plataforma.usuario SET
         nome = COALESCE($2, nome), perfil = COALESCE($3, perfil), filial_ids = COALESCE($4::uuid[], filial_ids),
         ativo = COALESCE($5, ativo), email = COALESCE($6, email), acessa_sistema = COALESCE($7, acessa_sistema),
         telefone = CASE WHEN $8::boolean THEN $9 ELSE telefone END,
         superior_id = CASE WHEN $10::boolean THEN $11::uuid ELSE superior_id END,
         senha_hash = COALESCE($12, senha_hash), deve_trocar_senha = CASE WHEN $12::text IS NOT NULL THEN true ELSE deve_trocar_senha END,
         data_nascimento = CASE WHEN $13::boolean THEN $14::date ELSE data_nascimento END,
         email_recuperacao = CASE WHEN $15::boolean THEN $16 ELSE email_recuperacao END
       WHERE id = $1 AND deleted_at IS NULL AND ($17::timestamptz IS NULL OR ${igualToken(17)}) RETURNING ${COLUNAS_USUARIO}`,
      [
        id,
        p.nome ?? null,
        p.perfil ?? null,
        p.filial_ids ?? null,
        p.ativo ?? null,
        p.email ?? null,
        p.acessa_sistema ?? null,
        p.telefone !== undefined,
        p.telefone ?? null,
        p.superior_id !== undefined,
        p.superior_id ?? null,
        p.senha_hash ?? null,
        p.data_nascimento !== undefined,
        p.data_nascimento ?? null,
        p.email_recuperacao !== undefined,
        p.email_recuperacao ?? null,
        token ?? null,
      ],
    ).catch((e: unknown) => {
      if (ehEmailEmUso(e)) throw erros.emailEmUso();
      throw e;
    });
    if (linha && (p.ativo === false || p.acessa_sistema === false || p.senha_hash !== undefined)) {
      await this.revogarSessoesUsuario(tx, id);
    }
    return linha ?? null;
  }

  /** RN-CORE-17: Inativar não grava deleted_at (reversível); só o Excluir grava, e o e-mail volta a ficar livre (0078). */
  async excluirUsuario(tx: Transacao, id: string, _agora?: Date): Promise<LinhaUsuario | null> {
    const [linha] = await tx.consultar<LinhaUsuario>(
      `UPDATE plataforma.usuario SET ativo = false, deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING ${COLUNAS_USUARIO}`,
      [id],
    );
    if (linha) await this.revogarSessoesUsuario(tx, id);
    return linha ?? null;
  }

  /** RN-CORE-13 (0048). */
  async emitirSenhaTemporaria(tx: Transacao, usuarioId: string, hash: string, expiraEm: Date): Promise<void> {
    await tx.consultar('UPDATE plataforma.usuario SET senha_temporaria_hash = $2, senha_temporaria_expira_em = $3 WHERE id = $1', [usuarioId, hash, expiraEm]);
  }
  async hashDaSenha(tx: Transacao, usuarioId: string): Promise<string | null> {
    const [l] = await tx.consultar<{ senha_hash: string | null }>('SELECT senha_hash FROM plataforma.usuario WHERE id = $1 AND deleted_at IS NULL', [usuarioId]);
    return l?.senha_hash ?? null;
  }
  /** RN-CORE-13 (T-0083). */
  async cancelarSenhaTemporaria(tx: Transacao, usuarioId: string): Promise<boolean> {
    const linhas = await tx.consultar<{ id: string }>(
      'UPDATE plataforma.usuario SET senha_temporaria_hash = NULL, senha_temporaria_expira_em = NULL WHERE id = $1 AND senha_temporaria_hash IS NOT NULL RETURNING id',
      [usuarioId],
    );
    return linhas.length > 0;
  }
  async definirSenha(tx: Transacao, id: string, senhaHash: string): Promise<void> {
    // Nova senha provisória também zera a trava do login; T-0052: e exige a troca no próximo acesso; 0048: e descarta a temporária.
    // 2A-02: revoga todas as sessões vivas do usuário na mesma transação.
    const linhas = await tx.consultar<{ id: string }>(
      'UPDATE plataforma.usuario SET senha_hash = $2, deve_trocar_senha = true, falhas_login = 0, bloqueado_ate = NULL, senha_temporaria_hash = NULL, senha_temporaria_expira_em = NULL WHERE id = $1 AND deleted_at IS NULL RETURNING id',
      [id, senhaHash],
    );
    if (linhas.length > 0) await this.revogarSessoesUsuario(tx, id);
  }

  async travarAdministradoresAtivos(tx: Transacao): Promise<void> {
    // RN-CORE-01: trava os administradores ativos antes de contar. Ordem por id: duas transações travam na mesma ordem
    // (sem deadlock) e a segunda espera a primeira confirmar, então duas inativações simultâneas se serializam.
    await tx.consultar(`SELECT id FROM plataforma.usuario WHERE perfil = 'administrador' AND ativo AND deleted_at IS NULL ORDER BY id FOR UPDATE`);
  }

  async contarAdministradoresAtivos(tx: Transacao, exceto: string): Promise<number> {
    const [r] = await tx.consultar<{ n: string }>(
      `SELECT count(*)::text AS n FROM plataforma.usuario WHERE perfil = 'administrador' AND ativo AND deleted_at IS NULL AND id <> $1`,
      [exceto],
    );
    return Number(r?.n ?? 0);
  }

  async licencas(tx: Transacao): Promise<LinhaLicenca[]> {
    return tx.consultar<LinhaLicenca>('SELECT modulo, ativo, valido_ate FROM plataforma.tenant_modulo WHERE deleted_at IS NULL ORDER BY modulo');
  }

  async certificados(tx: Transacao, filialId?: string): Promise<LinhaCertificado[]> {
    return tx.consultar<LinhaCertificado>(
      `SELECT ${COLUNAS_CERTIFICADO} FROM core.certificado WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR filial_id = $1::uuid)
        ORDER BY ativo DESC, valido_ate DESC, id`,
      [filialId ?? null],
    );
  }

  async substituirCertificado(tx: Transacao, n: NovoCertificado, agora: Date): Promise<void> {
    await tx.consultar('UPDATE core.certificado SET ativo = false, substituido_em = $2 WHERE filial_id = $1 AND ativo AND deleted_at IS NULL', [n.filial_id, agora]);
    await tx.consultar(
      `INSERT INTO core.certificado (id, tenant_id, filial_id, titular, cnpj, valido_de, valido_ate, impressao_digital,
         pfx_cifrado, pfx_nonce, senha_cifrada, senha_nonce, chave_versao, origem)
       VALUES ($1, plataforma.tenant_atual(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [n.id, n.filial_id, n.titular, n.cnpj, n.valido_de, n.valido_ate, n.impressao_digital, n.pfx_cifrado, n.pfx_nonce, n.senha_cifrada, n.senha_nonce, n.chave_versao, n.origem ?? ORIGEM_CERTIFICADO_PADRAO],
    );
  }

  async ambientes(tx: Transacao, filialId?: string): Promise<LinhaAmbiente[]> {
    return tx.consultar<LinhaAmbiente>(
      `SELECT filial_id, ambiente, recado_aprovacao FROM core.ambiente_fiscal
        WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR filial_id = $1::uuid) ORDER BY filial_id`,
      [filialId ?? null],
    );
  }

  async gravarAmbiente(tx: Transacao, a: LinhaAmbiente & { ambiente: 'homologacao'; alterado_por: string }): Promise<void> {
    await tx.consultar(
      `INSERT INTO core.ambiente_fiscal (tenant_id, filial_id, ambiente, recado_aprovacao, alterado_por)
       VALUES (plataforma.tenant_atual(), $1, $2, $3, $4)
       ON CONFLICT (tenant_id, filial_id) DO UPDATE
         SET ambiente = EXCLUDED.ambiente, recado_aprovacao = EXCLUDED.recado_aprovacao, alterado_por = EXCLUDED.alterado_por, deleted_at = NULL`,
      [a.filial_id, a.ambiente, a.recado_aprovacao, a.alterado_por],
    );
  }

  async auditoria(tx: Transacao, f: { entidade?: string; usuario_id?: string; usuario?: string; de?: Date; ate?: Date; limite: number; cursor?: string }): Promise<LinhaAuditoria[]> {
    // RD-2419: nome de quem fez, pelo join no mesmo schema (a RLS do tenant vale nas duas tabelas); o filtro por nome é ILIKE com % e _ escapados.
    return tx.consultar<LinhaAuditoria>(
      `SELECT a.id, a.usuario_id, u.nome AS usuario_nome, a.acao, a.entidade, a.entidade_id::text AS entidade_id, a.antes, a.depois, a.ocorrido_em
         FROM plataforma.auditoria a LEFT JOIN plataforma.usuario u ON u.id = a.usuario_id
        WHERE a.deleted_at IS NULL AND ($1::text IS NULL OR a.entidade = $1) AND ($2::timestamptz IS NULL OR a.ocorrido_em >= $2)
          AND ($3::timestamptz IS NULL OR a.ocorrido_em <= $3) AND ($4::uuid IS NULL OR a.id > $4::uuid)
          AND ($6::uuid IS NULL OR a.usuario_id = $6::uuid)
          AND ($7::text IS NULL OR u.nome ILIKE '%' || replace(replace(replace($7, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%')
        ORDER BY a.id LIMIT $5`,
      [f.entidade ?? null, f.de ?? null, f.ate ?? null, f.cursor ?? null, f.limite, f.usuario_id ?? null, f.usuario ?? null],
    );
  }

  async criarExportacao(tx: Transacao, id: string, pedidoPor: string): Promise<LinhaExportacao> {
    const [e] = await tx.consultar<LinhaExportacao>(
      `INSERT INTO core.exportacao (id, tenant_id, pedido_por) VALUES ($1, plataforma.tenant_atual(), $2)
       RETURNING id, estado, arquivo_id, concluida_em, expira_em`,
      [id, pedidoPor],
    );
    if (!e) throw new Error('core.exportacao: insert sem retorno');
    return e;
  }

  async exportacao(tx: Transacao, id: string): Promise<LinhaExportacao | null> {
    const [e] = await tx.consultar<LinhaExportacao>('SELECT id, estado, arquivo_id, concluida_em, expira_em FROM core.exportacao WHERE id = $1 AND deleted_at IS NULL', [id]);
    return e ?? null;
  }

  async chaveDoArquivo(tx: Transacao, arquivoId: string): Promise<string | null> {
    const [a] = await tx.consultar<{ chave_s3: string }>('SELECT chave_s3 FROM plataforma.arquivo WHERE id = $1', [arquivoId]);
    return a?.chave_s3 ?? null;
  }

  async fusoDoTenant(tx: Transacao): Promise<string> {
    const [t] = await tx.consultar<{ fuso: string | null }>('SELECT fuso FROM plataforma.tenant WHERE id = plataforma.tenant_atual()');
    return t?.fuso ?? FUSO_PADRAO;
  }

  async gravarFusoDoTenant(tx: Transacao, fuso: string): Promise<string> {
    try {
      const [r] = await tx.consultar<{ antes: string }>('SELECT plataforma.gravar_fuso($1) AS antes', [fuso]);
      return r?.antes ?? FUSO_PADRAO;
    } catch (e) {
      // 22023 = fuso fora do catálogo IANA do servidor (0100). O texto do banco não é repassado.
      if (sqlstate(e) === '22023') throw erros.validacao({ fuso: MENSAGEM_FUSO_INVALIDO });
      throw e;
    }
  }

  /** T-0153 (0101): a RLS limita à empresa; a leitura é por usuário. O cursor é texto opaco `<micros>.<id>`, montado e comparado no SQL em microssegundos exatos (sem Date do JS). */
  async notificacoes(tx: Transacao, f: { usuario_id: string; cursor: string | null; limite: number }): Promise<LinhaNotificacao[]> {
    return tx.consultar<LinhaNotificacao>(
      `SELECT n.id, n.tipo, n.titulo, n.texto, n.link, n.publicado_em, (l.notificacao_id IS NOT NULL) AS lida,
              ((extract(epoch FROM n.publicado_em - to_timestamp(0)) * 1000000)::bigint)::text || '.' || n.id::text AS cursor
         FROM core.notificacao n
         LEFT JOIN core.notificacao_leitura l ON l.notificacao_id = n.id AND l.usuario_id = $1::uuid
        WHERE n.deleted_at IS NULL
          AND ($2::text IS NULL OR (n.publicado_em, n.id) <
               (to_timestamp(0) + split_part($2::text, '.', 1)::bigint * interval '1 microsecond', split_part($2::text, '.', 2)::uuid))
        ORDER BY n.publicado_em DESC, n.id DESC
        LIMIT $3`,
      [f.usuario_id, f.cursor, f.limite],
    );
  }

  async contarNotificacoesNaoLidas(tx: Transacao, usuarioId: string): Promise<number> {
    const [l] = await tx.consultar<{ n: number }>(
      `SELECT count(*)::int AS n FROM core.notificacao n
        WHERE n.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM core.notificacao_leitura l WHERE l.notificacao_id = n.id AND l.usuario_id = $1::uuid)`,
      [usuarioId],
    );
    return l?.n ?? 0;
  }

  async marcarNotificacaoLida(tx: Transacao, p: { id: string; usuario_id: string; agora: Date }): Promise<boolean> {
    const [l] = await tx.consultar<{ achou: number }>(
      `WITH alvo AS (SELECT id FROM core.notificacao WHERE id = $1::uuid AND deleted_at IS NULL),
            ins AS (INSERT INTO core.notificacao_leitura (tenant_id, notificacao_id, usuario_id, lida_em)
                    SELECT plataforma.tenant_atual(), id, $2::uuid, $3::timestamptz FROM alvo
                    ON CONFLICT DO NOTHING RETURNING 1)
       SELECT count(*)::int AS achou FROM alvo`,
      [p.id, p.usuario_id, p.agora],
    );
    return (l?.achou ?? 0) > 0;
  }

  async marcarNotificacoesLidas(tx: Transacao, p: { usuario_id: string; agora: Date }): Promise<number> {
    const linhas = await tx.consultar<{ id: string }>(
      `INSERT INTO core.notificacao_leitura (tenant_id, notificacao_id, usuario_id, lida_em)
       SELECT plataforma.tenant_atual(), n.id, $1::uuid, $2::timestamptz FROM core.notificacao n WHERE n.deleted_at IS NULL
       ON CONFLICT DO NOTHING RETURNING notificacao_id AS id`,
      [p.usuario_id, p.agora],
    );
    return linhas.length;
  }

  private static readonly SELECT_PERFIL_ACESSO = `SELECT p.id, p.codigo, p.nome, p.origem, p.base_perfil, p.escopo, p.permissoes, p.ativo, p.updated_at,
              (SELECT count(*)::int
                 FROM plataforma.usuario u
                WHERE u.deleted_at IS NULL
                  AND (u.perfil_acesso_id = p.id OR (u.perfil_acesso_id IS NULL AND u.perfil = p.codigo))) AS usuarios
         FROM core.perfil_acesso p`;

  /** P2 (0120, RN-CORE-60): lista perfis de acesso editáveis do tenant com contagem de usuários vivos vinculados. */
  async listarPerfisAcesso(
    tx: Transacao,
    f: { busca?: string; situacao: 'ativos' | 'inativos' | 'todos' },
  ): Promise<LinhaPerfilAcesso[]> {
    const filtroBusca = f.busca ? `%${likeSeguro(f.busca)}%` : null;
    const filtroAtivo = f.situacao === 'ativos' ? true : f.situacao === 'inativos' ? false : null;
    return tx.consultar<LinhaPerfilAcesso>(
      `${RepositorioCoreSql.SELECT_PERFIL_ACESSO}
        WHERE p.deleted_at IS NULL
          AND ($1::boolean IS NULL OR p.ativo = $1)
          AND ($2::text IS NULL OR p.nome ILIKE $2 ESCAPE '\\' OR p.escopo ILIKE $2 ESCAPE '\\')
        ORDER BY p.nome COLLATE "pt-BR-x-icu", lower(p.nome), p.id`,
      [filtroAtivo, filtroBusca],
    );
  }

  async perfilAcessoPorId(tx: Transacao, id: string): Promise<LinhaPerfilAcesso | null> {
    const [l] = await tx.consultar<LinhaPerfilAcesso>(
      `${RepositorioCoreSql.SELECT_PERFIL_ACESSO}
        WHERE p.id = $1::uuid AND p.deleted_at IS NULL`,
      [id],
    );
    return l ?? null;
  }

  async criarPerfilAcesso(tx: Transacao, novo: NovoPerfilAcesso, agora: Date): Promise<LinhaPerfilAcesso> {
    try {
      const [l] = await tx.consultar<Omit<LinhaPerfilAcesso, 'usuarios'>>(
        `INSERT INTO core.perfil_acesso (id, tenant_id, codigo, nome, origem, base_perfil, escopo, permissoes, ativo, created_at, updated_at)
         VALUES ($1::uuid, plataforma.tenant_atual(), $2, $3, 'personalizado', $4, $5, $6::jsonb, true, $7::timestamptz, $7::timestamptz)
         RETURNING id, codigo, nome, origem, base_perfil, escopo, permissoes, ativo, updated_at`,
        [novo.id, novo.codigo, novo.nome, novo.base_perfil, novo.escopo, JSON.stringify(novo.permissoes), agora],
      );
      if (!l) throw new Error('INSERT core.perfil_acesso não devolveu linha');
      return { ...l, usuarios: 0 };
    } catch (e) {
      if (ehNomePerfilEmUso(e)) throw erros.conflito('Já existe um perfil com este nome.');
      if (ehCodigoPerfilEmUso(e)) throw erros.conflito('Já existe um perfil com este código.');
      throw e;
    }
  }

  async editarPerfilAcesso(
    tx: Transacao,
    id: string,
    dados: EditarPerfilAcessoBanco,
    agora: Date,
  ): Promise<LinhaPerfilAcesso | null> {
    try {
      const [l] = await tx.consultar<{ id: string }>(
        `UPDATE core.perfil_acesso
            SET nome = $2, origem = $3, base_perfil = $4, escopo = $5, permissoes = $6::jsonb, updated_at = $7::timestamptz
          WHERE id = $1::uuid AND deleted_at IS NULL
         RETURNING id`,
        [id, dados.nome, dados.origem, dados.base_perfil, dados.escopo, JSON.stringify(dados.permissoes), agora],
      );
      if (!l) return null;
      return this.perfilAcessoPorId(tx, l.id);
    } catch (e) {
      if (ehNomePerfilEmUso(e)) throw erros.conflito('Já existe um perfil com este nome.');
      if (ehCodigoPerfilEmUso(e)) throw erros.conflito('Já existe um perfil com este código.');
      throw e;
    }
  }

  async definirSituacaoPerfilAcesso(tx: Transacao, id: string, ativo: boolean, agora: Date): Promise<LinhaPerfilAcesso | null> {
    const [l] = await tx.consultar<{ id: string }>(
      `UPDATE core.perfil_acesso
          SET ativo = $2, updated_at = $3::timestamptz
        WHERE id = $1::uuid AND deleted_at IS NULL
       RETURNING id`,
      [id, ativo, agora],
    );
    if (!l) return null;
    return this.perfilAcessoPorId(tx, l.id);
  }

  async excluirPerfilAcesso(tx: Transacao, id: string, agora: Date): Promise<boolean> {
    const [l] = await tx.consultar<{ id: string }>(
      `UPDATE core.perfil_acesso p
          SET ativo = false, deleted_at = $2::timestamptz, updated_at = $2::timestamptz
        WHERE p.id = $1::uuid
          AND p.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM plataforma.usuario u
             WHERE u.deleted_at IS NULL
               AND (u.perfil_acesso_id = p.id OR (u.perfil_acesso_id IS NULL AND u.perfil = p.codigo))
          )
       RETURNING p.id`,
      [id, agora],
    );
    return l !== undefined;
  }

  async situacaoLicencas(tx: Transacao): Promise<import('@macuxierp/platform-sdk').SituacaoLicencasTenant | null> {
    const [r] = await tx.consultar<{
      teste_vencido: boolean;
      usuarios_contratados: number | null;
      usuarios_em_uso: number;
      filiais_emissoras_contratadas: number | null;
      filiais_emissoras_em_uso: number;
    }>(
      'SELECT teste_vencido, usuarios_contratados, usuarios_em_uso, filiais_emissoras_contratadas, filiais_emissoras_em_uso FROM plataforma.licencas_do_tenant()',
    );
    return r ?? null;
  }

  async fichaAssinatura(tx: Transacao, tenantId: string): Promise<import('@macuxierp/platform-sdk').FichaAssinatura | null> {
    const { valorAnual, valorMensal } = await import('@macuxierp/platform-sdk');
    const [r] = await tx.consultar<{
      assinatura_id: string;
      plano_id: string;
      ciclo: 'mensal' | 'anual';
      adicionais: Record<string, number>;
      teste_ate: Date | string | null;
      teste_vencido: boolean;
      paga: boolean;
      vendedores_fdv: number | null;
      vendedores_fdv_em: Date | null;
      usuarios_contratados: number | null;
      usuarios_em_uso: number;
      filiais_emissoras_contratadas: number | null;
      filiais_emissoras_em_uso: number;
      modulos_do_plano: import('@macuxierp/platform-sdk').ModuloId[];
    }>('SELECT * FROM plataforma.licencas_do_tenant()');
    if (!r) return null;
    const [p] = await tx.consultar<import('@macuxierp/platform-sdk').Plano>(
      `SELECT id, codigo, versao, nome, ordem, ativo, modalidade,
              preco_mensal_centavos, preco_por_vendedor_centavos, minimo_mensal_centavos,
              limite_usuarios, limite_filiais_emissoras, modulos, adicionais,
              meses_gratis_anual, dias_teste, cobranca
         FROM plataforma.plano
        WHERE id = $1::uuid AND deleted_at IS NULL`,
      [r.plano_id],
    );
    if (!p) return null;
    const testeAte =
      r.teste_ate === null
        ? null
        : r.teste_ate instanceof Date
          ? r.teste_ate.toISOString().slice(0, 10)
          : String(r.teste_ate).slice(0, 10);
    return {
      id: r.assinatura_id,
      tenant_id: tenantId,
      plano: p,
      ciclo: r.ciclo,
      adicionais: r.adicionais ?? {},
      teste_ate: testeAte,
      teste_vencido: r.teste_vencido,
      paga: r.paga,
      vendedores_fdv: r.vendedores_fdv,
      vendedores_fdv_em: r.vendedores_fdv_em ? new Date(r.vendedores_fdv_em).toISOString() : null,
      usuarios: { contratado: r.usuarios_contratados, em_uso: r.usuarios_em_uso },
      filiais_emissoras: { contratado: r.filiais_emissoras_contratadas, em_uso: r.filiais_emissoras_em_uso },
      modulos_do_plano: r.modulos_do_plano,
      valor_mensal_centavos: valorMensal(p, r.adicionais ?? {}, r.vendedores_fdv ?? 0),
      valor_anual_centavos: valorAnual(p, r.adicionais ?? {}, r.vendedores_fdv ?? 0),
    };
  }

  async listarPlanos(tx: Transacao): Promise<import('@macuxierp/platform-sdk').Plano[]> {
    const linhas = await tx.consultar<import('@macuxierp/platform-sdk').Plano>(
      `SELECT id, codigo, versao, nome, ordem, ativo, modalidade,
              preco_mensal_centavos::int AS preco_mensal_centavos,
              preco_por_vendedor_centavos::int AS preco_por_vendedor_centavos,
              minimo_mensal_centavos::int AS minimo_mensal_centavos,
              limite_usuarios, limite_filiais_emissoras, modulos, adicionais,
              meses_gratis_anual, dias_teste, cobranca
         FROM (
           SELECT DISTINCT ON (codigo) *
             FROM plataforma.plano
            WHERE ativo AND deleted_at IS NULL AND modalidade <> 'interno'
            ORDER BY codigo, versao DESC
         ) p
        ORDER BY p.ordem, p.codigo`,
    );
    return linhas;
  }

  async alterarAssinatura(
    tx: Transacao,
    entrada: {
      planoId: string;
      ciclo: import('@macuxierp/platform-sdk').CicloAssinatura;
      adicionais: import('@macuxierp/platform-sdk').AdicionaisContratados;
      vendedoresFdv: number | null;
      pedidoId: string | null;
    },
  ): Promise<import('@macuxierp/platform-sdk').FichaAssinatura> {
    try {
      const [row] = await tx.consultar<{ ficha: import('@macuxierp/platform-sdk').FichaAssinatura }>(
        'SELECT plataforma.tenant_alterar_assinatura($1::uuid, $2::text, $3::jsonb, $4::integer, $5::uuid) AS ficha',
        [entrada.planoId, entrada.ciclo, JSON.stringify(entrada.adicionais), entrada.vendedoresFdv, entrada.pedidoId],
      );
      if (!row?.ficha) throw erros.naoEncontrado('Assinatura');
      return row.ficha;
    } catch (e) {
      const planoErro = erroPgPlano(e);
      if (planoErro) throw planoErro;
      if (sqlstate(e) === 'P0002') throw erros.naoEncontrado('Assinatura');
      throw e;
    }
  }

  async subdominioDoTenant(tx: Transacao): Promise<string | null> {
    const [row] = await tx.consultar<{ slug: string | null }>('SELECT plataforma.tenant_subdominio() AS slug');
    return row?.slug ?? null;
  }

  async liberarAcessoIdentidade(
    tx: Transacao,
    entrada: {
      tenantId: string;
      email: string;
      nome: string;
      perfil: import('../contracts').Perfil;
      senhaHash: string;
      filialIds: string[];
      requestId: string;
    },
  ): Promise<LinhaUsuario> {
    try {
      const [row] = await tx.consultar<{ u: { id: string } }>(
        'SELECT plataforma.identidade_liberar_acesso($1::uuid, $2::text, $3::text, $4::text, $5::text, $6::uuid[], $7::text) AS u',
        [entrada.tenantId, entrada.email, entrada.nome, entrada.perfil, entrada.senhaHash, entrada.filialIds, entrada.requestId],
      );
      const id = row?.u?.id;
      if (!id) throw erros.naoEncontrado('Usuário');
      const usuario = await this.usuarioPorId(tx, id);
      if (!usuario) throw erros.naoEncontrado('Usuário');
      return usuario;
    } catch (e) {
      if (ehEmailEmUso(e)) throw erros.conflito('Este e-mail já está em uso em outra empresa.');
      const detalhe = (e as { detail?: unknown } | null)?.detail;
      if (sqlstate(e) === '23514' && detalhe === 'subdominio_incompativel') {
        throw erros.regra('RN-CORE-61', 'O e-mail deve pertencer ao subdomínio da empresa.');
      }
      throw e;
    }
  }
}

