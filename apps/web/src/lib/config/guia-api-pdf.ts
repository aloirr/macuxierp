import {
  LIMITE_DESCOMPRESSAO_REST_BYTES,
  METADADOS_RECURSOS_REST,
  RECURSOS_API_REST,
  RECURSOS_OBRIGATORIOS_MVP,
} from '@macuxierp/platform-sdk';
import {
  EVENTOS_WEBHOOK_ATIVOS,
  RECURSOS_MATRIZ_CADASTROS,
  RECURSOS_MATRIZ_OPERACIONAIS,
  URL_BASE_API_REST,
  type ItemMatrizRecurso,
} from './api-rest';

/**
 * Gerador determinístico e sem dependências externas do Guia da API REST v1 do Macuxi ERP em PDF 1.4.
 * Usa Helvetica e Helvetica-Bold em WinAnsi (latin-1) com cabeçalho Azul Noite e filete Sol da marca Macuxi.
 */

const LARGURA_A4 = 595.28;
const ALTURA_A4 = 841.89;
const MARGEM_X = 42;
const LARGURA_UTIL = LARGURA_A4 - MARGEM_X * 2;
const BASE_RODAPE = 44;

/** Converte texto UTF-8 para bytes WinAnsi seguros dentro de string PDF literal `(...)`. */
function escaparPdf(texto: string): string {
  let out = '';
  for (const ch of texto) {
    const cp = ch.codePointAt(0) ?? 32;
    let b = cp;
    if (cp === 0x2014 || cp === 0x2013 || cp === 0x2212) b = 0x2d; // em-dash/en-dash/minus -> '-'
    else if (cp === 0x2022 || cp === 0x00b7) b = 0xb7; // bullet / middle dot
    else if (cp === 0x2018 || cp === 0x2019) b = 0x27;
    else if (cp === 0x201c || cp === 0x201d) b = 0x22;
    else if (cp === 0x2026) {
      out += '...';
      continue;
    } else if (cp > 0xff) {
      b = 0x3f; // '?'
    }
    if (b === 0x28 || b === 0x29 || b === 0x5c) {
      out += `\\${String.fromCharCode(b)}`;
    } else if (b < 0x20 || b > 0x7e) {
      out += `\\${b.toString(8).padStart(3, '0')}`;
    } else {
      out += String.fromCharCode(b);
    }
  }
  return out;
}

function quebrarLinha(texto: string, maxChars: number): string[] {
  const palavras = texto.split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return [''];
  const linhas: string[] = [];
  let atual = '';
  for (const p of palavras) {
    const candidata = atual ? `${atual} ${p}` : p;
    if (candidata.length <= maxChars) {
      atual = candidata;
    } else {
      if (atual) linhas.push(atual);
      atual = p;
    }
  }
  if (atual) linhas.push(atual);
  return linhas;
}

class ConstrutorPdf {
  private paginas: string[][] = [];
  private y = ALTURA_A4;

  constructor() {
    this.novaPagina(true);
  }

  private atual(): string[] {
    return this.paginas[this.paginas.length - 1]!;
  }

  private novaPagina(capa: boolean): void {
    const cmds: string[] = [];
    if (capa) {
      // Cabeçalho Azul Noite (#1E3350) + filete Sol (#F59E0B)
      cmds.push('0.118 0.200 0.314 rg');
      cmds.push(`0 ${(ALTURA_A4 - 78).toFixed(2)} ${LARGURA_A4.toFixed(2)} 78 re f`);
      cmds.push('0.961 0.620 0.043 rg');
      cmds.push(`0 ${(ALTURA_A4 - 81).toFixed(2)} ${LARGURA_A4.toFixed(2)} 3 re f`);
      cmds.push('1 1 1 rg');
      cmds.push(`BT /F2 17 Tf ${MARGEM_X} ${(ALTURA_A4 - 38).toFixed(2)} Td (${escaparPdf('Macuxi ERP - Guia da API REST v1')}) Tj ET`);
      cmds.push('0.85 0.90 0.96 rg');
      cmds.push(`BT /F1 9.5 Tf ${MARGEM_X} ${(ALTURA_A4 - 58).toFixed(2)} Td (${escaparPdf(`Integracao oficial multiempresa  |  Base REST: ${URL_BASE_API_REST}`)}) Tj ET`);
      this.y = ALTURA_A4 - 104;
    } else {
      cmds.push('0.118 0.200 0.314 rg');
      cmds.push(`0 ${(ALTURA_A4 - 32).toFixed(2)} ${LARGURA_A4.toFixed(2)} 32 re f`);
      cmds.push('0.961 0.620 0.043 rg');
      cmds.push(`0 ${(ALTURA_A4 - 34).toFixed(2)} ${LARGURA_A4.toFixed(2)} 2 re f`);
      cmds.push('1 1 1 rg');
      cmds.push(`BT /F2 9.5 Tf ${MARGEM_X} ${(ALTURA_A4 - 20).toFixed(2)} Td (${escaparPdf('Macuxi ERP - Guia da API REST v1')}) Tj ET`);
      this.y = ALTURA_A4 - 56;
    }
    this.paginas.push(cmds);
  }

  private garantirEspaco(altura: number): void {
    if (this.y - altura < BASE_RODAPE + 14) {
      this.novaPagina(false);
    }
  }

  secao(titulo: string): void {
    this.garantirEspaco(34);
    this.y -= 8;
    const c = this.atual();
    c.push('0.118 0.200 0.314 rg');
    c.push(`BT /F2 11.5 Tf ${MARGEM_X} ${this.y.toFixed(2)} Td (${escaparPdf(titulo)}) Tj ET`);
    this.y -= 5;
    c.push('0.82 0.85 0.89 RG 0.8 w');
    c.push(`${MARGEM_X} ${this.y.toFixed(2)} m ${(MARGEM_X + LARGURA_UTIL).toFixed(2)} ${this.y.toFixed(2)} l S`);
    this.y -= 14;
  }

  paragrafo(texto: string): void {
    const linhas = quebrarLinha(texto, 92);
    for (const l of linhas) {
      this.garantirEspaco(14);
      const c = this.atual();
      c.push('0.18 0.21 0.26 rg');
      c.push(`BT /F1 9.5 Tf ${MARGEM_X} ${this.y.toFixed(2)} Td (${escaparPdf(l)}) Tj ET`);
      this.y -= 13.5;
    }
    this.y -= 4;
  }

  blocoCodigo(linhas: readonly string[]): void {
    const altura = linhas.length * 12 + 12;
    this.garantirEspaco(altura + 6);
    const c = this.atual();
    const topo = this.y + 4;
    const base = topo - altura;
    c.push('0.95 0.96 0.98 rg');
    c.push(`${MARGEM_X} ${base.toFixed(2)} ${LARGURA_UTIL.toFixed(2)} ${altura.toFixed(2)} re f`);
    c.push('0.82 0.85 0.89 RG 0.6 w');
    c.push(`${MARGEM_X} ${base.toFixed(2)} ${LARGURA_UTIL.toFixed(2)} ${altura.toFixed(2)} re S`);
    let ly = topo - 13;
    c.push('0.118 0.200 0.314 rg');
    for (const linha of linhas) {
      c.push(`BT /F3 8.5 Tf ${(MARGEM_X + 10).toFixed(2)} ${ly.toFixed(2)} Td (${escaparPdf(linha)}) Tj ET`);
      ly -= 12;
    }
    this.y = base - 10;
  }

  tabelaRecursos(tituloGrupo: string, itens: readonly ItemMatrizRecurso[]): void {
    this.garantirEspaco(42);
    const c = this.atual();
    c.push('0.118 0.200 0.314 rg');
    c.push(`BT /F2 9.5 Tf ${MARGEM_X} ${this.y.toFixed(2)} Td (${escaparPdf(tituloGrupo)}) Tj ET`);
    this.y -= 12;

    // Cabeçalho da tabela (Modelo 1: Azul Noite + texto branco)
    const cabH = 18;
    const desenharCab = () => {
      const p = this.atual();
      const base = this.y - cabH;
      p.push('0.118 0.200 0.314 rg');
      p.push(`${MARGEM_X} ${base.toFixed(2)} ${LARGURA_UTIL.toFixed(2)} ${cabH} re f`);
      p.push('1 1 1 rg');
      p.push(`BT /F2 8 Tf ${(MARGEM_X + 6).toFixed(2)} ${(base + 5.5).toFixed(2)} Td (${escaparPdf('ENDPOINT')}) Tj ET`);
      p.push(`BT /F2 8 Tf ${(MARGEM_X + 165).toFixed(2)} ${(base + 5.5).toFixed(2)} Td (${escaparPdf('RECURSO')}) Tj ET`);
      p.push(`BT /F2 8 Tf ${(MARGEM_X + 340).toFixed(2)} ${(base + 5.5).toFixed(2)} Td (${escaparPdf('PERMISSOES DISPONIVEIS')}) Tj ET`);
      this.y = base;
    };
    desenharCab();

    const rowH = 16;
    itens.forEach((item, idx) => {
      if (this.y - rowH < BASE_RODAPE + 14) {
        this.novaPagina(false);
        desenharCab();
      }
      const p = this.atual();
      const base = this.y - rowH;
      if (idx % 2 === 1) {
        p.push('0.97 0.98 0.99 rg');
        p.push(`${MARGEM_X} ${base.toFixed(2)} ${LARGURA_UTIL.toFixed(2)} ${rowH} re f`);
      }
      p.push('0.88 0.90 0.93 RG 0.5 w');
      p.push(`${MARGEM_X} ${base.toFixed(2)} m ${(MARGEM_X + LARGURA_UTIL).toFixed(2)} ${base.toFixed(2)} l S`);

      const perms = [
        item.podeLer ? 'Ler' : null,
        item.podeEscrever ? 'Escrever' : null,
        item.podeLote ? 'Lote' : null,
        item.podeWebhook ? 'Webhook' : null,
      ]
        .filter(Boolean)
        .join(', ');
      const obs = item.imutavelFiscal ? `${perms} (somente leitura fiscal)` : perms;

      p.push('0.118 0.200 0.314 rg');
      p.push(`BT /F3 8 Tf ${(MARGEM_X + 6).toFixed(2)} ${(base + 4.8).toFixed(2)} Td (${escaparPdf(item.rota)}) Tj ET`);
      p.push('0.18 0.21 0.26 rg');
      p.push(`BT /F1 8.5 Tf ${(MARGEM_X + 165).toFixed(2)} ${(base + 4.8).toFixed(2)} Td (${escaparPdf(item.nome)}) Tj ET`);
      p.push(`BT /F1 8 Tf ${(MARGEM_X + 340).toFixed(2)} ${(base + 4.8).toFixed(2)} Td (${escaparPdf(obs)}) Tj ET`);
      this.y = base;
    });
    this.y -= 12;
  }

  finalizar(): Uint8Array {
    const total = this.paginas.length;
    const objetos: string[] = [];
    const addObj = (corpo: string) => {
      objetos.push(corpo);
      return objetos.length;
    };

    const idCatalogo = addObj(''); // 1
    const idPaginas = addObj(''); // 2
    const idF1 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const idF2 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const idF3 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');

    const idsPaginas: number[] = [];
    this.paginas.forEach((cmds, idx) => {
      const rodape = [
        '0.82 0.85 0.89 RG 0.6 w',
        `${MARGEM_X} ${(BASE_RODAPE - 6).toFixed(2)} m ${(MARGEM_X + LARGURA_UTIL).toFixed(2)} ${(BASE_RODAPE - 6).toFixed(2)} l S`,
        '0.42 0.46 0.52 rg',
        `BT /F1 8 Tf ${MARGEM_X} ${(BASE_RODAPE - 18).toFixed(2)} Td (${escaparPdf('Macuxi ERP - Documentacao oficial de integracao REST v1')}) Tj ET`,
        `BT /F1 8 Tf ${(MARGEM_X + LARGURA_UTIL - 68).toFixed(2)} ${(BASE_RODAPE - 18).toFixed(2)} Td (${escaparPdf(`Pagina ${idx + 1} de ${total}`)}) Tj ET`,
      ];
      const stream = [...cmds, ...rodape].join('\n');
      const streamBytes = Buffer.byteLength(stream, 'latin1');
      const idConteudo = addObj(`<< /Length ${streamBytes} >>\nstream\n${stream}\nendstream`);
      const idPagina = addObj(
        `<< /Type /Page /Parent ${idPaginas} 0 R /MediaBox [0 0 ${LARGURA_A4.toFixed(2)} ${ALTURA_A4.toFixed(2)}] /Resources << /Font << /F1 ${idF1} 0 R /F2 ${idF2} 0 R /F3 ${idF3} 0 R >> >> /Contents ${idConteudo} 0 R >>`,
      );
      idsPaginas.push(idPagina);
    });

    objetos[idCatalogo - 1] = `<< /Type /Catalog /Pages ${idPaginas} 0 R >>`;
    objetos[idPaginas - 1] = `<< /Type /Pages /Kids [${idsPaginas.map((id) => `${id} 0 R`).join(' ')}] /Count ${idsPaginas.length} >>`;

    const partes: string[] = ['%PDF-1.4\n'];
    const offsets: number[] = [0];
    let pos = Buffer.byteLength(partes[0]!, 'latin1');
    objetos.forEach((corpo, i) => {
      offsets.push(pos);
      const bloco = `${i + 1} 0 obj\n${corpo}\nendobj\n`;
      partes.push(bloco);
      pos += Buffer.byteLength(bloco, 'latin1');
    });

    const xrefPos = pos;
    let xref = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objetos.length; i++) {
      xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    const trailer = `trailer\n<< /Size ${objetos.length + 1} /Root ${idCatalogo} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    partes.push(xref, trailer);
    return Uint8Array.from(Buffer.from(partes.join(''), 'latin1'));
  }
}

/** Gera o PDF oficial do Guia da API REST v1 do Macuxi ERP com base nos recursos reais da plataforma. */
export function gerarGuiaApiRestPdf(): Uint8Array {
  const pdf = new ConstrutorPdf();

  pdf.secao('1. Autenticacao e URL Base');
  pdf.paragrafo(
    `Todas as chamadas da API REST Central do Macuxi ERP usam HTTPS a partir da URL base ${URL_BASE_API_REST}. Cada integracao recebe uma chave unica (prefixo mk_live_) e um codigo identificador (conector_id) gerados na tela Plataforma > Integracao.`,
  );
  pdf.blocoCodigo([
    `URL Base: ${URL_BASE_API_REST}`,
    'Authorization: Bearer <sua-chave-mk_live>',
    'X-Macuxi-Conector-Id: <codigo-identificador>',
    'Idempotency-Key: <uuid-v4-por-requisicao-de-escrita>',
    'Content-Type: application/json',
  ]);

  const tetoMib = Math.round(LIMITE_DESCOMPRESSAO_REST_BYTES / (1024 * 1024));
  const recursosMvp = RECURSOS_OBRIGATORIOS_MVP.map((r) => `/v1/${r}`).join(', ');
  const recursosAvancados = RECURSOS_API_REST
    .filter((r) => (r as string) !== 'catalogo' && !METADADOS_RECURSOS_REST[r].obrigatorioMvp)
    .map((r) => `/v1/${r}`)
    .join(', ');

  pdf.secao('2. Convencoes obrigatorias');
  pdf.paragrafo(
    '- Valores monetarios: sempre em centavos inteiros (campos *_cents ou *_centavos). Exemplo: R$ 28,99 = 2899.',
  );
  pdf.paragrafo(
    '- Datas e horarios: formato ISO-8601 em UTC nas entradas e saidas da API.',
  );
  pdf.paragrafo(
    '- Escrita idempotente: envie Idempotency-Key em POST/PUT/PATCH para evitar duplicacao em retentativas.',
  );
  pdf.paragrafo(
    '- Envio em lote: recursos de cadastro com permissao Lote aceitam ate 5.000 registros por requisicao com retorno item a item.',
  );
  pdf.paragrafo(
    `- Compressao HTTP (opcional): aceita Accept-Encoding e Content-Encoding com gzip ou br, sujeito ao teto estrito de ${tetoMib} MiB apos descompressao (HTTP 413 acima do limite).`,
  );
  pdf.paragrafo(
    '- Identificador externo (external_id): use a chave natural limpa do ERP de origem (ate 200 caracteres), sem prefixo de empresa nem de entidade, separando chaves compostas por hifen (ex.: filial 0101001, cliente 000001-01, produto CXD13062, tabela AM1, preco 0101001-AM1-CXD13062-UN). Registros nativos do ERP permanecem com external_id nulo.',
  );
  pdf.paragrafo(
    '- Notas fiscais: recurso imutavel (RN-INF-19) com acesso exclusivamente de leitura e notificacao via webhook.',
  );

  pdf.secao('3. Integracao Minima (Dia 1)');
  pdf.paragrafo(
    'Para conectar um ERP terceiro no Dia 1 sem implementar recursos avancados, filtre a especificacao OpenAPI 3.1 (/v1/openapi.json) pela extensao x-macuxi-obrigatorio-mvp: true.',
  );
  pdf.paragrafo(
    `- Recursos obrigatorios no Dia 1 (${RECURSOS_OBRIGATORIOS_MVP.length}): ${recursosMvp}.`,
  );
  pdf.paragrafo(
    `- Recursos avancados opcionais (x-macuxi-obrigatorio-mvp: false): ${recursosAvancados}.`,
  );
  pdf.blocoCodigo([
    'Fluxo minimo para entrar em producao no Dia 1:',
    '1) Autenticar com Authorization: Bearer mk_live_... + X-Macuxi-Conector-Id',
    '2) Enviar cadastros na ordem (filiais -> vendedores -> formas -> prazos -> produtos -> precos -> estoque -> clientes)',
    '   via POST /v1/<recurso>/lotes e conferir o resultado em GET /v1/lotes/{id}',
    '3) Consumir pedidos em GET /v1/pedidos e reportar estagios, criticas e cortes em POST /v1/pedidos/{id}/retorno',
  ]);

  const cadastrosPdf = RECURSOS_MATRIZ_CADASTROS.filter((item) => (item.recurso as string) !== 'catalogo');
  pdf.secao('4. Endpoints disponiveis (12 recursos)');
  pdf.tabelaRecursos('Grupo A - Cadastros (8 recursos)', cadastrosPdf);
  pdf.paragrafo(
    '- Campo arvore_catalogo em /v1/produtos (ADR 0035): a arvore de catalogo trafega embutida em produtos como lista ordenada de ate 8 niveis (ex.: ["Freios", "Pastilhas"]). Campo ausente preserva o vinculo; null ou [] desvincula e remove nos orfaos automaticamente.',
  );
  pdf.tabelaRecursos('Grupo B - Operacionais (4 recursos)', RECURSOS_MATRIZ_OPERACIONAIS);

  pdf.secao('5. Webhooks e assinatura HMAC-SHA256');
  pdf.paragrafo(
    'Configure uma URL HTTPS na janela Endpoints da credencial para receber eventos em tempo real. Cada entrega inclui assinatura HMAC-SHA256 calculada com o segredo gerado (whsec_) e suporte a rotacao dupla por 24 horas. Falhas persistentes seguem para a fila de falhas (DLQ) com reprocessamento manual.',
  );
  pdf.blocoCodigo([
    'Eventos assinaveis disponiveis:',
    ...EVENTOS_WEBHOOK_ATIVOS.map((ev) => `- ${ev}`),
  ]);

  pdf.secao('6. Exemplo rapido de chamada');
  pdf.blocoCodigo([
    `curl -X GET "${URL_BASE_API_REST}/produtos?limite=50" \\`,
    '  -H "Authorization: Bearer mk_live_..." \\',
    '  -H "X-Macuxi-Conector-Id: meu-erp-prod" \\',
    '  -H "Accept-Encoding: br, gzip"',
  ]);

  return pdf.finalizar();
}
