/** Link externo (`https://…`) abre em nova aba com `rel="noopener"`; caminho interno (`/…`) segue na mesma aba. Módulo sem `'use client'`: serve ao servidor e ao cliente. */
export function linkExterno(href: string | null | undefined): boolean {
  return !!href && /^https?:\/\//i.test(href);
}
