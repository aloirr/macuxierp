/**
 * Gestão da equipe de plataforma no menu Acesso do `/config` (T-0140-B; T-0165, ADR 0012 emenda §1-C; RN-CORE-53 a 58).
 * Só as funções SECURITY DEFINER da lista fechada (0093, refeitas na 0110 pelo banco-dados), que tomam a trava da equipe,
 * revalidam a sessão, a matriz (MXS01/MXS13) e a hierarquia (MXS16), conferem o e-mail (MXS15, MXS17) e gravam a
 * auditoria na mesma transação:
 * - `equipe_criar(nome, email, perfil, temporaria_hash, request_id) → uuid` (a conta nasce sem senha conhecida, com a
 *   temporária de 24 h e troca obrigatória), `equipe_editar(id, nome, perfil, email, email_atual, hmac_de, hmac_para,
 *   request_id)` (NULL = não muda), `equipe_situacao(id, ativo, request_id)`,
 *   `equipe_enviar_senha_temporaria(id, temporaria_hash, request_id) → timestamptz`, `equipe_auditoria(limite)` e
 *   `equipe_listar()` (o perfil só para Master e Administrador).
 * - Autorização na API: o perfil e a matriz VIGENTES do ator vêm da `superadmin_sessao_por_token` (0110), lidos do banco
 *   a cada pedido; `exigirAcaoPlataforma` aplica `permiteRotaPlataforma` antes do corpo, da Idempotency-Key e de qualquer
 *   transação. A hierarquia (`podeAgirSobrePlataforma`) responde 403 `HIERARQUIA` antes do argon2 e do limite; a função
 *   SQL revalida tudo.
 * - Ninguém vê a senha de outra pessoa (RN-CORE-58): criar e "Enviar senha temporária" mandam a temporária só por e-mail
 *   (porta das contas, `contas.ts`, depois do COMMIT) e respondem `{ email_enviado: true }`.
 * - Trocar o e-mail (RN-CORE-56): a `senha_confirmacao` de quem edita é conferida pela apps/api antes do `executar`
 *   (`confirmarSenhaAoTrocarEmail`); a auditoria leva só o HMAC de/para (D4 A); o e-mail antigo recebe o aviso.
 * - Nome, e-mail e senha nunca vão para log, erro ou auditoria.
 */
import {
  AuditoriaEquipe,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CODIGO_HIERARQUIA,
  CriarUsuarioEquipeEntrada,
  CriarUsuarioEquipeEnviada,
  definirPluginPlataforma,
  definirRotaPlataforma,
  EditarUsuarioEquipeCorpo,
  EmailEnviadoResposta,
  ErroApi,
  erros,
  LIMITE_AUDITORIA_EQUIPE,
  MENSAGEM_HIERARQUIA,
  PerfilPlataforma,
  permiteRotaPlataforma,
  podeAgirSobrePlataforma,
  PREFIXO_PLATAFORMA,
  SituacaoUsuarioEquipeEntrada,
  UsuarioEquipe,
  usuarioEquipeDaLinha,
  uuidDaRota,
  type AcaoPlataforma,
  type AcaoSobreContaPlataforma,
  type ContasPlataforma,
  type ContextoPlataforma,
  type LinhaEquipeBanco,
  type MatrizPermissoesPlataforma,
  type MetodoHttp,
  type PluginPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import type { z } from 'zod';

/** A lista da 0110, com o perfil (a função aceita os três perfis e só devolve o perfil a Master e Administrador). */
export const SQL_EQUIPE_LISTAR = 'SELECT id, nome, email, situacao, ultimo_acesso, perfil FROM plataforma.equipe_listar()';
export const SQL_EQUIPE_LISTAR_COMPLETO =
  'SELECT id, nome, email, situacao, ultimo_acesso, perfil, data_nascimento, email_recuperacao, permanente FROM plataforma.equipe_listar_completo()';

/** Lê a equipe com dados estendidos (0158) usando fallback seguro para `equipe_listar()` em ambientes/mocks anteriores. */
export async function consultarEquipeLinhas(tx: Transacao): Promise<LinhaEquipeBanco[]> {
  try {
    return await tx.consultar<LinhaEquipeBanco>(SQL_EQUIPE_LISTAR_COMPLETO);
  } catch {
    return tx.consultar<LinhaEquipeBanco>(SQL_EQUIPE_LISTAR);
  }
}

/** 403 `PERFIL_SEM_PERMISSAO` se o perfil e a matriz vigentes não têm a rota (RN-CORE-55; o `GET` pede só o ver). */
export function exigirAcaoPlataforma(ator: { perfil: PerfilPlataforma; matriz: MatrizPermissoesPlataforma }, rota: { acao: AcaoPlataforma; metodo: MetodoHttp }): void {
  if (!permiteRotaPlataforma(ator.perfil, rota, ator.matriz)) throw erros.perfilSemPermissao();
}

/** 403 `HIERARQUIA` (o mesmo do MXS16 da 0110), com o motivo em `detalhes.motivo` (sem nome nem e-mail). */
function exigirHierarquia(c: ContextoPlataforma, alvo: { id?: string; perfil: PerfilPlataforma }, acao: AcaoSobreContaPlataforma): void {
  const ator = c.ator;
  // Sem o ator (só nos testes de plugin), a função SQL decide (MXS16).
  if (!ator) return;
  const r = podeAgirSobrePlataforma({ id: c.sessao.superadmin_id, perfil: ator.perfil }, alvo, acao);
  if (!r.ok) throw new ErroApi(403, CODIGO_HIERARQUIA, MENSAGEM_HIERARQUIA, undefined, { motivo: r.motivo });
}

/** A porta das contas (a apps/api sempre injeta; sem ela é erro de montagem). */
function contasDe(c: ContextoPlataforma): ContasPlataforma {
  if (!c.contas) throw new Error('plataforma: rota da equipe sem a porta das contas');
  return c.contas;
}

/** Projeta e valida a saída: dado do banco fora do contrato é 500, com só os caminhos na mensagem (nunca nome nem e-mail). */
export function noContrato<T>(rota: string, contrato: z.ZodType<T, z.ZodTypeDef, unknown>, valor: unknown): T {
  const r = contrato.safeParse(valor);
  if (!r.success) throw new Error(`${rota} fora do contrato: ${r.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  return r.data;
}

const UsuarioEquipeComPerfil = UsuarioEquipe.extend({ perfil: PerfilPlataforma });
type Membro = z.infer<typeof UsuarioEquipeComPerfil>;

/**
 * A linha do membro, com o perfil e o e-mail como estão no banco (para o HMAC de). A `equipe_listar()` só preenche o
 * `perfil` quando o ator é Master ou Administrador NAQUELE momento: sem ele, o ator foi rebaixado por outra requisição
 * depois da checagem da rota e a resposta é 403 `PERFIL_SEM_PERMISSAO`, como na próxima chamada, nunca 500 do contrato.
 */
async function lerMembro(tx: Transacao, id: string): Promise<{ linha: LinhaEquipeBanco; perfil: PerfilPlataforma }> {
  const linhas = await consultarEquipeLinhas(tx);
  const l = linhas.find((x) => x.id === id);
  if (!l) throw erros.naoEncontrado('Usuário da equipe');
  if (l.perfil === null || l.perfil === undefined) throw erros.perfilSemPermissao();
  return { linha: l, perfil: l.perfil };
}

async function membro(tx: Transacao, id: string, rota: string): Promise<Membro> {
  const { linha } = await lerMembro(tx, id);
  return noContrato(rota, UsuarioEquipeComPerfil, usuarioEquipeDaLinha(linha, { verEmail: true, verPerfil: true }));
}

const noStore = <T>(corpo: T, status = 200) => ({ status, corpo, cabecalhos: { 'cache-control': 'no-store' } });

/** O plugin da gestão da equipe (montado pela apps/api ao lado dos plugins dos módulos). */
export function pluginEquipePlataforma(): PluginPlataforma {
  const C = CAMINHOS_EQUIPE_PLATAFORMA;
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.criar,
      acao: 'plataforma.equipe.criar',
      idempotencia: 'obrigatoria',
      corpo: CriarUsuarioEquipeEntrada,
      async executar(c, { corpo }) {
        exigirHierarquia(c, { perfil: corpo.perfil }, 'criar');
        // RN-CORE-58: a conta nasce com a temporária de 24 h, que vai só no e-mail de boas-vindas (depois do COMMIT).
        const { hash } = await contasDe(c).senhaTemporaria({ para: corpo.email, modelo: 'boas_vindas' });
        // O EmailUsuario já normaliza (trim + minúsculas); o banco normaliza de novo e confere o repetido (MXS15).
        const temRecuperacao = corpo.data_nascimento !== undefined || corpo.email_recuperacao !== undefined;
        const [r] = temRecuperacao
          ? await c.tx.consultar<{ id: string }>(
              'SELECT plataforma.equipe_criar_completo($1, $2, $3, $4, $5, $6::date, $7) AS id',
              [
                corpo.nome,
                corpo.email,
                corpo.perfil,
                hash,
                c.request_id,
                corpo.data_nascimento ?? null,
                corpo.email_recuperacao ?? null,
              ],
            )
          : await c.tx.consultar<{ id: string }>('SELECT plataforma.equipe_criar($1, $2, $3, $4, $5) AS id', [
              corpo.nome,
              corpo.email,
              corpo.perfil,
              hash,
              c.request_id,
            ]);
        if (!r?.id) throw new Error('plataforma.equipe_criar sem id');
        const rota = `POST ${PREFIXO_PLATAFORMA}${C.criar}`;
        return noStore(noContrato(rota, CriarUsuarioEquipeEnviada, { usuario: await membro(c.tx, r.id, rota), email_enviado: true }), 201);
      },
    }),
    definirRotaPlataforma({
      metodo: 'PATCH',
      caminho: C.editar,
      acao: 'plataforma.equipe.editar',
      corpo: EditarUsuarioEquipeCorpo,
      confirmarSenhaAoTrocarEmail: true,
      async executar(c, { corpo, params }) {
        const id = uuidDaRota(params);
        const rota = `PATCH ${PREFIXO_PLATAFORMA}${C.editar}`;
        const { linha, perfil } = await lerMembro(c.tx, id);
        const soRecuperacaoPropria =
          id === c.sessao.superadmin_id &&
          corpo.nome === undefined &&
          corpo.perfil === undefined &&
          corpo.email === undefined &&
          (corpo.data_nascimento !== undefined || corpo.email_recuperacao !== undefined);
        if (!soRecuperacaoPropria) {
          exigirHierarquia(c, { id, perfil }, corpo.email !== undefined ? 'trocar_email' : 'editar');
        }
        if (corpo.perfil !== undefined) exigirHierarquia(c, { id, perfil: corpo.perfil }, 'conceder');
        // O e-mail igual ao atual não é troca (nem auditoria, nem aviso).
        const atual = linha.email.trim().toLowerCase();
        const troca = corpo.email !== undefined && corpo.email !== atual;
        const temBase = corpo.nome !== undefined || corpo.perfil !== undefined || troca;
        const temRec = corpo.data_nascimento !== undefined || corpo.email_recuperacao !== undefined;
        if (!temBase && !temRec) return noStore(await membro(c.tx, id, rota));
        const contas = troca ? contasDe(c) : null;
        const hmac = contas && corpo.email ? { de: contas.hmacEmail(atual), para: contas.hmacEmail(corpo.email) } : null;
        if (temBase) {
          await c.tx.consultar('SELECT plataforma.equipe_editar($1::uuid, $2, $3, $4, $5, $6, $7, $8)', [
            id,
            corpo.nome ?? null,
            corpo.perfil ?? null,
            troca ? corpo.email : null,
            troca ? atual : null,
            hmac?.de ?? null,
            hmac?.para ?? null,
            c.request_id,
          ]);
        }
        if (temRec) {
          await c.tx.consultar(
            'SELECT plataforma.equipe_editar_recuperacao($1::uuid, $2::date, $3, $4, $5, $6)',
            [
              id,
              corpo.data_nascimento ?? null,
              corpo.data_nascimento !== undefined,
              corpo.email_recuperacao ?? null,
              corpo.email_recuperacao !== undefined,
              c.request_id,
            ],
          );
        }
        // RN-CORE-56: o aviso vai ao e-mail ANTIGO, sem citar o novo (depois do COMMIT). Não revoga sessões.
        if (contas) contas.avisarEmailAlterado(atual);
        return noStore(await membro(c.tx, id, rota));
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.situacao,
      acao: 'plataforma.equipe.situacao',
      corpo: SituacaoUsuarioEquipeEntrada,
      async executar(c, { corpo, params }) {
        const id = uuidDaRota(params);
        const rota = `POST ${PREFIXO_PLATAFORMA}${C.situacao}`;
        const { perfil } = await lerMembro(c.tx, id);
        exigirHierarquia(c, { id, perfil }, 'inativar');
        await c.tx.consultar('SELECT plataforma.equipe_situacao($1::uuid, $2, $3)', [id, corpo.ativo, c.request_id]);
        return noStore(await membro(c.tx, id, rota));
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.senhaTemporaria,
      acao: 'plataforma.equipe.enviar_senha_temporaria',
      async executar(c, { params }) {
        const id = uuidDaRota(params);
        const { linha, perfil } = await lerMembro(c.tx, id);
        // Hierarquia antes do limite e do argon2: a recusa não gasta o envio de ninguém.
        exigirHierarquia(c, { id, perfil }, 'enviar_senha_temporaria');
        const { hash } = await contasDe(c).senhaTemporaria({ alvo_id: id, para: linha.email, modelo: 'senha_temporaria_equipe' });
        await c.tx.consultar('SELECT plataforma.equipe_enviar_senha_temporaria($1::uuid, $2, $3)', [id, hash, c.request_id]);
        return noStore(EmailEnviadoResposta.parse({ email_enviado: true }));
      },
    }),
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.auditoria,
      acao: 'plataforma.equipe.auditoria',
      async executar(c) {
        const linhas = await c.tx.consultar<{ ocorrido_em: Date | string }>(
          'SELECT id, acao, ator_id, alvo_id, request_id, ocorrido_em, antes, depois FROM plataforma.equipe_auditoria($1)',
          [LIMITE_AUDITORIA_EQUIPE],
        );
        const eventos = linhas.map((l) => ({ ...l, ocorrido_em: new Date(l.ocorrido_em).toISOString() }));
        return noStore(noContrato(`GET ${PREFIXO_PLATAFORMA}${C.auditoria}`, AuditoriaEquipe, { eventos }));
      },
    }),
  ]);
}
