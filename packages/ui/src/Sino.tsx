'use client';

import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { IconeSino, IconeTipoNotificacao } from './IconesNotificacao.js';
import type { TipoNotificacao } from './IconesNotificacao.js';
import { soLeitor } from './estilos.js';
import { linkExterno } from './linkExterno.js';

export type { TipoNotificacao } from './IconesNotificacao.js';

/** Forma estrutural do item (o tipo canônico é `core.notificacao@v1`, em modules/core/contracts). `quando` já vem pronto (data relativa ou curta). */
export interface ItemNotificacao {
  id: string;
  tipo: TipoNotificacao;
  titulo: string;
  texto: string;
  link: string | null;
  publicado_em: string;
  lida: boolean;
  quando: string;
}

export interface PainelNotificacoesProps {
  itens: ItemNotificacao[];
  /** Mostra "Carregando…" no lugar da lista. */
  carregando?: boolean;
  /** Chamado ao clicar num item (o shell marca como lida). Com `link`, o clique também segue o link. */
  aoClicarItem?: (id: string) => void;
  aoMarcarTodas?: () => void;
  hrefVerTodas: string;
  /** Id do `h2` (o painel usa `aria-labelledby`). Gerado quando omitido. */
  idTitulo?: string;
}

export interface SinoProps extends Omit<PainelNotificacoesProps, 'idTitulo'> {
  /** Total de não lidas (vem da API, não do tamanho da página). */
  naoLidas: number;
  aberto: boolean;
  aoAbrir: () => void;
  aoFechar: () => void;
}

/** `aria-label` do sino: "Notificações, 3 não lidas" / "…, 1 não lida" / "…, nenhuma não lida". Sem número visível. */
export function rotuloSino(naoLidas: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(naoLidas) ? naoLidas : 0));
  if (n === 0) return 'Notificações, nenhuma não lida';
  return n === 1 ? 'Notificações, 1 não lida' : `Notificações, ${n} não lidas`;
}

/** Estado do painel, na ordem: carregando, vazio ou lista. */
export function estadoPainel(carregando: boolean | undefined, total: number): 'carregando' | 'vazio' | 'lista' {
  return carregando ? 'carregando' : total === 0 ? 'vazio' : 'lista';
}

interface EventoMinimo {
  key?: string;
  target?: unknown;
}
interface AlvoEventos {
  addEventListener(tipo: string, fn: (e: EventoMinimo) => void): void;
  removeEventListener(tipo: string, fn: (e: EventoMinimo) => void): void;
}
interface ComContains {
  contains(n: unknown): boolean;
}
interface Focavel {
  focus(): void;
}

/**
 * Esc e clique fora fecham o painel. Clique dentro da caixa (sino + painel) não conta como "fora": o sino alterna sozinho.
 * Devolve a função que desliga os ouvintes.
 */
export function ligarFechamento(alvo: AlvoEventos, caixa: ComContains | null, fechar: () => void): () => void {
  const tecla = (e: EventoMinimo) => {
    if (e.key === 'Escape') fechar();
  };
  const fora = (e: EventoMinimo) => {
    if (!caixa?.contains(e.target)) fechar();
  };
  alvo.addEventListener('keydown', tecla);
  alvo.addEventListener('mousedown', fora);
  return () => {
    alvo.removeEventListener('keydown', tecla);
    alvo.removeEventListener('mousedown', fora);
  };
}

/** Foco entra no painel ao abrir e volta ao sino ao fechar (só depois de ter aberto, para não roubar o foco na carga). Devolve "já abriu". */
export function moverFoco(aberto: boolean, jaAbriu: boolean, painel: Focavel | null, sino: Focavel | null): boolean {
  if (aberto) {
    painel?.focus();
    return true;
  }
  if (jaAbriu) sino?.focus();
  return false;
}

function Item({ item, aoClicarItem }: { item: ItemNotificacao; aoClicarItem?: (id: string) => void }) {
  const conteudo: ReactNode = (
    <>
      <span className="mx-notif-icone">
        <IconeTipoNotificacao tipo={item.tipo} tamanho={16} />
      </span>
      <span className="mx-notif-corpo">
        <span className="mx-notif-titulo" data-lida={item.lida ? 'sim' : 'nao'}>
          {!item.lida ? <span className="mx-notif-ponto" aria-hidden="true" /> : null}
          {item.titulo}
          {!item.lida ? <span style={soLeitor}> (não lida)</span> : null}
        </span>
        {item.texto ? <span className="mx-notif-texto">{item.texto}</span> : null}
        <span className="mx-notif-quando">{item.quando}</span>
      </span>
    </>
  );
  const clique = () => aoClicarItem?.(item.id);
  if (item.link) {
    return (
      <a className="mx-notif-item" href={item.link} onClick={clique} {...(linkExterno(item.link) ? { target: '_blank', rel: 'noopener' } : {})}>
        {conteudo}
      </a>
    );
  }
  return (
    <button type="button" className="mx-notif-item" onClick={clique}>
      {conteudo}
    </button>
  );
}

/** Painel de notificações (role="dialog", sem abas). Só o conteúdo: quem abre e fecha é o `Sino`. */
export function PainelNotificacoes({ itens, carregando, aoClicarItem, aoMarcarTodas, hrefVerTodas, idTitulo }: PainelNotificacoesProps) {
  const gerado = useId();
  const tid = idTitulo ?? `${gerado}-t`;
  const estado = estadoPainel(carregando, itens.length);
  return (
    <div className="mx-notif-painel" role="dialog" aria-labelledby={tid} tabIndex={-1}>
      <h2 id={tid} className="mx-notif-cab">
        Notificações
      </h2>
      <div className="mx-notif-lista">
        {estado === 'carregando' ? (
          <p className="mx-notif-estado" role="status">
            Carregando…
          </p>
        ) : estado === 'vazio' ? (
          <p className="mx-notif-estado">Nenhuma notificação</p>
        ) : (
          <ul className="mx-notif-ul">
            {itens.map((i) => (
              <li key={i.id}>
                <Item item={i} aoClicarItem={aoClicarItem} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mx-notif-rodape">
        <a className="mx-botao-secundario" href={hrefVerTodas}>
          Ver todas
        </a>
        <button type="button" className="mx-botao-secundario" onClick={aoMarcarTodas} disabled={!aoMarcarTodas || itens.every((i) => i.lida)}>
          Marcar todas como lidas
        </button>
      </div>
    </div>
  );
}

/**
 * Celular (T-0154): deslocamento do lado direito do painel em relação à caixa do sino, para o balão
 * de 92vw ficar com margem de 4vw dos dois lados (o sino nem sempre fica na borda direita).
 */
export function direitaPainelCelular(direitaCaixa: number, larguraTela: number): number {
  return Math.round(-(larguraTela - direitaCaixa - larguraTela * 0.04));
}

/**
 * Sino do cabeçalho (componentes.md §5.4): 48×48, ícone `bell` 22, ponto Sol claro com aro e SEM número.
 * Controlado: `aberto` vem do shell, que importa `@macuxierp/ui/botoes.css` (painel e balão do celular dependem dele).
 */
export function Sino({ naoLidas, aberto, aoAbrir, aoFechar, ...painel }: SinoProps) {
  const sino = useRef<HTMLButtonElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const jaAbriu = useRef(false);

  useEffect(() => {
    jaAbriu.current = moverFoco(aberto, jaAbriu.current, caixa.current?.querySelector<HTMLElement>('[role="dialog"]') ?? null, sino.current);
  }, [aberto]);

  useLayoutEffect(() => {
    if (!aberto) return;
    const ajustar = () => {
      const el = caixa.current;
      if (!el) return;
      el.style.setProperty('--mx-notif-direita', `${direitaPainelCelular(el.getBoundingClientRect().right, window.innerWidth)}px`);
    };
    ajustar();
    window.addEventListener('resize', ajustar);
    return () => window.removeEventListener('resize', ajustar);
  }, [aberto]);

  useEffect(() => {
    if (!aberto) return;
    return ligarFechamento(document, caixa.current, aoFechar);
  }, [aberto, aoFechar]);

  return (
    <div className="mx-sino-caixa" ref={caixa}>
      <button ref={sino} type="button" className="mx-sino" aria-label={rotuloSino(naoLidas)} aria-haspopup="dialog" aria-expanded={aberto} onClick={() => (aberto ? aoFechar() : aoAbrir())}>
        <IconeSino />
        {naoLidas > 0 ? <span className="mx-sino-ponto" aria-hidden="true" /> : null}
      </button>
      {aberto ? <PainelNotificacoes {...painel} /> : null}
    </div>
  );
}
