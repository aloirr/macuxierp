/**
 * O navegador (e o Playwright) leva o botão para a área visível ao clicar, e o evento `scroll` do contêiner chega só no quadro seguinte,
 * depois do clique que abriu o menu: o `MenuAcoes` da ui fecha em qualquer rolagem (capture na janela) e o menu nascia fechado.
 * No `mousedown` de dentro do contêiner das ações, engole os `scroll` dos próximos `janelaMs` (um ouvinte único, na janela, registrado
 * antes do da ui, que só nasce ao abrir). Rolagem da pessoa depois disso continua fechando o menu. Correção definitiva: recado ao designer-ux.
 */
export function ignorarRolagemDoClique(janelaMs = 250): void {
  const engolir = (e: Event) => e.stopImmediatePropagation();
  window.addEventListener('scroll', engolir, { capture: true });
  window.setTimeout(() => window.removeEventListener('scroll', engolir, { capture: true }), janelaMs);
}
