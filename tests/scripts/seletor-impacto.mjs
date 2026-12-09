#!/usr/bin/env node
/**
 * Seletor de testes de integracao (tests/) por grafo de impacto.
 *
 * Opera em modo de comparacao ("shadow", padrao ativo): o script
 * rodar-antes-do-push.sh continua executando 100% de tests/ e este modulo
 * calcula { testes_selecionados, testes_totais, tempo_selecionado_s,
 * tempo_total_s, falsos_negativos } para validar precisao antes de qualquer
 * ativacao do modo seletivo.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const EXTENSOES_TESTE = ['.test.ts', '.test.tsx', '.test.mjs', '.test.js'];
const EXTENSOES_BUSCA = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.cjs', '/index.ts', '/index.mjs', '/index.js'];

const ARQUIVOS_GLOBAIS = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^turbo\.json$/,
  /^tsconfig.*\.json$/,
  /^tests\/package\.json$/,
  /^tests\/vitest\.config\./,
  /^db\/migrations\//,
  /^packages\/platform-sdk\//,
  /^packages\/config\//,
];

function normalizarRel(caminho) {
  return caminho.replaceAll('\\', '/').replace(/^\.\//, '');
}

export function ehArquivoTesteIntegracao(rel) {
  const n = normalizarRel(rel);
  if (!n.startsWith('tests/')) return false;
  if (n.startsWith('tests/scripts/')) return false;
  return EXTENSOES_TESTE.some((ext) => n.endsWith(ext));
}

export function listarTestesIntegracao(raiz) {
  const pastaTests = path.join(raiz, 'tests');
  if (!existsSync(pastaTests)) return [];
  const saida = [];
  const visitar = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === 'scripts' || ent.name.startsWith('.')) continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        visitar(abs);
      } else if (ent.isFile()) {
        const rel = normalizarRel(path.relative(raiz, abs));
        if (ehArquivoTesteIntegracao(rel)) saida.push(rel);
      }
    }
  };
  visitar(pastaTests);
  return saida.sort();
}

function extrairReferencias(conteudo) {
  const refsRelativas = new Set();
  const dominios = new Set();

  // Imports/exports/require relativos
  const reImport = /(?:from|import|require)\s*(?:\(\s*)?['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = reImport.exec(conteudo)) !== null) {
    refsRelativas.add(m[1]);
  }

  // Pacotes do workspace (@macuxi/* ou @macuxierp/*)
  const rePkg = /@(?:macuxi|macuxierp)\/([a-z0-9_-]+)/g;
  while ((m = rePkg.exec(conteudo)) !== null) {
    dominios.add(`pkg:${m[1]}`);
  }

  // Caminhos literais para modules/<m>, apps/<a>, packages/<p>, db/
  const reCaminho = /\b(modules\/[a-z0-9_-]+|apps\/[a-z0-9_-]+|packages\/[a-z0-9_-]+|db\/(?:scripts|migrations|seeds|src))\b/g;
  while ((m = reCaminho.exec(conteudo)) !== null) {
    dominios.add(`dir:${m[1]}`);
  }

  return { refsRelativas: [...refsRelativas], dominios: [...dominios] };
}

function resolverArquivo(raiz, origemRel, spec) {
  const baseDir = path.dirname(path.join(raiz, origemRel));
  // Suporta import TypeScript com extensao .js apontando para .ts
  const candidatosBase = [spec];
  if (spec.endsWith('.js')) candidatosBase.push(spec.slice(0, -3) + '.ts', spec.slice(0, -3) + '.tsx');
  if (spec.endsWith('.mjs')) candidatosBase.push(spec.slice(0, -4) + '.mts');

  for (const cand of candidatosBase) {
    for (const ext of EXTENSOES_BUSCA) {
      const alvo = path.resolve(baseDir, cand + ext);
      if (!alvo.startsWith(path.resolve(raiz))) continue;
      if (existsSync(alvo) && statSync(alvo).isFile()) {
        return normalizarRel(path.relative(raiz, alvo));
      }
    }
  }
  return null;
}

export function dominiosDoArquivo(rel) {
  const n = normalizarRel(rel);
  const d = new Set([`file:${n}`]);
  let m;
  if ((m = /^modules\/([^/]+)\//.exec(n))) {
    d.add(`dir:modules/${m[1]}`);
    d.add(`pkg:${m[1]}`);
    d.add(`pkg:modulo-${m[1]}`);
  } else if ((m = /^apps\/([^/]+)\//.exec(n))) {
    d.add(`dir:apps/${m[1]}`);
    d.add(`pkg:${m[1]}`);
  } else if ((m = /^packages\/([^/]+)\//.exec(n))) {
    d.add(`dir:packages/${m[1]}`);
    d.add(`pkg:${m[1]}`);
  } else if (/^db\//.test(n)) {
    d.add('dir:db/migrations');
    d.add('dir:db/scripts');
    d.add('dir:db/seeds');
    d.add('dir:db/src');
    d.add('pkg:db');
  }
  return d;
}

export function construirGrafoImpacto(raiz, testes = listarTestesIntegracao(raiz)) {
  const grafo = new Map();
  const cacheArquivo = new Map();

  const analisar = (rel, visitados) => {
    if (visitados.has(rel)) return new Set();
    visitados.add(rel);
    if (cacheArquivo.has(rel)) return new Set(cacheArquivo.get(rel));

    const nos = dominiosDoArquivo(rel);
    const abs = path.join(raiz, rel);
    if (existsSync(abs) && statSync(abs).isFile()) {
      const texto = readFileSync(abs, 'utf8');
      const { refsRelativas, dominios } = extrairReferencias(texto);
      for (const dom of dominios) nos.add(dom);
      for (const spec of refsRelativas) {
        const resolvido = resolverArquivo(raiz, rel, spec);
        if (!resolvido) continue;
        for (const dom of dominiosDoArquivo(resolvido)) nos.add(dom);
        // Aprofunda em helpers de tests/ para capturar dependencias transitivas
        if (resolvido.startsWith('tests/')) {
          for (const dom of analisar(resolvido, visitados)) nos.add(dom);
        }
      }
    }
    cacheArquivo.set(rel, nos);
    return new Set(nos);
  };

  for (const teste of testes) {
    grafo.set(teste, analisar(teste, new Set()));
  }
  return grafo;
}

export function selecionarTestesPorImpacto({ raiz, alterados = [], testes = listarTestesIntegracao(raiz) }) {
  const listaAlterados = alterados.map(normalizarRel).filter(Boolean);
  const total = testes.length;

  if (total === 0) {
    return {
      modo_seletor: 'shadow',
      testes_selecionados: 0,
      testes_totais: 0,
      arquivos_selecionados: [],
      arquivos_totais: [],
      motivo_fallback: 'nenhum_teste',
    };
  }

  if (listaAlterados.length === 0) {
    return {
      modo_seletor: 'shadow',
      testes_selecionados: 0,
      testes_totais: total,
      arquivos_selecionados: [],
      arquivos_totais: testes,
      motivo_fallback: null,
    };
  }

  const globalMudou = listaAlterados.find((arq) => ARQUIVOS_GLOBAIS.some((re) => re.test(arq)));
  if (globalMudou) {
    return {
      modo_seletor: 'shadow',
      testes_selecionados: total,
      testes_totais: total,
      arquivos_selecionados: [...testes],
      arquivos_totais: testes,
      motivo_fallback: `global:${globalMudou}`,
    };
  }

  const dominiosAlterados = new Set();
  for (const arq of listaAlterados) {
    for (const dom of dominiosDoArquivo(arq)) dominiosAlterados.add(dom);
  }

  const grafo = construirGrafoImpacto(raiz, testes);
  const selecionados = new Set();

  // Testes de fundacao sao sempre mantidos quando ha mudanca de codigo
  const temCodigo = listaAlterados.some((a) => /^(?:apps|modules|packages|db|tests|scripts)\//.test(a));
  for (const teste of testes) {
    if (temCodigo && teste.startsWith('tests/fundacao/')) {
      selecionados.add(teste);
      continue;
    }
    if (dominiosAlterados.has(`file:${teste}`)) {
      selecionados.add(teste);
      continue;
    }
    const nos = grafo.get(teste) ?? new Set();
    for (const dom of dominiosAlterados) {
      if (nos.has(dom)) {
        selecionados.add(teste);
        break;
      }
    }
  }

  const arquivosSelecionados = [...selecionados].sort();
  return {
    modo_seletor: 'shadow',
    testes_selecionados: arquivosSelecionados.length,
    testes_totais: total,
    arquivos_selecionados: arquivosSelecionados,
    arquivos_totais: testes,
    motivo_fallback: null,
  };
}

function normalizarCaminhoLog(raw) {
  const limpo = normalizarRel(raw.trim().replace(/^tests\//, ''));
  return limpo.startsWith('tests/') ? limpo : `tests/${limpo}`;
}

export function analisarLogVitest(conteudoLog) {
  const semAnsi = stripVTControlCharacters(conteudoLog);
  const falhos = new Set();
  const temposPorArquivo = new Map();

  for (const linha of semAnsi.split(/\r?\n/)) {
    // Ex.: " ✓ tests/fundacao/estrutura.test.ts (3 tests) 142ms" ou " × tests/foo.test.ts (1) 1.25s"
    const mLinha = /^\s*[✓✔×✖✗❯]\s+((?:tests\/)?[^\s]+\.test\.[a-z]+)\b(.*)$/.exec(linha);
    if (mLinha) {
      const arq = normalizarCaminhoLog(mLinha[1]);
      const resto = mLinha[2] ?? '';
      if (/^\s*[×✖✗]/.test(linha)) falhos.add(arq);
      const mTempo = /(\d+(?:\.\d+)?)\s*(ms|s)\b/.exec(resto);
      if (mTempo) {
        const valor = Number(mTempo[1]);
        const seg = mTempo[2] === 'ms' ? valor / 1000 : valor;
        temposPorArquivo.set(arq, seg);
      }
    }
    // Ex.: " FAIL  tests/modulos/foo.test.ts > suite > caso"
    const mFail = /^\s*FAIL\s+((?:tests\/)?[^\s>]+\.test\.[a-z]+)/.exec(linha);
    if (mFail) {
      falhos.add(normalizarCaminhoLog(mFail[1]));
    }
  }

  return { falhos: [...falhos].sort(), temposPorArquivo };
}

export function compararExecucaoShadow({ selecao, conteudoLog = '', tempoTotalS = 0 }) {
  const { falhos, temposPorArquivo } = analisarLogVitest(conteudoLog);
  const conjuntoSelecionado = new Set((selecao.arquivos_selecionados ?? []).map(normalizarRel));
  const arquivosFalsoNegativo = falhos.filter((f) => !conjuntoSelecionado.has(normalizarRel(f)));

  let somaMedida = 0;
  let temMedicaoPorArquivo = false;
  for (const arq of conjuntoSelecionado) {
    if (temposPorArquivo.has(arq)) {
      somaMedida += temposPorArquivo.get(arq);
      temMedicaoPorArquivo = true;
    }
  }

  const totalTestes = selecao.testes_totais ?? 0;
  const totalSel = selecao.testes_selecionados ?? 0;
  const tempoTotal = Number(Number(tempoTotalS).toFixed(1));
  let tempoSelecionado;
  if (temMedicaoPorArquivo) {
    tempoSelecionado = Number(Math.min(tempoTotal || somaMedida, somaMedida).toFixed(1));
  } else if (totalTestes > 0) {
    tempoSelecionado = Number(((tempoTotal * totalSel) / totalTestes).toFixed(1));
  } else {
    tempoSelecionado = 0;
  }

  return {
    testes_selecionados: totalSel,
    testes_totais: totalTestes,
    tempo_selecionado_s: tempoSelecionado,
    tempo_total_s: tempoTotal,
    falsos_negativos: arquivosFalsoNegativo.length,
    arquivos_falso_negativo: arquivosFalsoNegativo,
  };
}

export function validarModoSeletor(modo, env = process.env) {
  const m = (modo || 'shadow').toLowerCase();
  if (m === 'shadow') return { ok: true, modo: 'shadow' };
  if (m === 'seletivo') {
    if (env.MACUXI_SELETOR_SELETIVO_AUTORIZADO === '1') {
      return { ok: true, modo: 'seletivo' };
    }
    return {
      ok: false,
      erro:
        '--modo seletivo está travado/desligado por padrão até comprovação formal de falsos_negativos = 0 em bateria real de PRs e autorização de ativação.',
    };
  }
  return { ok: false, erro: `modo de seletor inválido: "${modo}" (use shadow ou seletivo).` };
}

function listarAlteradosGit(raiz, base) {
  if (!base) return [];
  const out = execFileSync('git', ['diff', '--name-only', '--no-renames', base, 'HEAD'], {
    cwd: raiz,
    encoding: 'utf8',
  });
  return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function main() {
  const args = process.argv.slice(2);
  const sub = args[0];
  const lerFlag = (nome, padrao = '') => {
    const i = args.indexOf(nome);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : padrao;
  };

  if (sub === 'validar-modo') {
    const modo = lerFlag('--modo', 'shadow');
    const r = validarModoSeletor(modo, process.env);
    if (!r.ok) {
      process.stderr.write(`${r.erro}\n`);
      process.exit(2);
    }
    process.stdout.write(`${r.modo}\n`);
    return;
  }

  if (sub === 'selecionar') {
    const raiz = path.resolve(lerFlag('--raiz', process.cwd()));
    const base = lerFlag('--base', '');
    const alteradosCsv = lerFlag('--alterados', '');
    const alterados = alteradosCsv
      ? alteradosCsv.split(',').map((s) => s.trim()).filter(Boolean)
      : listarAlteradosGit(raiz, base);
    const res = selecionarTestesPorImpacto({ raiz, alterados });
    process.stdout.write(`${JSON.stringify(res)}\n`);
    return;
  }

  if (sub === 'comparar') {
    const selecaoArq = lerFlag('--selecao', '');
    const logArq = lerFlag('--log', '');
    const tempoTotalS = Number(lerFlag('--tempo-total', '0')) || 0;
    const selecao = selecaoArq && existsSync(selecaoArq)
      ? JSON.parse(readFileSync(selecaoArq, 'utf8'))
      : { testes_selecionados: 0, testes_totais: 0, arquivos_selecionados: [] };
    const conteudoLog = logArq && existsSync(logArq) ? readFileSync(logArq, 'utf8') : '';
    const metricas = compararExecucaoShadow({ selecao, conteudoLog, tempoTotalS });
    const compacto = {
      testes_selecionados: metricas.testes_selecionados,
      testes_totais: metricas.testes_totais,
      tempo_selecionado_s: metricas.tempo_selecionado_s,
      tempo_total_s: metricas.tempo_total_s,
      falsos_negativos: metricas.falsos_negativos,
    };
    process.stdout.write(`${JSON.stringify(compacto)}\n`);
    return;
  }

  process.stderr.write('Uso: node tests/scripts/seletor-impacto.mjs <validar-modo|selecionar|comparar> [opções]\n');
  process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
