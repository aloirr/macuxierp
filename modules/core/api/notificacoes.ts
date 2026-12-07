/**
 * Rotas do sino (T-0153, RN-CORE-48 a 50). Núcleo `/v1/core/notificacoes*`: qualquer usuário autenticado da empresa; o
 * tenant é o da sessão (RLS) e a leitura é por usuário. Item de outra empresa, retirado ou inexistente = 404 (a RLS
 * esconde a linha). Plataforma `/v1/plataforma/notificacoes*`: só superadministrador, pelo plugin de plataforma.
 * Nenhuma rota loga título, texto nem link.
 */
import { definirRota, erros, type Acao, type RotaModulo } from '@macuxierp/platform-sdk';
import { Id, NotificacoesConsulta, type ListaNotificacoes, type Notificacao } from '../contracts';
import { codificarCursorNotificacao, cortarPagina, decodificarCursorNotificacao, limiteDeNotificacoes } from '../domain';
import type { LinhaNotificacao, RepositorioCore } from './portas';
import { ehSessaoSuporte } from './sessao-suporte';

/**
 * Ação do sino (RN-CORE-50): `core.notificacao.ver`, de todos os perfis, inclusive o analista de implantação.
 */
// `as unknown as Acao`: compila com o SDK que ainda não traz a ação e com o que já traz (T-0153).
export const ACAO_NOTIFICACAO = 'core.notificacao.ver' as unknown as Acao;

export const notificacaoDto = (n: LinhaNotificacao): Notificacao => ({
  id: n.id,
  tipo: n.tipo as Notificacao['tipo'],
  titulo: n.titulo,
  texto: n.texto,
  link: n.link,
  publicado_em: n.publicado_em.toISOString(),
  lida: n.lida,
});

export function rotasNotificacoes(repo: RepositorioCore): RotaModulo[] {
  return [
    definirRota({
      metodo: 'GET',
      caminho: '/notificacoes',
      acao: ACAO_NOTIFICACAO,
      consulta: NotificacoesConsulta,
      async executar(c, { consulta }) {
        const limite = limiteDeNotificacoes(consulta.limite);
        const cursor = consulta.cursor ? decodificarCursorNotificacao(consulta.cursor) : null;
        if (consulta.cursor && !cursor) throw erros.validacao({ cursor: 'Cursor inválido' });
        // Modo suporte (Fase ERP-1B): `usuario_id` é um `superadmin_id` sem linha em `plataforma.usuario`.
        if (ehSessaoSuporte(c.sessao)) {
          const corpo: ListaNotificacoes = { itens: [], nao_lidas: 0, proximo_cursor: null };
          return { corpo, cabecalhos: { 'Cache-Control': 'no-store' } };
        }
        const linhas = await repo.notificacoes(c.tx, { usuario_id: c.sessao.usuario_id, cursor: cursor ? codificarCursorNotificacao(cursor) : null, limite: limite + 1 });
        const pagina = cortarPagina(linhas, limite);
        const corpo: ListaNotificacoes = {
          itens: pagina.itens.map(notificacaoDto),
          nao_lidas: await repo.contarNotificacoesNaoLidas(c.tx, c.sessao.usuario_id),
          proximo_cursor: pagina.proximo_cursor,
        };
        return { corpo, cabecalhos: { 'Cache-Control': 'no-store' } };
      },
    }),
    // `/lidas` (caminho fixo) antes de `/:id/lida`: não colidem, mas a ordem fica explícita.
    definirRota({
      metodo: 'POST',
      caminho: '/notificacoes/lidas',
      acao: ACAO_NOTIFICACAO,
      async executar(c) {
        // Modo suporte (Fase ERP-1B): evita INSERT em `core.notificacao_leitura` (FK para `plataforma.usuario`, 23503).
        if (ehSessaoSuporte(c.sessao)) {
          return { corpo: { marcadas: 0, nao_lidas: 0 } };
        }
        const marcadas = await repo.marcarNotificacoesLidas(c.tx, { usuario_id: c.sessao.usuario_id, agora: c.agora });
        return { corpo: { marcadas, nao_lidas: await repo.contarNotificacoesNaoLidas(c.tx, c.sessao.usuario_id) } };
      },
    }),
    definirRota({
      metodo: 'POST',
      caminho: '/notificacoes/:id/lida',
      acao: ACAO_NOTIFICACAO,
      async executar(c, { params }) {
        const id = Id.safeParse(params.id);
        if (!id.success) throw erros.validacao({ id: 'UUID inválido' });
        // Modo suporte (Fase ERP-1B): evita INSERT em `core.notificacao_leitura` (FK para `plataforma.usuario`, 23503).
        if (ehSessaoSuporte(c.sessao)) {
          return { corpo: { id: id.data, lida: true, nao_lidas: 0 } };
        }
        const achou = await repo.marcarNotificacaoLida(c.tx, { id: id.data, usuario_id: c.sessao.usuario_id, agora: c.agora });
        if (!achou) throw erros.naoEncontrado('Notificação');
        return { corpo: { id: id.data, lida: true, nao_lidas: await repo.contarNotificacoesNaoLidas(c.tx, c.sessao.usuario_id) } };
      },
    }),
  ];
}
