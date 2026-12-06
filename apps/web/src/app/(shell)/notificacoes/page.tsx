import type { Metadata } from 'next';
import { Chip } from '@macuxierp/ui';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import { contexto } from '@/lib/sessao';
import { cursorDaUrl, ROTULO_TIPO, TEXTOS_PAGINA_NOTIFICACOES as T, TOM_TIPO } from '@/lib/notificacoes-pagina';
import { BarraRodapeAtualizar } from '@/components/botao-atualizar';
import { listarNotificacoesAcao } from '../notificacoes-acoes';
import { BarraNotificacoes } from './barra-notificacoes';

export const metadata: Metadata = { title: 'Notificações' };

/**
 * T-0153: "Ver todas" do sino. Qualquer usuário da empresa (RN-CORE-50), da mais nova para a mais antiga, paginada por cursor
 * (20 por página). A API é quem filtra por empresa e por usuário; erro da API vira aviso, sem derrubar a página.
 */
export default async function Notificacoes({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { eu } = await contexto();
  const cursor = cursorDaUrl((await searchParams).cursor);
  const r = await listarNotificacoesAcao({ cursor, limite: 20 });
  return (
    <>
      <h1>{T.titulo}{r.ok && <> <span className="contagem apoio">{T.naoLidas(r.lista.nao_lidas)}</span></>}</h1>
      <section className="bloco cartao-tabela" aria-label={T.titulo}>
        {!r.ok ? (
          <p className="erro" role="alert">{T.indisponivel}</p>
        ) : r.lista.itens.length === 0 ? (
          <p className="apoio">{T.vazio}</p>
        ) : (
          <div className="tabela-rolavel">
            <table className="tabela-notificacoes">
              <thead><tr><th scope="col">Comunicado</th><th scope="col">Tipo</th><th scope="col">Publicado em</th><th scope="col">Situação</th></tr></thead>
              <tbody>
                {r.lista.itens.map((n) => (
                  <tr key={n.id}>
                    <td>
                      <strong className={n.lida ? undefined : 'nao-lida'}>{n.link ? <a href={n.link} {...(n.link.startsWith('https://') ? { target: '_blank', rel: 'noopener' } : {})}>{n.titulo}</a> : n.titulo}</strong>
                      {n.texto && <span className="apoio texto-notificacao">{n.texto}</span>}
                    </td>
                    <td><Chip tom={TOM_TIPO[n.tipo]}>{ROTULO_TIPO[n.tipo]}</Chip></td>
                    <td className="num">{formatarDataHora(n.publicado_em, eu.empresa.fuso)}</td>
                    <td>{n.lida ? 'Lida' : <Chip tom="aviso">Não lida</Chip>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {r.ok ? <BarraNotificacoes naoLidas={r.lista.nao_lidas} proximoCursor={r.lista.proximo_cursor} /> : <BarraRodapeAtualizar />}
      </section>
    </>
  );
}
