/**
 * Gestão da equipe de plataforma no menu Acesso do `/config` (T-0140-B; ADR 0012, emenda aprovada em R-20261128-205823).
 * Só as funções SECURITY DEFINER da lista fechada da 0093 (banco-dados), que tomam a trava da equipe, revalidam a
 * sessão e o perfil do ator (MXS01/MXS13), guardam o último administrador ativo (MXS14) e o e-mail (MXS15) e gravam a
 * auditoria na mesma transação:
 * - `equipe_criar(nome, email, perfil, senha_hash, request_id) → uuid`, `equipe_editar(id, nome, perfil, request_id)`
 *   (NULL = não muda), `equipe_situacao(id, ativo, request_id)`, `equipe_auditoria(limite)`, `equipe_listar()` com o
 *   perfil (preenchido só quando o ator é superadmin).
 * - Autorização na API: o perfil VIGENTE do ator vem da `superadmin_sessao_por_token` (0093, coluna `perfil`), lida do
 *   banco a cada pedido; `exigirAcaoPlataforma` aplica `permiteAcaoPlataforma(perfil, acao)` antes do corpo, da
 *   Idempotency-Key e de qualquer transação da rota. A função SQL revalida.
 * - A senha provisória sai uma vez, no 201 do `POST /equipe`, com `CABECALHOS_SENHA_PROVISORIA` (no-store): a
 *   Idempotency-Key conclui sem corpo e o reenvio é 409 (`executarIdempotentePlataforma`); só o hash argon2id vai ao banco.
 * - Nome, e-mail e senha nunca vão para log, erro ou auditoria.
 */
import {
  AuditoriaEquipe,
  CABECALHOS_SENHA_PROVISORIA,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CriarUsuarioEquipeEntrada,
  CriarUsuarioEquipeResposta,
  definirPluginPlataforma,
  definirRotaPlataforma,
  EditarUsuarioEquipeEntrada,
  erros,
  LIMITE_AUDITORIA_EQUIPE,
  PerfilPlataforma,
  permiteAcaoPlataforma,
  PREFIXO_PLATAFORMA,
  SituacaoUsuarioEquipeEntrada,
  UsuarioEquipe,
  usuarioEquipeDaLinha,
  uuidDaRota,
  type AcaoPlataforma,
  type LinhaEquipeBanco,
  type PluginPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import type { z } from 'zod';
import { gerarHashSenha, type ParametrosArgon2 } from '../auth/senha';
import { gerarSenhaTemporaria } from '../auth/senha-temporaria';

/** A lista da 0093, com o perfil (a função aceita os dois perfis e só devolve o perfil ao superadmin). */
export const SQL_EQUIPE_LISTAR = 'SELECT id, nome, email, situacao, ultimo_acesso, perfil FROM plataforma.equipe_listar()';

/** 403 `PERFIL_SEM_PERMISSAO` se o perfil vigente não tem a ação (matriz da T-0140-B). */
export function exigirAcaoPlataforma(perfil: PerfilPlataforma, acao: AcaoPlataforma): void {
  if (!permiteAcaoPlataforma(perfil, acao)) throw erros.perfilSemPermissao();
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
 * A linha do membro, com o perfil. A `equipe_listar()` só preenche o `perfil` quando o ator é superadmin NAQUELE momento:
 * sem ele, o ator foi rebaixado por outra requisição depois da checagem da rota (D1: dois administradores se rebaixando em
 * paralelo) e a resposta é 403 `PERFIL_SEM_PERMISSAO`, como na próxima chamada, nunca 500 do contrato.
 */
async function membro(tx: Transacao, id: string, rota: string): Promise<Membro> {
  const linhas = await tx.consultar<LinhaEquipeBanco>(SQL_EQUIPE_LISTAR);
  const l = linhas.find((x) => x.id === id);
  if (!l) throw erros.naoEncontrado('Usuário da equipe');
  if (l.perfil === null || l.perfil === undefined) throw erros.perfilSemPermissao();
  return noContrato(rota, UsuarioEquipeComPerfil, usuarioEquipeDaLinha(l, { verEmail: true, verPerfil: true }));
}

interface Escrita {
  id: string;
  ator: string;
  rota: string;
  mudanca: { nome?: string; perfil?: PerfilPlataforma; ativo?: boolean };
}

/**
 * Escrita sobre um membro: a linha é lida ANTES (ator ainda superadmin com sessão válida; alvo inexistente = 404). Se o
 * alvo é o próprio ator, a resposta sai da linha lida mais a mudança, sem reler: a inativação revoga a sessão dele (a
 * lista daria MXS01 e desfaria a escrita) e o rebaixamento tira o perfil da lista. Senão, relê depois da escrita.
 */
async function escreverMembro(tx: Transacao, p: Escrita, escrever: () => Promise<unknown>): Promise<Membro> {
  const antes = await membro(tx, p.id, p.rota);
  await escrever();
  if (p.id !== p.ator) return membro(tx, p.id, p.rota);
  const { ativo, ...resto } = p.mudanca;
  return noContrato(p.rota, UsuarioEquipeComPerfil, { ...antes, ...resto, ...(ativo === false ? { situacao: 'inativo' } : {}) });
}

const noStore = <T>(corpo: T, status = 200) => ({ status, corpo, cabecalhos: { ...CABECALHOS_SENHA_PROVISORIA } });

/** O plugin da gestão da equipe (montado pela apps/api ao lado dos plugins dos módulos). */
export function pluginEquipePlataforma(o: { argon2: ParametrosArgon2; gerarSenha?: () => string }): PluginPlataforma {
  const gerarSenha = o.gerarSenha ?? gerarSenhaTemporaria;
  const C = CAMINHOS_EQUIPE_PLATAFORMA;
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.criar,
      acao: 'plataforma.equipe.criar',
      idempotencia: 'obrigatoria',
      corpo: CriarUsuarioEquipeEntrada,
      async executar(c, { corpo }) {
        const senha = gerarSenha();
        const hash = await gerarHashSenha(senha, o.argon2);
        // O EmailUsuario já normaliza (trim + minúsculas); o banco normaliza de novo e confere o repetido (MXS15).
        const [r] = await c.tx.consultar<{ id: string }>('SELECT plataforma.equipe_criar($1, $2, $3, $4, $5) AS id', [corpo.nome, corpo.email, corpo.perfil, hash, c.request_id]);
        if (!r?.id) throw new Error('plataforma.equipe_criar sem id');
        const rota = `POST ${PREFIXO_PLATAFORMA}${C.criar}`;
        const resposta = noContrato(rota, CriarUsuarioEquipeResposta, { usuario: await membro(c.tx, r.id, rota), senha_provisoria: senha });
        return noStore(resposta, 201);
      },
    }),
    definirRotaPlataforma({
      metodo: 'PATCH',
      caminho: C.editar,
      acao: 'plataforma.equipe.editar',
      corpo: EditarUsuarioEquipeEntrada,
      async executar(c, { corpo, params }) {
        const id = uuidDaRota(params);
        const p: Escrita = { id, ator: c.sessao.superadmin_id, rota: `PATCH ${PREFIXO_PLATAFORMA}${C.editar}`, mudanca: corpo };
        const sql = 'SELECT plataforma.equipe_editar($1::uuid, $2, $3, $4)';
        return noStore(await escreverMembro(c.tx, p, () => c.tx.consultar(sql, [id, corpo.nome ?? null, corpo.perfil ?? null, c.request_id])));
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.situacao,
      acao: 'plataforma.equipe.situacao',
      corpo: SituacaoUsuarioEquipeEntrada,
      async executar(c, { corpo, params }) {
        const id = uuidDaRota(params);
        const p: Escrita = { id, ator: c.sessao.superadmin_id, rota: `POST ${PREFIXO_PLATAFORMA}${C.situacao}`, mudanca: { ativo: corpo.ativo } };
        const sql = 'SELECT plataforma.equipe_situacao($1::uuid, $2, $3)';
        return noStore(await escreverMembro(c.tx, p, () => c.tx.consultar(sql, [id, corpo.ativo, c.request_id])));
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
