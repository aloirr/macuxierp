'use client';
import { useEffect, useRef, useState } from 'react';
import { Dialogo } from '@macuxierp/ui';
import {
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
import type { ResultadoConferencia } from './controle';
import { useSessaoOciosa } from './use-sessao-ociosa';

/**
 * Texto do aviso do limite de 12 h/8 h (premissa do gerente, vai como aviso ao dono do produto). Constante local; pendente de
 * subir ao SDK (`sessao-inatividade.ts`, do engenheiro-software). `MENSAGEM_SESSAO_LIMITE` fica só no login, depois da expiração.
 */
export const TEXTO_AVISO_LIMITE_SESSAO = 'Sua sessão vai chegar ao limite de tempo. Salve o que estiver fazendo.';
export const ROTULO_TEMPO_RESTANTE = 'Tempo restante';

/** Situação no servidor, em segundo plano e sem contar uso: marcos, expirou (401 com o motivo) ou falha (rede, API fora). */
export async function buscarSituacao(app: AppSessao): Promise<ResultadoConferencia> {
  try {
    const r = await fetch(ROTAS_SESSAO_WEB[app].situacao, { cache: 'no-store', credentials: 'same-origin' });
    if (r.status === 401) {
      const m = MotivoExpiracaoSessao.safeParse(((await r.json().catch(() => null)) as { expirou?: unknown } | null)?.expirou);
      return m.success ? { tipo: 'expirou', motivo: m.data } : { tipo: 'falha' };
    }
    const dados = SituacaoSessaoResposta.safeParse(await r.json().catch(() => null));
    return r.ok && dados.success ? { tipo: 'marcos', marcos: marcosLocais(dados.data) } : { tipo: 'falha' };
  } catch {
    return { tipo: 'falha' };
  }
}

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
      {!podeContinuar && <p role="status" className="texto-aviso-sessao">{TEXTO_AVISO_LIMITE_SESSAO}</p>}
      <p className="texto-aviso-sessao">
        {ROTULO_TEMPO_RESTANTE}: <span role="timer" aria-live="off" className="contagem-sessao">{formatarRestante(restanteMs)}</span>
      </p>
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
  const { aviso, renovar } = useSessaoOciosa({ marcos, maximoMs: SESSAO_MAXIMA_MS[app], aoExpirar: sair, aoTocar: () => tocarRef.current?.(), conferir: () => buscarSituacao(app) });
  tocarRef.current = () => {
    void continuarSessaoAction(app).then((r) => aplicarContinuar(r, renovar, sair));
  };

  useEffect(() => {
    let vivo = true;
    void buscarSituacao(app).then((r) => {
      if (!vivo) return;
      if (r.tipo === 'marcos') setMarcos(r.marcos);
      else if (r.tipo === 'expirou') sair(r.motivo);
      // falha (API fora): sem aviso; o 401 da próxima requisição leva ao login com a mensagem
    });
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
