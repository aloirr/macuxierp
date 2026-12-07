/**
 * Sanitizador estrito por allowlist para HTML de e-mails (ADR 0029):
 * - Remove completamente tags perigosas e seu conteúdo (`script`, `style`, `iframe`, `object`, `embed`, `form`, `svg`, `math`, `template`, `noscript`, `head`, `meta`, `link`, `base`).
 * - Remove todos os atributos `on*`, `srcdoc`, `formaction`, `xlink:href` e qualquer URL `javascript:`, `vbscript:`, `data:text/html` ou `data:image/svg+xml`.
 * - Neutraliza imagens externas (`<img src="http(s)://...">`) trocando `src` por `data-mx-src` (bloqueio de pixels de rastreamento até clique explícito em "Carregar imagens") e sinaliza `temImagemExterna: true`.
 * - Remove propriedades CSS perigosas (`url(...)`, `expression(...)`, `behavior`, `@import`).
 */

const TAGS_DESCARTAR_CONTEUDO = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'svg',
  'math',
  'template',
  'head',
  'meta',
  'link',
  'base',
  'title',
  'audio',
  'video',
  'source',
]);

const TAGS_PERMITIDAS = new Set([
  'a',
  'abbr',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'col',
  'colgroup',
  'dd',
  'del',
  'div',
  'dl',
  'dt',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'ins',
  'li',
  'mark',
  'ol',
  'p',
  'pre',
  'q',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);

const TAGS_VAZIAS = new Set(['br', 'hr', 'img', 'col']);

const ATRIBUTOS_PERMITIDOS: Readonly<Record<string, ReadonlySet<string>>> = {
  '*': new Set(['title', 'dir', 'lang', 'style']),
  a: new Set(['href', 'title', 'target', 'rel']),
  img: new Set(['src', 'alt', 'title', 'width', 'height']),
  td: new Set(['colspan', 'rowspan', 'align', 'valign']),
  th: new Set(['colspan', 'rowspan', 'align', 'valign', 'scope']),
  table: new Set(['cellpadding', 'cellspacing', 'width', 'align']),
};

const PROPRIEDADES_CSS_PERMITIDAS = new Set([
  'color',
  'background-color',
  'font-weight',
  'font-style',
  'font-size',
  'text-align',
  'text-decoration',
  'margin',
  'margin-top',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'padding',
  'padding-top',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'border',
  'border-top',
  'border-bottom',
  'border-left',
  'border-right',
  'border-collapse',
  'line-height',
  'max-width',
  'height',
]);

export interface ResultadoSanitizacaoHtml {
  html: string;
  temImagemExterna: boolean;
}

function escaparAttr(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodificarEntidadesBasicas(texto: string): string {
  return texto
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16) || 0))
    .replace(/&#(\d+);?/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10) || 0))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function removerControleEEspacos(texto: string): string {
  return [...texto].filter((ch) => ch.charCodeAt(0) > 0x20).join('');
}

function urlSeguraHref(valor: string): string | null {
  const dec = removerControleEEspacos(decodificarEntidadesBasicas(valor));
  if (!dec) return null;
  const baixo = dec.toLowerCase();
  if (
    baixo.startsWith('https://') ||
    baixo.startsWith('http://') ||
    baixo.startsWith('mailto:') ||
    baixo.startsWith('tel:') ||
    baixo.startsWith('#')
  ) {
    return valor.trim();
  }
  return null;
}

function sanitizarUrlImg(valor: string): { tipo: 'externa' | 'inline' | 'bloqueada'; url?: string } {
  const dec = removerControleEEspacos(decodificarEntidadesBasicas(valor));
  const baixo = dec.toLowerCase();
  if (baixo.startsWith('https://') || baixo.startsWith('http://')) {
    return { tipo: 'externa', url: valor.trim() };
  }
  if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=]+$/i.test(dec)) {
    return { tipo: 'inline', url: dec };
  }
  return { tipo: 'bloqueada' };
}

function sanitizarCssInline(valor: string): { css: string; tinhaImagemExterna: boolean } {
  const limpo: string[] = [];
  let tinhaImagemExterna = false;
  for (const declaracao of valor.split(';')) {
    const idx = declaracao.indexOf(':');
    if (idx <= 0) continue;
    const prop = declaracao.slice(0, idx).trim().toLowerCase();
    const val = declaracao.slice(idx + 1).trim();
    if (!val) continue;
    if (/url\s*\(/i.test(val)) {
      if (/https?:\/\//i.test(val)) tinhaImagemExterna = true;
      continue;
    }
    if (/(expression|javascript:|vbscript:|@import|behavior|-moz-binding)/i.test(val)) continue;
    if (!PROPRIEDADES_CSS_PERMITIDAS.has(prop)) continue;
    if (val.length > 120) continue;
    limpo.push(`${prop}:${val}`);
  }
  return { css: limpo.join(';'), tinhaImagemExterna };
}

function lerAtributos(bruto: string): Array<{ nome: string; valor: string }> {
  const lista: Array<{ nome: string; valor: string }> = [];
  const rx = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(bruto)) !== null) {
    const nome = (m[1] ?? '').toLowerCase();
    const valor = m[2] ?? m[3] ?? m[4] ?? '';
    if (nome) lista.push({ nome, valor });
  }
  return lista;
}

/** Sanitiza HTML bruto de e-mail para armazenamento seguro em `corpo_html_sanitizado`. */
export function sanitizarHtmlEmail(bruto: string): ResultadoSanitizacaoHtml {
  if (!bruto || !bruto.trim()) return { html: '', temImagemExterna: false };

  // Remove comentários HTML e declarações DOCTYPE/CDATA
  let texto = bruto
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '');

  // Remove tags perigosas junto com o conteúdo interno (loop protege contra aninhamento ofuscado)
  let anterior = '';
  while (anterior !== texto) {
    anterior = texto;
    for (const tag of TAGS_DESCARTAR_CONTEUDO) {
      const rxPar = new RegExp(`<${tag}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
      const rxSolta = new RegExp(`<\\/?${tag}(?:\\s[^>]*)?\\/?>`, 'gi');
      texto = texto.replace(rxPar, '').replace(rxSolta, '');
    }
  }

  let temImagemExterna = false;
  const pilha: string[] = [];
  let saida = '';
  let pos = 0;

  const rxTag = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)(\s[^<>]*)?(\/?)>/g;
  let match: RegExpExecArray | null;

  while ((match = rxTag.exec(texto)) !== null) {
    // Texto fora de tag: escapa < e > remanescentes
    if (match.index > pos) {
      saida += texto.slice(pos, match.index).replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    pos = rxTag.lastIndex;

    const fechando = match[1] === '/';
    const tag = (match[2] ?? '').toLowerCase();
    const attrsBruto = match[3] ?? '';

    if (!TAGS_PERMITIDAS.has(tag)) {
      continue;
    }

    if (fechando) {
      if (TAGS_VAZIAS.has(tag)) continue;
      const idx = pilha.lastIndexOf(tag);
      if (idx >= 0) {
        while (pilha.length > idx) {
          saida += `</${pilha.pop()}>`;
        }
      }
      continue;
    }

    const attrsSaida: string[] = [];
    const globais = ATRIBUTOS_PERMITIDOS['*']!;
    const daTag = ATRIBUTOS_PERMITIDOS[tag];
    let ehLink = false;

    for (const { nome, valor } of lerAtributos(attrsBruto)) {
      if (nome.startsWith('on') || nome === 'srcdoc' || nome === 'formaction' || nome.includes(':')) {
        continue;
      }
      if (!globais.has(nome) && !daTag?.has(nome)) {
        continue;
      }
      if (nome === 'style') {
        const { css, tinhaImagemExterna } = sanitizarCssInline(valor);
        if (tinhaImagemExterna) temImagemExterna = true;
        if (css) attrsSaida.push(`style="${escaparAttr(css)}"`);
        continue;
      }
      if (tag === 'a' && nome === 'href') {
        const segura = urlSeguraHref(valor);
        if (segura) {
          attrsSaida.push(`href="${escaparAttr(segura)}"`);
          ehLink = true;
        }
        continue;
      }
      if (tag === 'a' && (nome === 'target' || nome === 'rel')) {
        continue;
      }
      if (tag === 'img' && nome === 'src') {
        const img = sanitizarUrlImg(valor);
        if (img.tipo === 'externa' && img.url) {
          temImagemExterna = true;
          attrsSaida.push(`data-mx-src="${escaparAttr(img.url)}"`);
          attrsSaida.push('data-mx-bloqueada="1"');
        } else if (img.tipo === 'inline' && img.url) {
          attrsSaida.push(`src="${escaparAttr(img.url)}"`);
        }
        continue;
      }
      if ((nome === 'width' || nome === 'height') && !/^\d{1,4}(px|%)?$/i.test(valor.trim())) {
        continue;
      }
      attrsSaida.push(`${nome}="${escaparAttr(valor)}"`);
    }

    if (ehLink) {
      attrsSaida.push('target="_blank"');
      attrsSaida.push('rel="noopener noreferrer nofollow"');
    }

    const attrsStr = attrsSaida.length > 0 ? ` ${attrsSaida.join(' ')}` : '';
    if (TAGS_VAZIAS.has(tag)) {
      saida += `<${tag}${attrsStr}>`;
    } else {
      saida += `<${tag}${attrsStr}>`;
      pilha.push(tag);
    }
  }

  if (pos < texto.length) {
    saida += texto.slice(pos).replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  while (pilha.length > 0) {
    saida += `</${pilha.pop()}>`;
  }

  return { html: saida.trim(), temImagemExterna };
}

/** Converte texto simples em HTML seguro com quebras de linha preservadas. */
export function textoParaHtmlSeguro(texto: string): string {
  const escapado = texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return escapado
    .split(/\r?\n\r?\n/)
    .map((p) => `<p>${p.replace(/\r?\n/g, '<br>')}</p>`)
    .join('');
}

export interface AnexoInlineCid {
  filename: string;
  contentBase64: string;
  contentType: string;
  contentId: string;
}

/**
 * Converte `<img src="data:image/(png|jpeg|jpg|gif|webp);base64,...">` em `src="cid:mx-assinatura-<idx>"`
 * com os respectivos anexos inline para compatibilidade com Gmail, Outlook e Apple Mail via Resend.
 */
export function extrairImagensInlineParaCid(html: string): {
  html: string;
  anexosInline: AnexoInlineCid[];
} {
  const anexosInline: AnexoInlineCid[] = [];
  let idx = 0;
  const convertido = html.replace(
    /(<img\b[^>]*?\bsrc=)(["'])data:image\/(png|jpeg|jpg|gif|webp);base64,([a-zA-Z0-9+/=]+)\2/gi,
    (_m, antes: string, aspa: string, tipoBruto: string, base64: string) => {
      idx += 1;
      const tipo = tipoBruto.toLowerCase();
      const mime = tipo === 'jpg' ? 'image/jpeg' : `image/${tipo}`;
      const ext = tipo === 'jpeg' ? 'jpg' : tipo;
      const contentId = `mx-assinatura-${idx}`;
      anexosInline.push({
        filename: `assinatura-${idx}.${ext}`,
        contentBase64: base64,
        contentType: mime,
        contentId,
      });
      return `${antes}${aspa}cid:${contentId}${aspa}`;
    },
  );
  return { html: convertido, anexosInline };
}
