'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { marcarTodasLidasAcao } from '@/lib/acoes-cliente';
import { TEXTOS_PAGINA_NOTIFICACOES } from '@/lib/notificacoes-pagina';

/** Barra única do rodapé do bloco (regra 12): "Marcar todas como lidas" e "Atualizar" à esquerda e a paginação ("Mais antigas") junto, à direita. */
export function BarraNotificacoes({ naoLidas, proximoCursor }: { naoLidas: number; proximoCursor: string | null }) {
  const roteador = useRouter();
  const [ocupado, setOcupado] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const marcar = async () => {
    setOcupado(true);
    setFalhou(false);
    try {
      const r = await marcarTodasLidasAcao();
      if (r.ok) roteador.refresh();
      else setFalhou(true);
    } catch {
      setFalhou(true);
    } finally {
      setOcupado(false);
    }
  };
  return (
    <div className="barra-acoes barra-bloco barra-rodape-lista">
      <button type="button" className="mx-botao-secundario" disabled={ocupado || naoLidas === 0} onClick={() => void marcar()}>{TEXTOS_PAGINA_NOTIFICACOES.marcarTodas}</button>
      <BotaoAtualizar desabilitado={ocupado} />
      {falhou && <span className="apoio" role="status">{TEXTOS_PAGINA_NOTIFICACOES.falhaMarcar}</span>}
      {proximoCursor && <Link className="mx-botao-secundario botao-direita" href={`/notificacoes?cursor=${encodeURIComponent(proximoCursor)}`}>{TEXTOS_PAGINA_NOTIFICACOES.maisAntigas}</Link>}
    </div>
  );
}
