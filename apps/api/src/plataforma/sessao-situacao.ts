/**
 * Situação e "Continuar" da sessão do portal `/config` (RN-CORE-41, ADR 0023, T-0141; `CAMINHOS_SESSAO.config` do SDK):
 * - `GET /v1/plataforma/auth/sessao`: pela `superadmin_sessao_situacao` (0094), SEM renovar o uso. `ativa` = 200
 *   `SituacaoSessaoResposta`; `inatividade`/`limite` = 401 `SESSAO_EXPIRADA` com `detalhes.motivo`; `revogada` ou sem
 *   cookie = 401 `NAO_AUTENTICADO`. As outras rotas do portal seguem com o 401 de sempre: quem quer o motivo consulta aqui.
 * - `POST /v1/plataforma/auth/sessao/continuar`: anti-CSRF do portal, conta como uso (`superadmin_sessao_por_token`, a
 *   mesma conferência de toda rota do portal) e devolve a situação. Não reabre sessão expirada: sem sessão válida, o
 *   motivo sai da situação.
 * O máximo é o `expira_em` da sessão (8 h, ou menos quando aberta pelo BKO). `cache-control: no-store` nas duas.
 */
import {
  CAMINHOS_SESSAO,
  COOKIE_CONFIG,
  erros,
  erroSessaoExpirada,
  type SituacaoSessaoResposta,
} from '@macuxierp/platform-sdk';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { situacaoDaSessao } from '../auth/inatividade';
import { exigirCsrf, traduzido } from './rotas';
import type { ServicoPlataforma, SituacaoSessaoConfigLida } from './servico';

/** Linha da situação → 200 (ativa) ou o erro do 401. */
export function respostaSituacaoConfig(l: SituacaoSessaoConfigLida | null): SituacaoSessaoResposta {
  if (!l || l.estado === 'revogada' || !l.iniciada_em || !l.ultimo_uso_em || !l.expira_em) throw erros.naoAutenticado();
  if (l.estado !== 'ativa') throw erroSessaoExpirada(l.estado);
  return situacaoDaSessao({ iniciada_em: l.iniciada_em, ultimo_uso_em: l.ultimo_uso_em, agora: l.agora }, l.expira_em);
}

export function montarSessaoPlataforma(app: FastifyInstance, servico: ServicoPlataforma): void {
  const situacao = async (req: FastifyRequest, reply: FastifyReply) => {
    const l = await servico.situacaoDoToken(req.cookies[COOKIE_CONFIG]);
    // Só o motivo (o superadmin_id vem do log do pedido, quando houver); nada de token nem e-mail.
    if (l?.estado === 'inatividade' || l?.estado === 'limite') req.log.info({ evento: 'sessao.expirada', modulo: 'plataforma', motivo: l.estado }, 'sessão expirada');
    return reply.send(respostaSituacaoConfig(l));
  };

  app.get(CAMINHOS_SESSAO.config.situacao, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    return traduzido(() => situacao(req, reply));
  });

  app.post(CAMINHOS_SESSAO.config.continuar, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    return traduzido(async () => {
      exigirCsrf(req);
      const s = await servico.sessaoDoToken(req.cookies[COOKIE_CONFIG]);
      if (s) req.log = reply.log = req.log.child({ superadmin_id: s.superadmin_id });
      return situacao(req, reply);
    });
  });
}
