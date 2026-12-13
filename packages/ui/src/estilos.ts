import type { CSSProperties } from 'react';
import type { Cor, aliasCores, escala, papeis, pesos } from './tokens.js';
import { cores, rodapeLegal } from './tokens.js';

/** Cor do token da marca como `var()`; nunca literal (T-0028). */
export const cor = (nome: Cor | keyof typeof aliasCores): string =>
  `var(--mx-cor-${nome.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)})`;

/** Espaçamentos em múltiplos de 4px (a marca ainda não tem tokens de espaço; ver RD no doc de design). */
export const espaco = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

type Kebab<S extends string> = S extends `${infer A}${infer R}` ? `${A extends Lowercase<A> ? A : `-${Lowercase<A>}`}${Kebab<R>}` : S;
type TamanhoTexto = Kebab<keyof typeof escala | keyof typeof papeis>;
type PesoTexto = Kebab<keyof typeof pesos>;

export const texto = (tamanho: TamanhoTexto, peso?: PesoTexto): CSSProperties => ({
  fontFamily: 'var(--mx-fonte-texto)',
  fontSize: `var(--mx-tamanho-${tamanho})`,
  fontWeight: peso ? `var(--mx-peso-${peso})` : undefined,
  color: cor('grafite'),
});

export const tabular: CSSProperties = { fontVariantNumeric: 'tabular-nums' };
export const numerico: CSSProperties = { ...tabular, textAlign: 'right' };
/** Canto dos botões e do shell. */
export const canto = '6px';

/** Estado desabilitado único (MC-0014): esmaecido e sem cursor de ação. */
export const desabilitadoEstilo = (desabilitado?: boolean): CSSProperties =>
  desabilitado ? { opacity: 0.55, cursor: 'not-allowed' } : { cursor: 'pointer' };

/** Base comum dos botões (MC-0008; "menos é mais", decisão 45): 13 px, altura única de 34 px (`alturaCampo`), canto de 6 px. */
const baseBotao = (peso: Parameters<typeof texto>[1], desabilitado?: boolean): CSSProperties => ({
  ...texto('texto', peso),
  height: 'var(--mx-medida-altura-campo)',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  boxSizing: 'border-box',
  textDecoration: 'none',
  padding: `0 14px`,
  borderRadius: canto,
  /** Centraliza o texto mesmo quando o shell força `display: inline-block` no `<a>` (altura menos as 2 bordas de 1 px). */
  lineHeight: 'calc(var(--mx-medida-altura-campo) - 2px)',
  whiteSpace: 'nowrap',
  ...desabilitadoEstilo(desabilitado),
});

/** Botão principal (MC-0008): azul-noite, texto branco. Um por tela. */
export const botaoPrincipal = (desabilitado?: boolean): CSSProperties => ({
  ...baseBotao('botao-principal', desabilitado),
  background: cor('azulNoite'),
  color: cor('branco'),
  border: `1px solid ${cor('azulNoite')}`,
});

/** Botão destrutivo: confirmar irreversível em erro-texto. */
export const botaoDestrutivo = (desabilitado?: boolean): CSSProperties => ({
  ...botaoPrincipal(desabilitado),
  background: cor('erroTexto'),
  border: `1px solid ${cor('erroTexto')}`,
});

/** Botão secundário (MC-0008): branco, borda de campo, peso médio. */
export const botaoSecundario = (desabilitado?: boolean): CSSProperties => ({
  ...baseBotao('medio', desabilitado),
  background: cor('branco'),
  color: cor('grafite'),
  border: `1px solid ${cor('bordaCampo')}`,
});

/** Hover do botão principal: fundo e borda em grafite (só cor da paleta; sem `filter`). */
const botaoPrincipalHover: CSSProperties = { background: cor('grafite'), border: `1px solid ${cor('grafite')}` };

/** Hover do botão secundário: fundo névoa. */
const botaoSecundarioHover: CSSProperties = { background: cor('nevoa') };

/** Hover do olho do campo de senha: só o ícone escurece (grafite), sem fundo nem borda. */
const olhoHover: CSSProperties = { color: cor('grafite') };
/** Foco do olho: contorno de 2 px em azul-noite por dentro do botão (offset −2 px), pois ele fica colado na borda do campo. */
const focoOlho: CSSProperties = { outline: `2px solid ${cor('azulNoite')}`, outlineOffset: '-2px' };

const contornoFoco = (c: Cor): CSSProperties => ({ outline: `2px solid ${cor(c)}`, outlineOffset: '2px' });
/** Foco visível dos botões (MC-0011): contorno de 2 px em azul-noite. */
export const focoVisivel: CSSProperties = contornoFoco('azulNoite');
/** Foco em fundo escuro (azul-noite, grafite): branco, mesmo traço. Vale dentro de `.mx-fundo-escuro`. */
export const focoVisivelEscuro: CSSProperties = contornoFoco('branco');

const kebabCss = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
/** Propriedades numéricas sem unidade em CSS; uma nova (gridRow, columnCount…) precisa entrar nesta lista. */
const semUnidade = new Set(['lineHeight', 'opacity', 'fontWeight', 'zIndex', 'flex', 'flexGrow', 'flexShrink', 'order']);
const regraCss = (seletor: string, e: CSSProperties) =>
  `${seletor} {\n${Object.entries(e)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `  ${kebabCss(k)}: ${typeof v === 'number' && v !== 0 && !semUnidade.has(k) ? `${v}px` : String(v)};`)
    .join('\n')}\n}\n`;

/** Base comum do rádio e da caixa: sem o visual do navegador, borda de campo, fundo branco. */
const selecaoBase: CSSProperties = {
  appearance: 'none',
  width: 16,
  height: 16,
  margin: 0,
  borderRadius: undefined, // reserva a posição; rádio e caixa preenchem (ordem do CSS gerado)
  border: `1px solid ${cor('bordaCampo')}`,
  background: cor('branco'),
};
/** O que muda ao marcar (rádio e caixa): azul-noite. */
const selecaoMarcada: CSSProperties = {
  border: `1px solid ${cor('azulNoite')}`,
  background: cor('azulNoite'),
};

/** Rádio desmarcado: borda de campo, fundo branco. */
export const radioBase: CSSProperties = { ...selecaoBase, borderRadius: '50%' };
/** O que muda no rádio marcado: azul-noite com ponto branco interno. */
export const radioMarcado: CSSProperties = {
  ...selecaoMarcada,
  boxShadow: `inset 0 0 0 4px ${cor('branco')}`,
};

/** Caixa de seleção desmarcada: borda de campo, fundo branco. */
export const checkboxBase: CSSProperties = { ...selecaoBase, borderRadius: '3px' };
const vistoSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M2 6.5 5 9.5 10 3" fill="none" stroke="${cores.branco}" stroke-width="2"/></svg>`;
/** O que muda na caixa marcada: azul-noite com visto branco (cor dos tokens). */
export const checkboxMarcado: CSSProperties = {
  ...selecaoMarcada,
  backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(vistoSvg)}")`,
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'center',
  backgroundSize: '12px 12px',
};

/** MenuAcoes (T-0099): largura máxima do celular, onde gatilho, ação principal e itens ganham alvo de 44 px. */
const LARGURA_CELULAR = 640;
function cssMenuAcoes(): string {
  const celular = [
    regraCss('.mx-acoes-alvo, .mx-aba', { minHeight: 44 }),
    regraCss('.mx-abas', { gap: espaco.sm }),
    regraCss('.mx-aba', { padding: '0 2px', fontSize: 'var(--mx-tamanho-micro)' }),
  ]
    .join('')
    .trimEnd()
    .split('\n')
    .map((l) => `  ${l}`)
    .join('\n');
  return (
    regraCss('.mx-acoes-item:hover:not([aria-disabled="true"]):not(.mx-acoes-perigo)', { background: cor('nevoa') }) +
    regraCss('.mx-acoes-item.mx-acoes-perigo:hover:not([aria-disabled="true"])', { background: cor('erroFundo'), color: cor('erroTexto') }) +
    regraCss('.mx-acoes-item:focus-visible, .mx-acoes-gatilho:focus-visible, .mx-aba:focus-visible', focoOlho) +
    regraCss('.mx-abas', { display: 'flex', flexWrap: 'nowrap', gap: espaco.lg, overflowX: 'auto', scrollbarWidth: 'none' }) +
    '.mx-abas::-webkit-scrollbar {\n  display: none;\n}\n' +
    regraCss('.mx-aba', { fontSize: 'var(--mx-tamanho-texto)', padding: `0 ${espaco.xs}px`, flex: '0 0 auto' }) +
    regraCss('.mx-aba[aria-selected="false"]:hover', { background: cor('nevoa') }) +
    `@media (max-width: ${LARGURA_CELULAR}px) {\n${celular}\n}\n`
  );
}

/**
 * Janela de cadastro (T-0147, "SIM-JANELA aprovado"; docs/design/janela-cadastro.md): classes `.mx-janela-*` usadas pelo `Dialogo` com `tamanho`.
 * Está no CSS (e não inline) porque a tela cheia no celular depende de media query. O véu começa abaixo do topo do shell (48 px; 52 px no celular).
 */
function cssJanela(): string {
  const raiz = { ...texto('texto'), boxSizing: 'border-box', background: cor('branco'), display: 'flex', flexDirection: 'column', position: 'relative', overflow: 'hidden', maxWidth: '100%', maxHeight: '88vh', borderRadius: 'var(--mx-medida-canto-cartao)', boxShadow: 'var(--mx-sombra-janela)' } as CSSProperties;
  const veu = { position: 'fixed', top: 48, right: 0, bottom: 0, left: 0, zIndex: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 16px', boxSizing: 'border-box', background: 'var(--mx-cor-veu)' } as CSSProperties;
  const cab = { display: 'flex', alignItems: 'center', gap: espaco.md, padding: '0 12px 0 20px', minHeight: 56, flex: 'none', borderBottom: `1px solid ${cor('bordaTabela')}` } as CSSProperties;
  const titulo = { ...texto('titulo-dialogo', 'titulo'), color: cor('azulNoite'), margin: 0, flex: 1, minWidth: 0, lineHeight: 1.25 } as CSSProperties;
  const controle = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, background: 'transparent', color: cor('grafite'), font: 'inherit', flex: 'none', cursor: 'pointer', borderRadius: 'var(--mx-medida-canto-controle)' } as CSSProperties;
  const corpo = { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '16px 20px', display: 'grid', gap: espaco.lg, alignContent: 'start' } as CSSProperties;
  const rodape = { display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: espaco.sm, padding: '12px 20px', flex: 'none', borderTop: `1px solid ${cor('bordaCinza')}`, background: cor('branco'), boxShadow: 'var(--mx-sombra-rodape)' } as CSSProperties;
  const descarteVeu = { position: 'fixed', inset: 0, zIndex: 60, display: 'grid', placeItems: 'center', padding: espaco.lg, boxSizing: 'border-box', background: 'var(--mx-cor-veu)' } as CSSProperties;
  const descarte = { ...texto('texto'), background: cor('branco'), padding: espaco.xl, width: 'min(480px, 92vw)', boxSizing: 'border-box', borderRadius: 'var(--mx-medida-canto-cartao)', boxShadow: 'var(--mx-sombra-janela)', display: 'flex', flexDirection: 'column', gap: espaco.md, position: 'relative' } as CSSProperties;
  const descarteTitulo = { ...texto('titulo-dialogo', 'titulo'), color: cor('azulNoite'), margin: 0, lineHeight: 1.25 } as CSSProperties;
  const descarteTexto = { ...texto('texto'), margin: 0, color: cor('textoSecundario') } as CSSProperties;
  const descarteRodape = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-start', gap: espaco.sm, paddingTop: espaco.xs } as CSSProperties;
  const celular = [
    regraCss('.mx-janela-veu', { top: 52, display: 'block', padding: 0, background: cor('branco') }),
    regraCss('.mx-janela, .mx-janela-media, .mx-janela-grande', { width: '100%', height: '100%', maxHeight: 'none', borderRadius: 0, boxShadow: 'none' }),
    regraCss('.mx-janela-cab', { padding: '0 8px 0 4px', gap: 4, background: cor('azulNoite') }),
    regraCss('.mx-janela-cab .mx-janela-titulo, .mx-janela-voltar', { color: cor('branco') }),
    regraCss('.mx-janela-cab .mx-janela-titulo', { margin: 0, overflowWrap: 'anywhere' }),
    regraCss('.mx-janela-voltar:hover', { background: cor('grafiteMenu') }),
    regraCss('.mx-janela-voltar:focus-visible', { outlineColor: cor('branco') }),
    regraCss('.mx-janela-x', { display: 'none' }),
    regraCss('.mx-janela-voltar', { display: 'inline-flex', minHeight: 44, padding: '0 12px' }),
    regraCss('.mx-janela-corpo', { padding: '16px' }),
    regraCss('.mx-janela-rodape', { padding: '12px 16px' }),
    // MC-0217: os botões do rodapé também têm alvo de 44 px no celular (min-height vence a altura de 34 px).
    regraCss('.mx-janela-rodape .mx-botao, .mx-janela-rodape .mx-botao-secundario, .mx-janela-rodape .mx-botao-destrutivo', { minHeight: 44 }),
    regraCss('.mx-descarte-rodape .mx-botao-destrutivo, .mx-descarte-rodape .mx-botao-secundario', { minHeight: 44 }),
  ]
    .join('')
    .trimEnd()
    .split('\n')
    .map((l) => `  ${l}`)
    .join('\n');
  return (
    regraCss('.mx-janela-veu', veu) +
    regraCss('.mx-janela', raiz) +
    regraCss('.mx-janela-media', { width: 'var(--mx-janela-media)' }) +
    regraCss('.mx-janela-grande', { width: 'var(--mx-janela-grande)' }) +
    `@supports (height: 100dvh) {\n${regraCss('.mx-janela', { maxHeight: '88dvh' }).trimEnd().split('\n').map((l) => `  ${l}`).join('\n')}\n}\n` +
    regraCss('.mx-janela-cab', cab) +
    regraCss('.mx-janela-titulo', titulo) +
    regraCss('.mx-janela-x, .mx-janela-voltar', controle) +
    regraCss('.mx-janela-x', { width: 36, height: 36, fontSize: 18 }) +
    regraCss('.mx-janela-voltar', { ...texto('texto', 'medio'), display: 'none', padding: '0 8px' }) +
    regraCss('.mx-janela-x:hover, .mx-janela-voltar:hover', { background: cor('nevoa') }) +
    regraCss('.mx-janela-x:focus-visible, .mx-janela-voltar:focus-visible', focoVisivel) +
    regraCss('.mx-janela-corpo', corpo) +
    regraCss('.mx-janela-rodape', rodape) +
    regraCss('.mx-descarte-veu', descarteVeu) +
    regraCss('.mx-descarte', descarte) +
    regraCss('.mx-descarte-titulo', descarteTitulo) +
    regraCss('.mx-descarte-texto', descarteTexto) +
    regraCss('.mx-descarte-rodape', descarteRodape) +
    `@media (max-width: ${LARGURA_CELULAR}px) {\n${celular}\n}\n`
  );
}

/**
 * Campos de data na largura do celular (TST-0006, T-0155): no WebKit (iPhone) `input[type=date]` tem largura intrínseca e passava da borda direita.
 * Vale para todo `input[type=date]` do BKO e do /config (campo do pacote, `.campo`, filtros de lista): cabe no container, sem estourar.
 */
export function cssCamposData(): string {
  return (
    regraCss('input[type="date"]', { boxSizing: 'border-box', width: '100%', maxWidth: '100%', minWidth: 0, WebkitAppearance: 'none', appearance: 'none' }) +
    regraCss('input[type="date"]::-webkit-date-and-time-value', { textAlign: 'left' })
  );
}

/**
 * Sino, painel de notificações e rodapé legal (T-0153; componentes.md §5.4 do FDV, simulação aprovada de 30/11).
 * Vidro fosco (T-0163, S5 aprovado): fundo opaco por padrão; com `backdrop-filter`, branco a 84% e desfoque.
 * Celular (T-0154): o painel segue balão ancorado abaixo do sino (92vw, margem de 4vw, 70vh); a folha de baixo saiu.
 * No CSS (e não inline) porque o balão do celular e o rodapé em 2 linhas dependem de media query.
 */
function cssSinoERodape(): string {
  const indentar = (blocos: string[]) =>
    blocos
      .join('')
      .trimEnd()
      .split('\n')
      .map((l) => `  ${l}`)
      .join('\n');
  const celular = indentar([
    regraCss('.mx-notif-painel', { right: 'var(--mx-notif-direita, 0px)', width: '92vw', maxWidth: '92vw' }),
    regraCss('.mx-notif-item, .mx-notif-rodape .mx-botao-secundario', { minHeight: 44 }),
    regraCss('.mx-rodape', { flexDirection: 'column', alignItems: 'flex-start', gap: 0 }),
    regraCss('.mx-rodape-sep-grupo, .mx-rodape-sep-link', { display: 'none' }),
    regraCss('.mx-rodape-links', { display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: espaco.lg }),
    regraCss('.mx-rodape-link', { display: 'inline-flex', alignItems: 'center', minHeight: 44 }),
  ]);
  const vidroSuportado = `@supports (backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)) {\n${indentar([
    regraCss('.mx-notif-painel', { background: 'var(--mx-vidro-fundo)', WebkitBackdropFilter: 'blur(var(--mx-vidro-blur)) saturate(1.1)', backdropFilter: 'blur(var(--mx-vidro-blur)) saturate(1.1)' }),
  ])}\n}\n`;
  const celularAlto = indentar([regraCss('.mx-notif-painel', { maxHeight: '70dvh' })]);
  return (
    regraCss('.mx-sino-caixa', { position: 'relative', display: 'inline-flex' }) +
    regraCss('.mx-sino', { position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 48, height: 48, padding: 0, boxSizing: 'border-box', background: 'transparent', color: cor('branco'), border: '1px solid transparent', borderRadius: 12, cursor: 'pointer' }) +
    regraCss('.mx-sino:hover', { borderColor: cor('azulClaro') }) +
    regraCss('.mx-sino:focus-visible', { outline: `2px solid ${cor('solClaro')}`, outlineOffset: '2px' }) +
    regraCss('.mx-sino-ponto', { position: 'absolute', top: 8, right: 8, width: 12, height: 12, boxSizing: 'border-box', borderRadius: '50%', background: cor('solClaro'), border: `2px solid ${cor('azulNoite')}` }) +
    regraCss('.mx-notif-painel', { ...texto('texto'), position: 'absolute', top: 'calc(100% + 4px)', right: 0, zIndex: 50, width: 380, maxWidth: '92vw', maxHeight: '70vh', display: 'flex', flexDirection: 'column', boxSizing: 'border-box', background: 'var(--mx-vidro-fundo-opaco)', border: '1px solid var(--mx-vidro-borda)', borderRadius: 'var(--mx-medida-canto-cartao)', boxShadow: 'var(--mx-vidro-sombra), 0 0 0 1px var(--mx-vidro-linha)', overflow: 'hidden' }) +
    vidroSuportado +
    regraCss('.mx-notif-painel:focus-visible', focoOlho) +
    regraCss('.mx-notif-cab', { ...texto('rotulo-dado', 'rotulo-dado'), color: cor('rotuloDestaque'), textTransform: 'uppercase', letterSpacing: 'var(--mx-letras-caixa-alta)', margin: 0, padding: `${espaco.md}px ${espaco.lg}px ${espaco.sm}px`, flex: 'none', borderBottom: '1px solid var(--mx-vidro-linha)' }) +
    regraCss('.mx-notif-lista', { flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }) +
    regraCss('.mx-notif-ul', { listStyle: 'none', margin: 0, padding: 0 }) +
    regraCss('.mx-notif-item', { ...texto('texto'), display: 'flex', alignItems: 'flex-start', gap: espaco.md, width: '100%', boxSizing: 'border-box', padding: `${espaco.md}px ${espaco.lg}px`, background: 'transparent', border: 0, textAlign: 'left', textDecoration: 'none', cursor: 'pointer' }) +
    regraCss('.mx-notif-item:hover', { background: 'var(--mx-vidro-hover)' }) +
    regraCss('.mx-notif-item:focus-visible', focoOlho) +
    regraCss('.mx-notif-icone', { display: 'inline-flex', flex: 'none', color: cor('azulNoite') }) +
    regraCss('.mx-notif-icone svg', { width: 16, height: 16 }) +
    regraCss('.mx-notif-corpo', { display: 'grid', gap: espaco.xs, minWidth: 0 }) +
    regraCss('.mx-notif-titulo', { display: 'flex', alignItems: 'center', gap: espaco.sm, fontWeight: 'var(--mx-peso-normal)', color: cor('grafite') }) +
    regraCss('.mx-notif-titulo[data-lida="nao"]', { fontWeight: 'var(--mx-peso-titulo)' }) +
    regraCss('.mx-notif-ponto', { flex: 'none', width: 6, height: 6, borderRadius: '50%', background: cor('solLaranja') }) +
    regraCss('.mx-notif-texto', { ...texto('pequeno'), color: cor('textoSecundario'), overflowWrap: 'anywhere' }) +
    regraCss('.mx-notif-quando', { ...texto('micro'), ...tabular, color: cor('textoSecundario') }) +
    regraCss('.mx-notif-estado', { ...texto('texto'), margin: 0, padding: espaco.xl, textAlign: 'center', color: cor('textoSecundario') }) +
    regraCss('.mx-notif-rodape', { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: espaco.sm, padding: `${espaco.sm}px ${espaco.lg}px`, flex: 'none', borderTop: '1px solid var(--mx-vidro-linha)', background: 'transparent' }) +
    regraCss('.mx-notif-rodape .mx-botao-secundario', { ...texto('pequeno', 'rotulo-campo'), display: 'inline-flex', alignItems: 'center', minHeight: 32, padding: `${espaco.xs + 2}px ${espaco.xs}px`, boxSizing: 'border-box', background: 'transparent', border: 0, boxShadow: 'none', color: cor('azulNoite'), textDecoration: 'none', borderRadius: 'var(--mx-medida-canto-controle)', cursor: 'pointer' }) +
    regraCss('.mx-notif-rodape .mx-botao-secundario:hover:not(:disabled)', { background: 'transparent', textDecoration: 'underline' }) +
    regraCss('.mx-notif-rodape .mx-botao-secundario:disabled', { color: cor('textoApoio'), cursor: 'default' }) +
    regraCss('.mx-notif-rodape .mx-botao-secundario:focus-visible', focoVisivel) +
    // ACH-3B-02: usa altura mínima base (44 px) em vez de var(--mx-altura-rodape-legal), evitando loop circular quando o ResizeObserver do shell mede .mx-rodape para atualizar --mx-altura-rodape-legal no :root.
    regraCss('.mx-rodape', { ...texto('pequeno'), position: 'sticky', bottom: 0, zIndex: 35, width: '100%', minHeight: rodapeLegal.altura, boxSizing: 'border-box', background: cor('azulNoite'), color: cor('claroNaFaixa'), borderTop: '1px solid var(--mx-rodape-borda)', boxShadow: 'var(--mx-sombra-rodape-legal)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: `0 ${espaco.xs}px`, padding: `${espaco.md}px ${espaco.lg}px`, paddingBottom: `max(${espaco.md}px, env(safe-area-inset-bottom))` }) +
    regraCss('.mx-rodape-link', { color: cor('branco'), textDecoration: 'underline', textUnderlineOffset: '3px' }) +
    regraCss('.mx-rodape-link:hover', { color: cor('branco'), opacity: 0.9, textDecorationThickness: '2px' }) +
    regraCss('.mx-rodape-link:focus-visible', focoVisivelEscuro) +
    `@media (max-width: ${LARGURA_CELULAR}px) {\n${celular}\n}\n` +
    `@supports (height: 100dvh) {\n  @media (max-width: ${LARGURA_CELULAR}px) {\n${celularAlto.replace(/^/gm, '  ')}\n  }\n}\n`
  );
}

/**
 * Tabela Padrão Modelo 1 — Corporativo Denso (T-0174): cabeçalho sólido em Azul Noite com texto branco,
 * zebra suave, divisórias leves e hover com destaque suave + filete lateral esquerdo na cor Sol.
 */
function cssTabela(): string {
  return (
    regraCss('.mx-tabela thead th', { background: cor('azulNoite'), color: cor('branco'), fontSize: 'var(--mx-tamanho-micro)', fontWeight: 'var(--mx-peso-cabecalho-tabela)', letterSpacing: '.05em', textTransform: 'uppercase', borderBottom: 0 }) +
    regraCss('.mx-tabela thead th button, .mx-tabela thead th a', { color: cor('branco') }) +
    regraCss('.mx-tabela tbody tr:nth-child(even)', { background: cor('linhaAlternada') }) +
    regraCss('.mx-tabela tbody tr:hover', { background: 'var(--mx-cor-linha-hover)' }) +
    regraCss('.mx-tabela tbody tr:hover td:first-child', { boxShadow: `inset 3px 0 0 ${cor('solLaranja')}` }) +
    regraCss('.mx-tabela-fixa tbody td[data-fixa="sim"]', { background: cor('branco') }) +
    regraCss('.mx-tabela-fixa tbody tr:nth-child(even) td[data-fixa="sim"]', { background: cor('linhaAlternada') }) +
    regraCss('.mx-tabela-fixa tbody tr:hover td[data-fixa="sim"]', { background: cor('nevoa') }) +
    regraCss('.situacao-ativa-texto', { color: cor('grafite'), fontWeight: 'var(--mx-peso-medio)', whiteSpace: 'nowrap' })
  );
}

function cssCamposObrigatorios(): string {
  const seletorCampo =
    'input[required]:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not(:disabled):not([readonly]):not([aria-invalid="true"]), ' +
    'select[required]:not(:disabled):not([aria-invalid="true"]), ' +
    'textarea[required]:not(:disabled):not([readonly]):not([aria-invalid="true"]), ' +
    '[aria-required="true"]:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not(:disabled):not([readonly]):not([aria-invalid="true"]), ' +
    '[data-campo-obrigatorio="true"] input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not(:disabled):not([readonly]):not([aria-invalid="true"]), ' +
    '[data-campo-obrigatorio="true"] select:not(:disabled):not([aria-invalid="true"]), ' +
    '[data-campo-obrigatorio="true"] textarea:not(:disabled):not([readonly]):not([aria-invalid="true"])';
  return (
    regraCss(seletorCampo, {
      backgroundColor: cor('campoObrigatorioFundo'),
      borderColor: cor('campoObrigatorioBorda'),
    }) +
    regraCss('.mx-obrigatorio-ast', {
      color: cor('erroTexto'),
      fontWeight: 'var(--mx-peso-titulo)',
      marginLeft: '2px',
    }) +
    regraCss('.mx-obrigatorio-ast::after', {
      content: '"*"',
    })
  );
}

/** Conteúdo de `botoes.css` (classes `.mx-botao` e `.mx-botao-secundario` para o shell), dos mesmos objetos acima. */
export function gerarCssBotoes(): string {
  return (
    '/* Gerado de estilos.ts (gerarCssBotoes). Não edite à mão: o teste exige igualdade. */\n' +
    regraCss('.mx-botao', botaoPrincipal()) +
    regraCss('.mx-botao-secundario', botaoSecundario()) +
    regraCss('.mx-botao-destrutivo', botaoDestrutivo()) +
    regraCss('.mx-botao:hover:not(:disabled):not([aria-disabled="true"])', botaoPrincipalHover) +
    regraCss('.mx-botao-secundario:hover:not(:disabled):not([aria-disabled="true"])', botaoSecundarioHover) +
    regraCss('.mx-olho:hover:not(:disabled):not([aria-disabled="true"])', olhoHover) +
    regraCss('.mx-botao:focus-visible, .mx-botao-secundario:focus-visible, .mx-botao-destrutivo:focus-visible', focoVisivel) +
    regraCss('.mx-olho:focus-visible', focoOlho) +
    regraCss('.mx-radio', radioBase) +
    regraCss('.mx-radio:checked', radioMarcado) +
    regraCss('.mx-radio:focus-visible', focoVisivel) +
    regraCss('.mx-checkbox', checkboxBase) +
    regraCss('.mx-checkbox:checked', checkboxMarcado) +
    regraCss('.mx-checkbox:focus-visible', focoVisivel) +
    regraCss('.mx-fundo-escuro :focus-visible', focoVisivelEscuro) +
    // h1 em azul-noite em todo o BKO e o /config (validação da marca do shell da v0.3.28); o tamanho segue o papel h1.
    regraCss('h1', { color: cor('azulNoite') }) +
    regraCss('.mx-botao:disabled, .mx-botao-secundario:disabled, .mx-botao-destrutivo:disabled, .mx-botao[aria-disabled="true"], .mx-botao-secundario[aria-disabled="true"], .mx-botao-destrutivo[aria-disabled="true"]', { background: cor('nevoa'), borderColor: cor('bordaTabela'), color: cor('textoSecundario'), cursor: 'not-allowed' }) +
    regraCss('.mx-checkbox:disabled, .mx-radio:disabled', desabilitadoEstilo(true)) +
    cssMenuAcoes() +
    cssJanela() +
    cssSinoERodape() +
    cssCamposData() +
    cssTabela() +
    cssCamposObrigatorios()
  );
}

/** Campo de texto do pacote (input): 13 px, altura única de 34 px, borda de campo e canto de 6 px. A textarea sobrescreve a altura. */
export const campoBase: CSSProperties = {
  ...texto('texto'),
  minHeight: 'var(--mx-medida-altura-campo)',
  border: `1px solid ${cor('bordaCampo')}`,
  borderRadius: canto,
  padding: `0 10px`,
};

/** Mensagem de erro de campo (MC-0015). */
export const mensagemErro: CSSProperties = { ...texto('pequeno'), display: 'block', color: cor('erroTexto') };

/** Visualmente oculto, lido por leitor de tela (região `role="status"` dos erros de campo). */
export const soLeitor: CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  margin: '-1px',
  padding: 0,
  border: 0,
};

/** Texto único da região de erros (igual ao do shell). */
export const avisoErrosCampos = 'Há campos com erro. Confira as mensagens abaixo de cada campo.';

/** Estilo único das duas tabelas (MC-0013; Modelo 1 — Corporativo Denso, T-0174). */
export const tabela = {
  raiz: { ...texto('texto'), width: '100%', borderCollapse: 'collapse', tableLayout: 'auto', background: cor('branco') } as CSSProperties,
  /** th (T-0174, Modelo 1 — Corporativo Denso; SYS-02): Azul Noite sólido, texto branco 12/700 caixa-alta, letter-spacing .05em, sem borda inferior. */
  cabecalho: { ...texto('rotulo-dado', 'cabecalho-tabela'), fontSize: 'var(--mx-tamanho-micro)', color: cor('branco'), textTransform: 'uppercase', letterSpacing: '.05em', textAlign: 'left', padding: '9px 14px', borderBottom: 0, background: cor('azulNoite'), whiteSpace: 'nowrap' } as CSSProperties,
  /** td (T-0174): padding equilibrado 9px 14px, divisória horizontal suave. */
  celula: { height: 'var(--mx-medida-altura-linha-tabela)', padding: '9px 14px', borderBottom: `1px solid ${cor('linhaSuave')}`, verticalAlign: 'middle', overflowWrap: 'normal', wordBreak: 'normal' } as CSSProperties,
  /** Linha par (zebra, decisão 44 A). */
  linhaAlternada: { background: cor('linhaAlternada') } as CSSProperties,
  /** Célula numérica, monetária ou de data: direita, tabular-nums, sem quebra de linha. */
  celulaNumerica: { ...numerico, whiteSpace: 'nowrap' } as CSSProperties,
  /** Selo e ações (MC-0201): sem quebra de linha. O texto comum quebra só entre palavras. */
  celulaSemQuebra: { ...tabular, whiteSpace: 'nowrap' } as CSSProperties,
  /** Legenda de tabela: 13 px (texto), peso 600, à esquerda. */
  legenda: { ...texto('texto', 'rotulo-campo'), textAlign: 'left', padding: espaco.sm } as CSSProperties,
  vazio: { textAlign: 'center', color: cor('textoSecundario'), padding: espaco.xl } as CSSProperties,
};

/** Base do selo de situação (igual ao `.selo` do shell): 12 px, canto 10 px, sem quebra. */
export const seloBase: CSSProperties = { ...texto('selo', 'rotulo-pequeno'), padding: '2px 8px', borderRadius: '10px', whiteSpace: 'nowrap' };

/** Mapa de cores de estado (T-0058). O laranja do sol não é cor de estado. */
export const tons = {
  sucesso: { color: cor('verdeSucesso'), background: cor('ativoFundo') },
  aviso: { color: cor('avisoTexto'), background: cor('avisoFundo') },
  erro: { color: cor('erroTexto'), background: cor('erroFundo') },
  neutro: { color: cor('textoSecundario'), background: cor('inativoFundo') },
} as const satisfies Record<string, { color: string; background: string }>;

/** Faixa lateral de 4 px do tom (fundo + barra na cor do texto), usada por alertas e pendências bloqueantes. */
export const faixaLateral = (tom: { color: string; background: string }): CSSProperties => ({
  background: tom.background,
  borderLeft: `4px solid ${tom.color}`,
});
