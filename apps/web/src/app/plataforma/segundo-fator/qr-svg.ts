/**
 * Gerador 100% local de QR Code em SVG (ISO/IEC 18004, Byte Mode, ECC Level M, versões 1–10).
 * Nunca envia `otpauth_uri` nem segredos TOTP para serviços externos (RN-LGPD / segurança 2FA).
 */

interface SpecVersaoQr {
  readonly versao: number;
  readonly ecPorBloco: number;
  readonly g1Blocos: number;
  readonly g1Dados: number;
  readonly g2Blocos: number;
  readonly g2Dados: number;
  readonly alinhamento: readonly number[];
}

/** Especificação ISO/IEC 18004 para Error Correction Level M (format bits `00`), versões 1 a 10 (até 213 bytes UTF-8). */
const ESPEC_VERSOES_M: readonly SpecVersaoQr[] = [
  { versao: 1, ecPorBloco: 10, g1Blocos: 1, g1Dados: 16, g2Blocos: 0, g2Dados: 0, alinhamento: [] },
  { versao: 2, ecPorBloco: 16, g1Blocos: 1, g1Dados: 28, g2Blocos: 0, g2Dados: 0, alinhamento: [6, 18] },
  { versao: 3, ecPorBloco: 26, g1Blocos: 1, g1Dados: 44, g2Blocos: 0, g2Dados: 0, alinhamento: [6, 22] },
  { versao: 4, ecPorBloco: 18, g1Blocos: 2, g1Dados: 32, g2Blocos: 0, g2Dados: 0, alinhamento: [6, 26] },
  { versao: 5, ecPorBloco: 24, g1Blocos: 2, g1Dados: 43, g2Blocos: 0, g2Dados: 0, alinhamento: [6, 30] },
  { versao: 6, ecPorBloco: 16, g1Blocos: 4, g1Dados: 27, g2Blocos: 0, g2Dados: 0, alinhamento: [6, 34] },
  { versao: 7, ecPorBloco: 18, g1Blocos: 4, g1Dados: 31, g2Blocos: 0, g2Dados: 0, alinhamento: [6, 22, 38] },
  { versao: 8, ecPorBloco: 22, g1Blocos: 2, g1Dados: 38, g2Blocos: 2, g2Dados: 39, alinhamento: [6, 24, 42] },
  { versao: 9, ecPorBloco: 22, g1Blocos: 3, g1Dados: 36, g2Blocos: 2, g2Dados: 37, alinhamento: [6, 26, 46] },
  { versao: 10, ecPorBloco: 26, g1Blocos: 4, g1Dados: 43, g2Blocos: 1, g2Dados: 44, alinhamento: [6, 28, 50] },
];

// Tabelas GF(256) com polinômio primitivo x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function polinomioGeradorRs(grau: number): Uint8Array {
  let poli = new Uint8Array([1]);
  for (let i = 0; i < grau; i += 1) {
    const fator = GF_EXP[i]!;
    const prox = new Uint8Array(poli.length + 1);
    for (let j = 0; j < poli.length; j += 1) {
      prox[j]! ^= poli[j]!;
      prox[j + 1]! ^= gfMul(poli[j]!, fator);
    }
    poli = prox;
  }
  return poli;
}

function calcularEccRs(dados: Uint8Array, ecQtd: number): Uint8Array {
  const gen = polinomioGeradorRs(ecQtd);
  const resto = new Uint8Array(ecQtd);
  for (let i = 0; i < dados.length; i += 1) {
    const fator = dados[i]! ^ resto[0]!;
    resto.copyWithin(0, 1);
    resto[ecQtd - 1] = 0;
    if (fator !== 0) {
      for (let j = 0; j < ecQtd; j += 1) {
        resto[j]! ^= gfMul(gen[j + 1]!, fator);
      }
    }
  }
  return resto;
}

function escolherVersao(qtdBytes: number): SpecVersaoQr {
  for (const spec of ESPEC_VERSOES_M) {
    const totalDados = spec.g1Blocos * spec.g1Dados + spec.g2Blocos * spec.g2Dados;
    const bitsCabecalho = spec.versao <= 9 ? 12 : 20; // 4 bits modo + 8 ou 16 bits comprimento
    const capacidade = Math.floor((totalDados * 8 - bitsCabecalho) / 8);
    if (qtdBytes <= capacidade) return spec;
  }
  throw new RangeError(`Texto excede a capacidade máxima do QR Code local (${qtdBytes} bytes).`);
}

function codificarFluxoDados(bytes: Uint8Array, spec: SpecVersaoQr): Uint8Array {
  const totalDados = spec.g1Blocos * spec.g1Dados + spec.g2Blocos * spec.g2Dados;
  const totalBits = totalDados * 8;
  const bits: number[] = [];

  const empurrar = (valor: number, qtd: number) => {
    for (let i = qtd - 1; i >= 0; i -= 1) {
      bits.push((valor >>> i) & 1);
    }
  };

  // Modo Byte (0100) + indicador de comprimento
  empurrar(0b0100, 4);
  empurrar(bytes.length, spec.versao <= 9 ? 8 : 16);
  for (const b of bytes) empurrar(b, 8);

  // Terminador (até 4 zeros) + alinhamento ao byte
  const term = Math.min(4, totalBits - bits.length);
  for (let i = 0; i < term; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(totalDados);
  let pos = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j]!;
    codewords[pos++] = byte;
  }

  // Padding alternado ISO 0xEC / 0x11
  let alterna = true;
  while (pos < totalDados) {
    codewords[pos++] = alterna ? 0xec : 0x11;
    alterna = !alterna;
  }

  // Divisão em blocos + cálculo RS + entrelaçamento (interleaving)
  const blocosDados: Uint8Array[] = [];
  const blocosEc: Uint8Array[] = [];
  let cursor = 0;
  for (let i = 0; i < spec.g1Blocos; i += 1) {
    const bloco = codewords.slice(cursor, cursor + spec.g1Dados);
    cursor += spec.g1Dados;
    blocosDados.push(bloco);
    blocosEc.push(calcularEccRs(bloco, spec.ecPorBloco));
  }
  for (let i = 0; i < spec.g2Blocos; i += 1) {
    const bloco = codewords.slice(cursor, cursor + spec.g2Dados);
    cursor += spec.g2Dados;
    blocosDados.push(bloco);
    blocosEc.push(calcularEccRs(bloco, spec.ecPorBloco));
  }

  const maxDados = Math.max(spec.g1Dados, spec.g2Dados);
  const totalSaida = totalDados + (spec.g1Blocos + spec.g2Blocos) * spec.ecPorBloco;
  const saida = new Uint8Array(totalSaida);
  let idx = 0;

  for (let col = 0; col < maxDados; col += 1) {
    for (const bloco of blocosDados) {
      if (col < bloco.length) saida[idx++] = bloco[col]!;
    }
  }
  for (let col = 0; col < spec.ecPorBloco; col += 1) {
    for (const ec of blocosEc) {
      saida[idx++] = ec[col]!;
    }
  }
  return saida;
}

function formatBitsEccM(mascara: number): number {
  const dado = (0b00 << 3) | (mascara & 0b111); // Level M = 00
  let rem = dado << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((dado << 10) | rem) ^ 0x5412;
}

function versionBits(versao: number): number {
  let rem = versao << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (versao << 12) | rem;
}

function aplicarMascaraBit(mascara: number, r: number, c: number): boolean {
  switch (mascara) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function escreverFormato(modulos: boolean[][], tamanho: number, mascara: number): void {
  const bits = formatBitsEccM(mascara);
  for (let i = 0; i < 15; i += 1) {
    const escuro = Boolean((bits >>> (14 - i)) & 1);
    // Cópia 1 (ao redor do finder superior esquerdo)
    if (i < 6) modulos[8]![i] = escuro;
    else if (i === 6) modulos[8]![7] = escuro;
    else if (i === 7) modulos[8]![8] = escuro;
    else if (i === 8) modulos[7]![8] = escuro;
    else modulos[14 - i]![8] = escuro;

    // Cópia 2 (inferior esquerdo e superior direito)
    if (i < 7) modulos[tamanho - 1 - i]![8] = escuro;
    else modulos[8]![tamanho - 15 + i] = escuro;
  }
}

function calcularPenalidade(modulos: boolean[][], tamanho: number): number {
  let penalidade = 0;

  // N1: corridas de 5+ módulos da mesma cor em linhas e colunas
  for (let r = 0; r < tamanho; r += 1) {
    let runH = 1;
    let runV = 1;
    for (let c = 1; c < tamanho; c += 1) {
      if (modulos[r]![c] === modulos[r]![c - 1]) {
        runH += 1;
      } else {
        if (runH >= 5) penalidade += 3 + (runH - 5);
        runH = 1;
      }
      if (modulos[c]![r] === modulos[c - 1]![r]) {
        runV += 1;
      } else {
        if (runV >= 5) penalidade += 3 + (runV - 5);
        runV = 1;
      }
    }
    if (runH >= 5) penalidade += 3 + (runH - 5);
    if (runV >= 5) penalidade += 3 + (runV - 5);
  }

  // N2: blocos 2×2 da mesma cor
  for (let r = 0; r < tamanho - 1; r += 1) {
    for (let c = 0; c < tamanho - 1; c += 1) {
      const cor = modulos[r]![c];
      if (cor === modulos[r]![c + 1] && cor === modulos[r + 1]![c] && cor === modulos[r + 1]![c + 1]) {
        penalidade += 3;
      }
    }
  }

  // N3: padrão tipo finder 1:1:3:1:1 com 4 brancos antes ou depois
  const pA = [true, false, true, true, true, false, true, false, false, false, false];
  const pB = [false, false, false, false, true, false, true, true, true, false, true];
  for (let r = 0; r < tamanho; r += 1) {
    for (let c = 0; c <= tamanho - 11; c += 1) {
      let mhA = true;
      let mhB = true;
      let mvA = true;
      let mvB = true;
      for (let k = 0; k < 11; k += 1) {
        const vh = modulos[r]![c + k];
        const vv = modulos[c + k]![r];
        if (vh !== pA[k]) mhA = false;
        if (vh !== pB[k]) mhB = false;
        if (vv !== pA[k]) mvA = false;
        if (vv !== pB[k]) mvB = false;
      }
      if (mhA || mhB) penalidade += 40;
      if (mvA || mvB) penalidade += 40;
    }
  }

  // N4: proporção de módulos escuros
  let escuros = 0;
  for (let r = 0; r < tamanho; r += 1) {
    for (let c = 0; c < tamanho; c += 1) {
      if (modulos[r]![c]) escuros += 1;
    }
  }
  const pct = (escuros * 100) / (tamanho * tamanho);
  const desvio = Math.floor(Math.abs(pct - 50) / 5);
  penalidade += desvio * 10;

  return penalidade;
}

export interface MatrizQr {
  readonly versao: number;
  readonly tamanho: number;
  readonly mascara: number;
  readonly modulos: readonly (readonly boolean[])[];
}

/** Gera a matriz booleana de um QR Code (ISO/IEC 18004, Byte Mode, ECC M) 100% localmente. */
export function gerarMatrizQr(texto: string): MatrizQr {
  const bytes = new TextEncoder().encode(texto);
  const spec = escolherVersao(bytes.length);
  const tamanho = 17 + 4 * spec.versao;
  const fluxo = codificarFluxoDados(bytes, spec);

  const base: boolean[][] = Array.from({ length: tamanho }, () => Array<boolean>(tamanho).fill(false));
  const funcao: boolean[][] = Array.from({ length: tamanho }, () => Array<boolean>(tamanho).fill(false));

  const marcar = (r: number, c: number, escuro: boolean) => {
    if (r < 0 || r >= tamanho || c < 0 || c >= tamanho) return;
    base[r]![c] = escuro;
    funcao[r]![c] = true;
  };

  // Finder patterns (7×7) + separadores brancos (1 módulo)
  const desenharFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= tamanho || c < 0 || c >= tamanho) continue;
        const fora = dr < 0 || dr > 6 || dc < 0 || dc > 6;
        const borda = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const miolo = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        marcar(r, c, !fora && (borda || miolo));
      }
    }
  };
  desenharFinder(0, 0);
  desenharFinder(0, tamanho - 7);
  desenharFinder(tamanho - 7, 0);

  // Timing patterns
  for (let i = 8; i < tamanho - 8; i += 1) {
    const escuro = i % 2 === 0;
    marcar(6, i, escuro);
    marcar(i, 6, escuro);
  }

  // Alignment patterns (5×5)
  for (const r of spec.alinhamento) {
    for (const c of spec.alinhamento) {
      if ((r <= 8 && c <= 8) || (r <= 8 && c >= tamanho - 8) || (r >= tamanho - 8 && c <= 8)) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          marcar(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  // Reserva áreas de Format Info + Dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      funcao[8]![i] = true;
      funcao[i]![8] = true;
    }
  }
  for (let i = tamanho - 8; i < tamanho; i += 1) {
    funcao[8]![i] = true;
    funcao[i]![8] = true;
  }
  marcar(4 * spec.versao + 9, 8, true);

  // Version Info (versões >= 7)
  if (spec.versao >= 7) {
    const vBits = versionBits(spec.versao);
    for (let i = 0; i < 18; i += 1) {
      const escuro = Boolean((vBits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = tamanho - 11 + (i % 3);
      marcar(a, b, escuro);
      marcar(b, a, escuro);
    }
  }

  // Colocação dos bits de dados em zigue-zague
  let bitIdx = 0;
  const totalBitsFluxo = fluxo.length * 8;
  let subindo = true;
  for (let col = tamanho - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let passo = 0; passo < tamanho; passo += 1) {
      const r = subindo ? tamanho - 1 - passo : passo;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (funcao[r]![c]) continue;
        const escuro =
          bitIdx < totalBitsFluxo
            ? Boolean((fluxo[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1)
            : false;
        base[r]![c] = escuro;
        bitIdx += 1;
      }
    }
    subindo = !subindo;
  }

  // Escolhe a melhor entre as 8 máscaras oficiais ISO/IEC 18004
  let melhorMascara = 0;
  let menorPenalidade = Number.POSITIVE_INFINITY;
  let melhorMatriz = base;

  for (let m = 0; m < 8; m += 1) {
    const candidata = base.map((linha, r) =>
      linha.map((valor, c) => (funcao[r]![c] ? valor : aplicarMascaraBit(m, r, c) ? !valor : valor)),
    );
    escreverFormato(candidata, tamanho, m);
    const p = calcularPenalidade(candidata, tamanho);
    if (p < menorPenalidade) {
      menorPenalidade = p;
      melhorMascara = m;
      melhorMatriz = candidata;
    }
  }

  return { versao: spec.versao, tamanho, mascara: melhorMascara, modulos: melhorMatriz };
}

/** Constrói o atributo `d` de um único `<path>` SVG com todos os módulos escuros (com quiet zone). */
export function gerarPathQr(modulos: readonly (readonly boolean[])[], margem = 4): string {
  const partes: string[] = [];
  for (let r = 0; r < modulos.length; r += 1) {
    const linha = modulos[r]!;
    let c = 0;
    while (c < linha.length) {
      if (!linha[c]) {
        c += 1;
        continue;
      }
      const inicio = c;
      while (c < linha.length && linha[c]) c += 1;
      const largura = c - inicio;
      partes.push(`M${inicio + margem} ${r + margem}h${largura}v1h-${largura}z`);
    }
  }
  return partes.join('');
}

/** Gera marcação `<svg>` completa e auto-contida de um QR Code (zero rede, zero dependência externa). */
export function gerarQrCodeSvg(
  texto: string,
  opcoes?: { margem?: number; tamanhoPx?: number; rotulo?: string },
): string {
  const margem = opcoes?.margem ?? 4;
  const tamanhoPx = opcoes?.tamanhoPx ?? 180;
  const rotulo = opcoes?.rotulo ?? 'QR Code do autenticador';
  const { tamanho, modulos } = gerarMatrizQr(texto);
  const view = tamanho + margem * 2;
  const d = gerarPathQr(modulos, margem);
  const rotuloSeguro = rotulo.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${rotuloSeguro}" width="${tamanhoPx}" height="${tamanhoPx}" viewBox="0 0 ${view} ${view}" shape-rendering="crispEdges"><rect width="${view}" height="${view}" fill="#FFFFFF"/><path d="${d}" fill="#1E3350"/></svg>`;
}
