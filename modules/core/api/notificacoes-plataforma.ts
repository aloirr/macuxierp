/**
 * Rotas do sino na Plataforma (T-0153, RN-CORE-49): só superadministrador, pelo mesmo plugin de `/v1/plataforma/empresas*`
 * (a ordem de checagem é a da apps/api; as funções `plataforma.notificacao_*` da 0101 gravam a auditoria com o
 * `superadmin_id`, por isso nenhuma rota chama `auditar`). A API revalida com o domain antes de chamar o banco; a
 * mensagem de recusa nunca repete o texto digitado. Nenhuma rota loga título, texto nem link.
 */
import { definirRotaPlataforma, erros, uuidDaRota, type AcaoPlataforma, type RotaPlataforma, type Transacao } from '@macuxierp/platform-sdk';
import { NotificacaoPublicar, PublicacoesConsulta, type NotificacaoPublicacao } from '../contracts';
import { avaliarPublicacao } from '../domain';

export interface RepositorioPlataformaNotificacoes {
  publicarNotificacao(tx: Transacao, p: NotificacaoPublicar & { request_id: string }): Promise<number>;
  listarNotificacoes(tx: Transacao, p: { cursor?: string; limite: number }): Promise<{ itens: NotificacaoPublicacao[]; proximo_cursor: string | null }>;
  retirarNotificacao(tx: Transacao, p: { publicacao_id: string; request_id: string }): Promise<number>;
}

/**
 * Ações da Plataforma para o sino (`ACOES_PLATAFORMA`, só superadmin): `plataforma.notificacao.ver` e
 * `plataforma.notificacao.publicar`.
 */
// `as unknown as AcaoPlataforma`: compila com o SDK sem as ações e com o que já traz (T-0153).
export const ACAO_PLATAFORMA_NOTIFICACAO_VER = 'plataforma.notificacao.ver' as unknown as AcaoPlataforma;
export const ACAO_PLATAFORMA_NOTIFICACAO_PUBLICAR = 'plataforma.notificacao.publicar' as unknown as AcaoPlataforma;

export function rotasPlataformaNotificacoes(repo: RepositorioPlataformaNotificacoes): RotaPlataforma[] {
  return [
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: '/notificacoes',
      acao: ACAO_PLATAFORMA_NOTIFICACAO_VER,
      consulta: PublicacoesConsulta,
      async executar(c, { consulta }) {
        return { corpo: await repo.listarNotificacoes(c.tx, { cursor: consulta.cursor, limite: consulta.limite }) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: '/notificacoes',
      acao: ACAO_PLATAFORMA_NOTIFICACAO_PUBLICAR,
      corpo: NotificacaoPublicar,
      idempotencia: 'obrigatoria',
      async executar(c, { corpo }) {
        const r = avaliarPublicacao(corpo);
        if (!r.ok) {
          const [primeira] = r.violacoes;
          const campos = Object.fromEntries(r.violacoes.map((v) => [v.campo, v.mensagem]));
          throw erros.regra(primeira?.rn ?? 'RN-CORE-49', primeira?.mensagem ?? 'Comunicado inválido', campos);
        }
        const empresas = await repo.publicarNotificacao(c.tx, { ...corpo, titulo: corpo.titulo.trim(), request_id: c.request_id });
        // 0 empresa = a publicação já existia (idempotência pelo `publicacao_id`): nada mudou.
        return { status: empresas > 0 ? 201 : 200, corpo: { publicacao_id: corpo.publicacao_id, empresas, repetida: empresas === 0 } };
      },
    }),
    definirRotaPlataforma({
      metodo: 'DELETE',
      caminho: '/notificacoes/:publicacao_id',
      acao: ACAO_PLATAFORMA_NOTIFICACAO_PUBLICAR,
      async executar(c, { params }) {
        const publicacao_id = uuidDaRota(params, 'publicacao_id');
        const retiradas = await repo.retirarNotificacao(c.tx, { publicacao_id, request_id: c.request_id });
        if (retiradas === 0) throw erros.naoEncontrado('Comunicado');
        return { corpo: { publicacao_id, retiradas } };
      },
    }),
  ];
}
