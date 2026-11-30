'use client';
import { Sino, type ItemNotificacao } from '@macuxierp/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { listarNotificacoesAcao, marcarLidaAcao, marcarTodasLidasAcao } from '@/lib/acoes-cliente';
import { INTERVALO_SINO_MS, LIMITE_SINO, ROTA_NOTIFICACOES, marcarLocal, marcarTodasLocal, paraItem } from '@/lib/notificacoes';

/**
 * T-0153: sino do cabeçalho do BKO, antes do perfil. Busca as 10 mais novas ao montar, ao abrir o painel, ao focar a janela e, no máximo,
 * a cada 5 minutos (sem polling agressivo). Clicar no item marca como lida e segue o link; "Marcar todas como lidas" zera o ponto.
 * Erro da API: o sino fica sem ponto e a página segue de pé (sem mensagem, sem quebra). `quando` sai no fuso do tenant.
 */
export function SinoTopo({ fuso }: { fuso: string }) {
  const [aberto, setAberto] = useState(false);
  const [itens, setItens] = useState<ItemNotificacao[]>([]);
  const [naoLidas, setNaoLidas] = useState(0);
  const [carregando, setCarregando] = useState(true);
  const ultima = useRef(0);

  const buscar = useCallback(async (forcar: boolean) => {
    if (!forcar && Date.now() - ultima.current < INTERVALO_SINO_MS) return;
    ultima.current = Date.now();
    try {
      const r = await listarNotificacoesAcao({ limite: LIMITE_SINO });
      if (r.ok) {
        const agora = new Date();
        setItens(r.lista.itens.map((n) => paraItem(n, agora, fuso)));
        setNaoLidas(r.lista.nao_lidas);
      } else {
        setItens([]);
        setNaoLidas(0);
      }
    } catch {
      setItens([]);
      setNaoLidas(0);
    } finally {
      setCarregando(false);
    }
  }, [fuso]);

  useEffect(() => {
    void buscar(true);
    const ao = () => void buscar(false);
    const timer = setInterval(ao, INTERVALO_SINO_MS);
    window.addEventListener('focus', ao);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', ao);
    };
  }, [buscar]);

  const abrir = () => {
    setAberto(true);
    void buscar(true);
  };
  const fechar = useCallback(() => setAberto(false), []);
  const clicar = (id: string) => {
    const r = marcarLocal(itens, naoLidas, id);
    setItens(r.itens);
    setNaoLidas(r.naoLidas);
    void marcarLidaAcao(id).catch(() => undefined);
  };
  const marcarTodas = () => {
    const r = marcarTodasLocal(itens);
    setItens(r.itens);
    setNaoLidas(r.naoLidas);
    void marcarTodasLidasAcao().catch(() => undefined);
  };

  return <Sino naoLidas={naoLidas} aberto={aberto} aoAbrir={abrir} aoFechar={fechar} itens={itens} carregando={carregando} aoClicarItem={clicar} aoMarcarTodas={marcarTodas} hrefVerTodas={ROTA_NOTIFICACOES} />;
}
