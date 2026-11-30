'use client';
import { createContext, useEffect, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

/** Espera depois da última tecla antes de aplicar a busca (RD-2382). */
export const ESPERA_BUSCA_MS = 400;

/** URL da lista com os filtros preenchidos do formulário; os vazios saem e o cursor não entra (filtro novo volta à 1ª página). */
export function urlDosFiltros(rota: string, dados: Iterable<[string, FormDataEntryValue]>): string {
  const p = new URLSearchParams();
  for (const [k, v] of dados) if (typeof v === 'string' && v.trim() !== '') p.append(k, v.trim());
  const q = p.toString();
  return q ? `${rota}?${q}` : rota;
}

/** Texto livre do filtro (busca, texto). O campo do seletor com busca (`role=combobox`) fica de fora: ele aplica ao escolher (`FiltroBusca`), não a cada tecla. */
const ehTexto = (el: EventTarget): el is HTMLInputElement => el instanceof HTMLInputElement && (el.type === 'text' || el.type === 'search') && el.getAttribute('role') !== 'combobox';
const ehBuscaDeEntidade = (el: EventTarget): boolean => el instanceof HTMLInputElement && el.getAttribute('role') === 'combobox';

/** Aplica os filtros do formulário (usado pelo filtro com busca depois da escolha). */
export const AplicarFiltros = createContext<() => void>(() => undefined);

/**
 * Filtros da lista sem o botão "Filtrar" (RD-2382): o texto se aplica ao digitar (com espera) ou com Enter; os seletores e as datas,
 * ao mudar. Com JS a navegação é `router.replace`, que mantém o foco e o que foi digitado. Sem JS o formulário continua GET e o botão
 * "Filtrar" só aparece nesse caso (CSS `scripting: none`).
 */
export function FiltrosLista({ rota, children }: { rota: string; children: ReactNode }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelar = () => {
    if (espera.current) clearTimeout(espera.current);
    espera.current = null;
  };
  useEffect(() => cancelar, []);
  const aplicar = () => {
    cancelar();
    if (form.current) router.replace(urlDosFiltros(rota, new FormData(form.current)), { scroll: false });
  };
  return (
    <form
      ref={form}
      method="get"
      action={rota}
      className="filtros"
      role="search"
      aria-label="Filtros"
      onSubmit={(e) => {
        e.preventDefault();
        aplicar();
      }}
      onKeyDown={(e) => {
        // Enter aplica já: com o botão oculto, nem todo navegador faz o envio implícito.
        if (e.key !== 'Enter' || e.defaultPrevented || !ehTexto(e.target)) return;
        e.preventDefault();
        aplicar();
      }}
      onChange={(e) => {
        if (ehBuscaDeEntidade(e.target)) return; // digitar na busca não filtra: a escolha filtra
        if (!ehTexto(e.target)) return aplicar();
        cancelar();
        espera.current = setTimeout(aplicar, ESPERA_BUSCA_MS);
      }}
    >
      <AplicarFiltros.Provider value={aplicar}>{children}</AplicarFiltros.Provider>
    </form>
  );
}
