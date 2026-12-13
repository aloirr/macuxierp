/**
 * Recurso REST Central `/v1/pre-cadastros` (T-0168 Fase 3D, ADR 0027 §§2–7; RF-INF-08, RN-INF-06,
 * RN-INF-15 a RN-INF-18, RN-INF-20, RN-INF-21, RN-INF-23, RN-INF-24).
 *
 * Recurso operacional: expõe apenas `GET /pre-cadastros`, `GET /pre-cadastros/:id`, `POST /pre-cadastros`,
 * `PATCH /pre-cadastros/:id` e `DELETE /pre-cadastros/:id` (sem `/lotes`, matriz de 51 escopos).
 *
 * LGPD:
 * - Nunca lê ou devolve `integracao_fdv.cliente_recebido.payload` nem documento sem máscara;
 * - Aprovação zera `payload` na mesma transação (`SET payload = NULL`, sem referenciar `payload` no RHS);
 * - Eventos publicados na outbox (`cadastros.pre_cadastro.decidido@1`) seguem estritamente *thin event*;
 * - Auditoria registra somente identificadores, situação e códigos (nunca dado pessoal).
 */
import {
  decodificarCursorDelta,
  definirRotaApiRest,
  envelopeExclusaoLogicaRest,
  envelopeItemRest,
  envelopeListaDeltaRest,
  erroApiRest,
  exigirIdentificadorRest,
  PREFIXO_API_REST,
  type IdentificadorRest,
  type RotaApiRest,
  type Transacao,
} from '@macuxierp/platform-sdk';
import {
  CorpoAtualizarPreCadastroRest,
  CorpoCriarPreCadastroRest,
  QueryPreCadastrosRest,
} from '../contracts';
import {
  paraPreCadastroRest,
  planejarAtualizacaoPreCadastroRest,
  prepararPreCadastroRest,
  situacaoDeChegada,
  situacoesDoFiltroStatus,
  type LinhaPreCadastroRest,
} from '../domain';

/** Colunas explicitamente nomeadas (nunca `SELECT *` e nunca `payload`, LGPD). */
const CAMPOS_PRE_CADASTRO = [
  'id',
  'external_id',
  'cliente_uuid',
  'revisao',
  'hash',
  'codigo_fdv',
  'razao_social',
  'documento_mascarado',
  'vendedor_external_id',
  'situacao',
  'motivo',
  'erros',
  'cliente_id',
  'recebido_em',
  'decidido_em',
  'payload_expurgado_em',
  'created_at',
  'updated_at',
  'deleted_at',
] as const;

const COLUNAS_PRE_CADASTRO = CAMPOS_PRE_CADASTRO.map((c) => `c.${c}`).join(', ');
const COLUNAS_PRE_CADASTRO_COM_CLIENTE = `${COLUNAS_PRE_CADASTRO}, COALESCE(NULLIF(BTRIM(cli.external_id), ''), cli.id::text) AS cliente_external_id`;
const FROM_PRE_CADASTRO_COM_CLIENTE = `FROM integracao_fdv.cliente_recebido c
      LEFT JOIN cadastros.cliente_identidade_rest cli
        ON cli.tenant_id = c.tenant_id AND cli.id = c.cliente_id`;
const RETURNING_PRE_CADASTRO = CAMPOS_PRE_CADASTRO.join(', ');

export interface OpcoesRotasApiRestPreCadastros {
  readonly gerarUuid?: () => string;
}

function uuidPadrao(): string {
  return globalThis.crypto.randomUUID();
}

async function resolverClienteExternalId(
  tx: Transacao,
  tenantId: string,
  clienteId: string | null,
): Promise<string | null> {
  if (!clienteId) return null;
  const [linha] = await tx.consultar<{ cliente_external_id: string | null }>(
    `SELECT COALESCE(NULLIF(BTRIM(cli.external_id), ''), cli.id::text) AS cliente_external_id
       FROM cadastros.cliente_identidade_rest cli
      WHERE cli.tenant_id = $1 AND cli.id = $2::uuid`,
    [tenantId, clienteId],
  );
  return linha?.cliente_external_id ?? null;
}

async function buscarPorIdentificador(
  tx: Transacao,
  tenantId: string,
  identificador: IdentificadorRest,
  travar = false,
): Promise<LinhaPreCadastroRest | null> {
  const coluna = identificador.tipo === 'uuid' ? 'c.id = $2::uuid' : 'c.external_id = $2::text';
  const valor = identificador.tipo === 'uuid' ? identificador.id : identificador.externalId;
  const sufixo = travar ? ' FOR UPDATE OF c' : '';
  const linhas = await tx.consultar<LinhaPreCadastroRest>(
    `SELECT ${COLUNAS_PRE_CADASTRO_COM_CLIENTE}
       ${FROM_PRE_CADASTRO_COM_CLIENTE}
      WHERE c.tenant_id = $1 AND ${coluna}${sufixo}`,
    [tenantId, valor],
  );
  return linhas[0] ?? null;
}

async function buscarExistenteParaCriacao(
  tx: Transacao,
  tenantId: string,
  externalId: string | null,
  clienteUuid: string,
  revisao: number,
): Promise<{ readonly motivo: 'external_id' | 'revisao'; readonly linha: LinhaPreCadastroRest } | null> {
  if (externalId !== null) {
    const porExt = await tx.consultar<LinhaPreCadastroRest>(
      `SELECT ${COLUNAS_PRE_CADASTRO_COM_CLIENTE}
         ${FROM_PRE_CADASTRO_COM_CLIENTE}
        WHERE c.tenant_id = $1 AND c.external_id = $2 FOR UPDATE OF c`,
      [tenantId, externalId],
    );
    if (porExt[0]) return { motivo: 'external_id', linha: porExt[0] };
  }
  const porRevisao = await tx.consultar<LinhaPreCadastroRest>(
    `SELECT ${COLUNAS_PRE_CADASTRO_COM_CLIENTE}
       ${FROM_PRE_CADASTRO_COM_CLIENTE}
      WHERE c.tenant_id = $1 AND c.cliente_uuid = $2::uuid AND c.revisao = $3 FOR UPDATE OF c`,
    [tenantId, clienteUuid, revisao],
  );
  if (porRevisao[0]) return { motivo: 'revisao', linha: porRevisao[0] };
  return null;
}

/**
 * Cria as 5 rotas REST v1 do recurso operacional `/v1/pre-cadastros` (ADR 0027 §§2–6):
 * - `GET /pre-cadastros` (lista paginada delta com cursor `(updated_at, id)` e índice `cliente_recebido_delta_idx` da 0122);
 * - `GET /pre-cadastros/:id` (UUID ou `ext:<external_id>`, `RN-INF-24`);
 * - `POST /pre-cadastros` (recebimento idempotente, `Idempotency-Key` obrigatória, validação CPF/CNPJ);
 * - `PATCH /pre-cadastros/:id` (decisão/retorno e metadados, `Idempotency-Key` opcional, publica *thin event*);
 * - `DELETE /pre-cadastros/:id` (exclusão lógica exclusiva via `deleted_at`, `RN-INF-18`).
 */
export function criarRotasApiRestPreCadastros(opcoes: OpcoesRotasApiRestPreCadastros = {}): readonly RotaApiRest[] {
  const gerarUuid = opcoes.gerarUuid ?? uuidPadrao;

  return Object.freeze([
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/pre-cadastros',
      recurso: 'pre-cadastros',
      acao: 'ler',
      consulta: QueryPreCadastrosRest,
      async executar(c, e) {
        const tenantId = c.credencial.tenant_id;
        const q = e.consulta;
        const condicoes: string[] = ['c.tenant_id = $1'];
        const params: unknown[] = [tenantId];

        if (!q.incluir_inativos) {
          condicoes.push('c.deleted_at IS NULL');
        }

        if (q.cursor) {
          const dec = decodificarCursorDelta(q.cursor);
          if (!dec) {
            throw erroApiRest(400, 'VALIDACAO', 'Dados inválidos.', { campos: { cursor: 'cursor inválido' } });
          }
          const idxU = params.push(dec.updated_at);
          const idxI = params.push(dec.id);
          // Preserva precisão de microssegundos do PG sem perder o range scan em `cliente_recebido_delta_idx (tenant_id, updated_at, id)`.
          condicoes.push(
            `(c.updated_at, c.id) > (
              COALESCE(
                (SELECT CASE
                          WHEN k.updated_at >= $${idxU}::timestamptz AND k.updated_at < $${idxU}::timestamptz + interval '1 millisecond'
                          THEN k.updated_at
                          ELSE $${idxU}::timestamptz
                        END
                   FROM integracao_fdv.cliente_recebido k
                  WHERE k.tenant_id = $1 AND k.id = $${idxI}::uuid),
                $${idxU}::timestamptz
              ),
              $${idxI}::uuid
            )`,
          );
        } else if (q.alterado_desde) {
          const idxDesde = params.push(q.alterado_desde);
          condicoes.push(`c.updated_at >= $${idxDesde}::timestamptz`);
        }

        if (q.status) {
          const situacoes = situacoesDoFiltroStatus(q.status);
          const idxSit = params.push([...situacoes]);
          condicoes.push(`c.situacao = ANY($${idxSit}::text[])`);
        }

        const idxLimite = params.push(q.limite + 1);
        const linhas = await c.tx.consultar<LinhaPreCadastroRest>(
          `SELECT ${COLUNAS_PRE_CADASTRO_COM_CLIENTE}
             ${FROM_PRE_CADASTRO_COM_CLIENTE}
            WHERE ${condicoes.join(' AND ')}
            ORDER BY c.updated_at ASC, c.id ASC
            LIMIT $${idxLimite}`,
          params,
        );

        const itens = linhas.map(paraPreCadastroRest);
        return envelopeListaDeltaRest({ itens, limite: q.limite, servidorEm: c.agora });
      },
    }),

    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/pre-cadastros/:id',
      recurso: 'pre-cadastros',
      acao: 'ler',
      async executar(c, e) {
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        const linha = await buscarPorIdentificador(c.tx, c.credencial.tenant_id, identificador);
        if (!linha) {
          throw erroApiRest(404, 'NAO_ENCONTRADO', 'Pré-cadastro não encontrado.');
        }
        return envelopeItemRest(paraPreCadastroRest(linha));
      },
    }),

    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/pre-cadastros',
      recurso: 'pre-cadastros',
      acao: 'escrever',
      idempotencia: 'obrigatoria',
      corpo: CorpoCriarPreCadastroRest,
      async executar(c, e) {
        const tenantId = c.credencial.tenant_id;
        const prep = prepararPreCadastroRest(e.corpo, { tenantId, agora: c.agora, gerarUuid });
        if (!prep.ok) {
          throw erroApiRest(prep.status, prep.codigo, prep.mensagem, {
            ...(prep.campos ? { campos: prep.campos } : {}),
            ...(prep.regra ? { detalhes: { regra: prep.regra } } : {}),
          });
        }

        const existente = await buscarExistenteParaCriacao(
          c.tx,
          tenantId,
          prep.external_id,
          prep.cliente_uuid,
          prep.revisao,
        );
        if (existente) {
          if (existente.linha.deleted_at !== null) {
            const mensagemInativado =
              existente.motivo === 'external_id'
                ? 'Já existe pré-cadastro inativado com este external_id.'
                : 'Já existe pré-cadastro inativado para este cliente_uuid e revisão.';
            throw erroApiRest(409, 'CONFLITO', mensagemInativado);
          }
          if (existente.linha.hash === prep.hash) {
            return envelopeItemRest(paraPreCadastroRest(existente.linha), { status: 200 });
          }
          const mensagem =
            existente.motivo === 'external_id'
              ? 'Já existe pré-cadastro com este external_id e conteúdo divergente.'
              : 'Já existe pré-cadastro para este cliente_uuid e revisão com conteúdo divergente.';
          throw erroApiRest(409, 'CONFLITO', mensagem);
        }

        const [anterior] = await c.tx.consultar<{ revisao: number; situacao: string }>(
          `SELECT revisao, situacao
             FROM integracao_fdv.cliente_recebido
            WHERE tenant_id = $1 AND cliente_uuid = $2::uuid AND deleted_at IS NULL
            ORDER BY revisao DESC LIMIT 1`,
          [tenantId, prep.cliente_uuid],
        );
        const situacaoInicial = situacaoDeChegada(prep.revisao, anterior ?? null);

        const [criado] = await c.tx.consultar<LinhaPreCadastroRest>(
          `INSERT INTO integracao_fdv.cliente_recebido
             (tenant_id, cliente_uuid, revisao, hash, codigo_fdv, razao_social, documento_mascarado,
              vendedor_external_id, payload, recebido_em, situacao, external_id)
           VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12)
           RETURNING ${RETURNING_PRE_CADASTRO}`,
          [
            tenantId,
            prep.cliente_uuid,
            prep.revisao,
            prep.hash,
            prep.codigo_fdv,
            prep.razao_social,
            prep.documento_mascarado,
            prep.vendedor_external_id,
            JSON.stringify(prep.payload),
            prep.recebido_em,
            situacaoInicial,
            prep.external_id,
          ],
        );
        if (!criado) {
          throw new Error('Falha ao gravar pré-cadastro.');
        }

        await c.auditar({
          acao: 'integracao-fdv.pre-cadastro.criar',
          entidade: 'cliente_recebido',
          entidade_id: criado.id,
          antes: null,
          depois: {
            external_id: criado.external_id,
            revisao: criado.revisao,
            situacao: criado.situacao,
            conector_id: c.credencial.conector_id,
          },
        });

        const item = paraPreCadastroRest(criado);
        return envelopeItemRest(item, {
          status: 201,
          location: `${PREFIXO_API_REST}/pre-cadastros/${criado.id}`,
        });
      },
    }),

    definirRotaApiRest({
      metodo: 'PATCH',
      caminho: '/pre-cadastros/:id',
      recurso: 'pre-cadastros',
      acao: 'escrever',
      idempotencia: 'opcional',
      corpo: CorpoAtualizarPreCadastroRest,
      async executar(c, e) {
        const tenantId = c.credencial.tenant_id;
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        const atual = await buscarPorIdentificador(c.tx, tenantId, identificador, true);
        if (!atual) {
          throw erroApiRest(404, 'NAO_ENCONTRADO', 'Pré-cadastro não encontrado.');
        }

        const plano = planejarAtualizacaoPreCadastroRest(atual, e.corpo, c.agora);
        if (!plano.ok) {
          throw erroApiRest(plano.status, plano.codigo, plano.mensagem, {
            ...(plano.campos ? { campos: plano.campos } : {}),
            ...(plano.regra ? { detalhes: { regra: plano.regra } } : {}),
          });
        }

        if (plano.external_id !== undefined && plano.external_id !== null && plano.external_id !== atual.external_id) {
          const conflito = await c.tx.consultar<{ id: string }>(
            `SELECT id FROM integracao_fdv.cliente_recebido
              WHERE tenant_id = $1 AND external_id = $2 AND id <> $3::uuid`,
            [tenantId, plano.external_id, atual.id],
          );
          if (conflito.length > 0) {
            throw erroApiRest(409, 'CONFLITO', 'external_id já utilizado por outro pré-cadastro.');
          }
        }

        const atribuicoes: string[] = [];
        const params: unknown[] = [tenantId, atual.id];

        if (plano.situacao !== undefined) {
          atribuicoes.push(`situacao = $${params.push(plano.situacao)}`);
          atribuicoes.push(`cliente_id = $${params.push(plano.cliente_id ?? null)}::uuid`);
          atribuicoes.push(`motivo = $${params.push(plano.motivo ?? null)}`);
          atribuicoes.push(`erros = $${params.push(plano.erros ? JSON.stringify(plano.erros) : null)}::jsonb`);
          atribuicoes.push(`decidido_em = $${params.push(plano.decidido_em ?? c.agora)}`);
          atribuicoes.push(`ultima_recusa_em = $${params.push(plano.ultima_recusa_em ?? null)}`);
          // Nunca referencia `payload` no RHS para manter `payload` ilegível por `macuxierp_app` (LGPD).
          if (plano.limparPayload) {
            atribuicoes.push('payload = NULL');
          }
        }
        if (plano.vendedor_external_id !== undefined) {
          atribuicoes.push(`vendedor_external_id = $${params.push(plano.vendedor_external_id)}`);
        }
        if (plano.codigo_fdv !== undefined) {
          atribuicoes.push(`codigo_fdv = $${params.push(plano.codigo_fdv)}`);
        }
        if (plano.external_id !== undefined) {
          atribuicoes.push(`external_id = $${params.push(plano.external_id)}`);
        }

        if (atribuicoes.length === 0) {
          return envelopeItemRest(paraPreCadastroRest(atual), { status: 200 });
        }

        const [atualizado] = await c.tx.consultar<LinhaPreCadastroRest>(
          `UPDATE integracao_fdv.cliente_recebido
              SET ${atribuicoes.join(', ')}
            WHERE tenant_id = $1 AND id = $2::uuid
           RETURNING ${RETURNING_PRE_CADASTRO}`,
          params,
        );
        if (!atualizado) {
          throw erroApiRest(404, 'NAO_ENCONTRADO', 'Pré-cadastro não encontrado.');
        }

        const clienteExternalId = await resolverClienteExternalId(c.tx, tenantId, atualizado.cliente_id);
        const item = paraPreCadastroRest({ ...atualizado, cliente_external_id: clienteExternalId });

        if (plano.decidiu) {
          // ADR 0027 §7.1 / RN-INF-23: thin event (somente identificadores, status e código — zero PII).
          await c.publicar({
            nome: 'cadastros.pre_cadastro.decidido@1',
            agregado_id: atualizado.id,
            payload: {
              id: atualizado.id,
              external_id: atualizado.external_id,
              status: item.status,
              ...(item.cliente_id ? { cliente_id: item.cliente_id } : {}),
              ...(item.cliente_external_id ? { cliente_external_id: item.cliente_external_id } : {}),
              ...(item.motivo_codigo ? { motivo_codigo: item.motivo_codigo } : {}),
            },
          });
        }

        await c.auditar({
          acao: plano.decidiu ? 'integracao-fdv.pre-cadastro.decidir' : 'integracao-fdv.pre-cadastro.atualizar',
          entidade: 'cliente_recebido',
          entidade_id: atualizado.id,
          antes: { situacao: atual.situacao, cliente_id: atual.cliente_id },
          depois: {
            situacao: atualizado.situacao,
            cliente_id: atualizado.cliente_id,
            motivo_codigo: item.motivo_codigo,
            conector_id: c.credencial.conector_id,
          },
        });

        return envelopeItemRest(item, { status: 200 });
      },
    }),

    definirRotaApiRest({
      metodo: 'DELETE',
      caminho: '/pre-cadastros/:id',
      recurso: 'pre-cadastros',
      acao: 'escrever',
      async executar(c, e) {
        const tenantId = c.credencial.tenant_id;
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        const atual = await buscarPorIdentificador(c.tx, tenantId, identificador, true);
        if (!atual) {
          throw erroApiRest(404, 'NAO_ENCONTRADO', 'Pré-cadastro não encontrado.');
        }

        if (atual.deleted_at !== null) {
          return envelopeExclusaoLogicaRest(
            { id: atual.id, external_id: atual.external_id, deleted_at: atual.deleted_at },
            e.cabecalhos.prefer,
          );
        }

        const [inativado] = await c.tx.consultar<{ id: string; external_id: string | null; deleted_at: Date }>(
          `UPDATE integracao_fdv.cliente_recebido
              SET deleted_at = $3
            WHERE tenant_id = $1 AND id = $2::uuid AND deleted_at IS NULL
           RETURNING id, external_id, deleted_at`,
          [tenantId, atual.id, c.agora],
        );
        if (!inativado) {
          throw erroApiRest(404, 'NAO_ENCONTRADO', 'Pré-cadastro não encontrado.');
        }

        await c.auditar({
          acao: 'integracao-fdv.pre-cadastro.inativar',
          entidade: 'cliente_recebido',
          entidade_id: inativado.id,
          antes: { situacao: atual.situacao, ativo: true },
          depois: { situacao: atual.situacao, ativo: false, conector_id: c.credencial.conector_id },
        });

        return envelopeExclusaoLogicaRest(inativado, e.cabecalhos.prefer);
      },
    }),
  ]);
}

/** Rotas REST v1 oficiais de `/v1/pre-cadastros` plugadas pelo módulo `integracao-fdv`. */
export const rotasApiRest: readonly RotaApiRest[] = criarRotasApiRestPreCadastros();
