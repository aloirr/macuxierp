'use client';
import { useEffect, useRef, useState } from 'react';
import { Dialogo } from '@macuxierp/ui';
import {
  MENSAGEM_SESSAO_LIMITE,
  ROTULO_CONTINUAR_SESSAO,
  SESSAO_MAXIMA_MS,
  SituacaoSessaoResposta,
  TITULO_AVISO_SESSAO,
  MotivoExpiracaoSessao,
  type AppSessao,
  type MarcosSessao,
} from '@macuxierp/platform-sdk';
import { ROTAS_SESSAO_WEB, urlExpirou } from '@/lib/sessao-expirada';
import { continuarSessaoAction, type ResultadoContinuar } from './acoes';
import { useSessaoOciosa } from './use-sessao-ociosa';

/** mm:ss do tempo que falta. */
export function formatarRestante(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Marcos do servidor na hora do navegador: o desvio entre `agora` do servidor e o relógio local. */
export function marcosLocais(s: SituacaoSessaoResposta, agoraLocal: number = Date.now()): MarcosSessao {
  const desvio = Date.parse(s.agora) - agoraLocal;
  return { iniciada_em: new Date(Date.parse(s.iniciada_em) - desvio), ultimo_uso_em: new Date(Date.parse(s.ultimo_uso_em) - desvio) };
}

/** Resultado do POST de "Continuar" (botão do aviso ou toque de atividade): marcos novos, ou login com a mensagem; falha não faz nada. */
export function aplicarContinuar(r: ResultadoContinuar, renovar: (m: MarcosSessao) => void, sair: (m: MotivoExpiracaoSessao) => void): void {
  if (r.tipo === 'ok') renovar(marcosLocais(r.situacao));
  else if (r.tipo === 'expirou') sair(r.motivo);
}

/** Parte visual pura (testável sem DOM). Um botão só, no rodapé do bloco (regra 12): "Continuar" ou, no limite, "Fechar". */
export function VisaoAvisoSessao({ restanteMs, podeContinuar, pendente = false, aoContinuar, aoFechar }: {
  restanteMs: number;
  podeContinuar: boolean;
  pendente?: boolean;
  aoContinuar?: () => void;
  aoFechar?: () => void;
}) {
  return (
    <Dialogo
      titulo={TITULO_AVISO_SESSAO}
      aoFechar={() => aoFechar?.()}
      rodape={podeContinuar
        ? <button type="button" className="mx-botao" disabled={pendente} onClick={aoContinuar}>{ROTULO_CONTINUAR_SESSAO}</button>
        : <button type="button" className="mx-botao-secundario" onClick={aoFechar}>Fechar</button>}
    >
      {!podeContinuar && <p role="status" style={{ margin: 0 }}>{MENSAGEM_SESSAO_LIMITE}</p>}
      <p role="timer" aria-live="off" className="contagem-sessao" style={{ margin: 0 }}>{formatarRestante(restanteMs)}</p>
    </Dialogo>
  );
}

/**
 * Aviso "Sua sessão vai expirar" (T-0141), no shell do BKO e no layout do /config. Pega a situação do servidor ao montar
 * (em segundo plano, sem contar uso), agenda o aviso pelo hook e, no fim, sai pela rota `expirou` com a mensagem.
 */
export function AvisoSessao({ app }: { app: AppSessao }) {
  const [marcos, setMarcos] = useState<MarcosSessao | null>(null);
  const [dispensado, setDispensado] = useState(false);
  const [pendente, setPendente] = useState(false);
  const [agora, setAgora] = useState(() => Date.now());
  const sair = (motivo: MotivoExpiracaoSessao) => window.location.assign(urlExpirou(app, motivo));
  // Toque de atividade (T-0141): o servidor só conta requisição; o POST de "Continuar" sai no máximo a cada 5 min com atividade.
  // O servidor manda os marcos; 401 `SESSAO_EXPIRADA` leva ao login com a mensagem; falha de rede não derruba nada.
  const tocarRef = useRef<(() => void) | null>(null);
  const { aviso, renovar } = useSessaoOciosa({ marcos, maximoMs: SESSAO_MAXIMA_MS[app], aoExpirar: sair, aoTocar: () => tocarRef.current?.() });
  tocarRef.current = () => {
    void continuarSessaoAction(app).then((r) => aplicarContinuar(r, renovar, sair));
  };

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await fetch(ROTAS_SESSAO_WEB[app].situacao, { cache: 'no-store', credentials: 'same-origin' });
        if (!vivo) return;
        if (r.status === 401) {
          const m = MotivoExpiracaoSessao.safeParse(((await r.json().catch(() => null)) as { expirou?: unknown } | null)?.expirou);
          if (m.success) sair(m.data);
          return;
        }
        const dados = SituacaoSessaoResposta.safeParse(await r.json().catch(() => null));
        if (r.ok && dados.success) setMarcos(marcosLocais(dados.data));
      } catch {
        /* API fora: sem aviso; o 401 da próxima requisição leva ao login com a mensagem */
      }
    })();
    return () => { vivo = false; };
  }, [app]);

  useEffect(() => {
    if (!aviso) return undefined;
    setDispensado(false);
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [aviso]);

  if (!aviso || dispensado) return null;
  const restanteMs = aviso.fim_em.getTime() - agora;

  const continuar = async () => {
    setPendente(true);
    const r = await continuarSessaoAction(app);
    setPendente(false);
    aplicarContinuar(r, renovar, sair);
  };

  return <VisaoAvisoSessao restanteMs={restanteMs} podeContinuar={aviso.pode_continuar} pendente={pendente} aoContinuar={continuar} aoFechar={() => setDispensado(true)} />;
}
