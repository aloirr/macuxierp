/**
 * T-0149: data e hora do topo do BKO, no fuso do tenant. Funções puras: o instante entra por parâmetro (regra 4: datas em UTC,
 * exibição no fuso do tenant). "Segunda, 30 de novembro de 2026 - 14:47" no desktop e "Seg., 30 nov. 2026 - 14:47" no celular.
 */
import { FUSO_PADRAO } from '@macuxierp/platform-sdk';

/** O fuso IANA do tenant, ou o padrão (America/Manaus) quando vier vazio ou inválido. */
export function fusoValido(fuso: string | null | undefined): string {
  if (!fuso) return FUSO_PADRAO;
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: fuso });
    return fuso;
  } catch {
    return FUSO_PADRAO;
  }
}

type Parte = Intl.DateTimeFormatPartTypes;
function partes(instante: Date, fuso: string | null | undefined, opcoes: Intl.DateTimeFormatOptions): Partial<Record<Parte, string>> {
  const formato = new Intl.DateTimeFormat('pt-BR', { ...opcoes, timeZone: fusoValido(fuso) });
  const mapa: Partial<Record<Parte, string>> = {};
  for (const p of formato.formatToParts(instante)) mapa[p.type] = p.value;
  return mapa;
}

const inicialMaiuscula = (s: string) => (s ? s.charAt(0).toLocaleUpperCase('pt-BR') + s.slice(1) : s);

/** "Segunda, 30 de novembro de 2026": dia da semana sem o "-feira" e com inicial maiúscula. */
export function dataLonga(instante: Date, fuso?: string | null): string {
  const p = partes(instante, fuso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const dia = inicialMaiuscula((p.weekday ?? '').replace(/-feira$/, ''));
  return `${dia}, ${p.day} de ${p.month} de ${p.year}`;
}

/** "Seg., 30 nov. 2026": a versão do celular. */
export function dataCurta(instante: Date, fuso?: string | null): string {
  const p = partes(instante, fuso, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return `${inicialMaiuscula(p.weekday ?? '')}, ${p.day} ${p.month} ${p.year}`;
}

/** "14:47", relógio de 24 h (a meia-noite é "00:00"). */
export function horaDoTopo(instante: Date, fuso?: string | null): string {
  const p = partes(instante, fuso, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${p.hour}:${p.minute}`;
}

export const dataEHoraLonga = (instante: Date, fuso?: string | null): string => `${dataLonga(instante, fuso)} - ${horaDoTopo(instante, fuso)}`;
export const dataEHoraCurta = (instante: Date, fuso?: string | null): string => `${dataCurta(instante, fuso)} - ${horaDoTopo(instante, fuso)}`;

/** Milissegundos até a próxima virada de minuto (de 1 a 60 000): a hora do topo troca no minuto cheio. */
export function msAteOProximoMinuto(instante: Date): number {
  return 60_000 - (instante.getTime() % 60_000);
}

/**
 * Chama `aoTique` a cada virada de minuto cheio (a primeira no próximo minuto, depois de 60 em 60 s) e devolve a função que cancela.
 * O instante atual vem de `agora` para o teste usar relógio falso.
 */
export function agendarVirada(aoTique: (agora: Date) => void, agora: () => Date = () => new Date()): () => void {
  let intervalo: ReturnType<typeof setInterval> | undefined;
  const primeira = setTimeout(() => {
    aoTique(agora());
    intervalo = setInterval(() => aoTique(agora()), 60_000);
  }, msAteOProximoMinuto(agora()));
  return () => {
    clearTimeout(primeira);
    if (intervalo !== undefined) clearInterval(intervalo);
  };
}
