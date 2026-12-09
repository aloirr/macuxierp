#!/usr/bin/env node
/**
 * Shards do job testes-pacotes do CI (Esteira Turbo Macuxi: 6 shards calibrados por duração real em segundos).
 * Sem dependência: node:fs.
 *
 * Divide os pacotes do filtro de testes do escopo (filtro_test do escopo.mjs) entre TOTAL shards, por peso (segundos):
 *   - pacotes conhecidos usam duração real medida em segundos (`DURACOES_REAIS_S`), incluindo explicitamente o peso
 *     do `@macuxierp/db` normal (310s) e do item virtual `(admin sem superusuário)` (320s);
 *   - pacotes novos (fora da tabela) usam fallback automático baseado em `pesoDaPasta(pasta) * 8` (mínimo 10s).
 * Divisão LPT determinística: maior peso primeiro (empate pelo nome) vai para o shard de menor soma (empate no menor índice).
 *
 * Uso no CI: SHARD=1 TOTAL=6 FILTRO="--filter=a --filter=b" DB_SEM_SUPER=true node scripts/ci/shards.mjs
 *   FILTRO vazio = todos os pacotes; `--filter=//` (raiz) é ignorado. Saída no $GITHUB_OUTPUT (fora do CI, no stdout):
 *     filtro=<--filter=... do shard>   db_sem_super=true|false   vazio=true|false (nenhum pacote turbo no shard)
 * CRÍTICO: shard com vazio=true NÃO chama `turbo run test` (sem filtro o turbo rodaria todos os pacotes).
 * Saída: 0 = ok; 2 = erro de uso.
 */
import { appendFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerWorkspace } from './escopo.mjs';

export const SEM_SUPER = '(admin sem superusuário)';
export const SHARDS_PADRAO = 6;
const IGNORADAS = new Set(['node_modules', '.turbo', '.next', '.expo', 'dist']);

/** Durações reais medidas em segundos por pacote no CI (Linux ubuntu-24.04 + PostgreSQL local). */
export const DURACOES_REAIS_S = Object.freeze({
  [SEM_SUPER]: 320,
  '@macuxierp/db': 310,
  '@macuxierp/cadastros': 115,
  '@macuxierp/fiscal': 110,
  '@macuxierp/core': 105,
  '@macuxierp/integracao-fdv': 95,
  '@macuxierp/faturamento': 85,
  '@macuxierp/pedido': 80,
  api: 65,
  web: 60,
  '@macuxierp/nfe-sefaz': 55,
  '@macuxierp/sefaz-simulador': 45,
  '@macuxierp/nfe-emissor': 40,
  mail: 35,
  worker: 30,
  '@macuxierp/platform-sdk': 25,
  '@macuxierp/ui': 20,
  '@macuxierp/config': 10,
});

/** Peso de uma pasta de pacote: arquivos *.test.* (os *.db.test.* pesam 3), mínimo 1. */
export function pesoDaPasta(pasta) {
  let peso = 0;
  const pilha = [pasta];
  while (pilha.length) {
    const d = pilha.pop();
    if (!existsSync(d)) continue;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!IGNORADAS.has(e.name)) pilha.push(join(d, e.name));
      } else if (/\.db\.test\.[^.]+$/.test(e.name)) peso += 3;
      else if (/\.test\.[^.]+$/.test(e.name)) peso += 1;
    }
  }
  return Math.max(1, peso);
}

/** Duração estimada em segundos: tabela calibrada de durações reais ou fallback proporcional ao nº de testes. */
export function duracaoDoPacote(nome, pasta = null) {
  if (Object.prototype.hasOwnProperty.call(DURACOES_REAIS_S, nome)) {
    return DURACOES_REAIS_S[nome];
  }
  return pasta ? Math.max(10, pesoDaPasta(pasta) * 8) : 10;
}

/** Nomes do filtro do turbo (`--filter=a --filter=b`), sem a raiz (`--filter=//`). Vazio = null (todos). */
export function nomesDoFiltro(filtro) {
  const nomes = String(filtro ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => {
      const m = /^--filter=(.+)$/.exec(t);
      if (!m) throw new Error(`filtro inválido: "${t}" (esperado --filter=<pacote>)`);
      return m[1];
    })
    .filter((n) => n !== '//');
  return nomes.length ? nomes : null;
}

/**
 * Divisão LPT (função pura). itens: [{ nome, peso, virtual? }]. Devolve TOTAL listas com os itens de cada shard.
 */
export function dividir(itens, total) {
  const ordem = [...itens].sort(
    (a, b) => b.peso - a.peso || (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0),
  );
  const shards = Array.from({ length: total }, () => ({ itens: [], soma: 0 }));
  for (const it of ordem) {
    let alvo = 0;
    for (let i = 1; i < total; i++) if (shards[i].soma < shards[alvo].soma) alvo = i;
    shards[alvo].itens.push(it);
    shards[alvo].soma += it.peso;
  }
  return shards;
}

/** Itens a dividir: os pacotes do filtro (todos, se vazio) com duração real calibrada e, com dbSemSuper, o item virtual. */
export function itensDoWorkspace({ pacotes }, raiz, filtro, dbSemSuper) {
  const nomes = nomesDoFiltro(filtro) ?? pacotes.map((p) => p.nome);
  const peso = (nome) => {
    const p = pacotes.find((x) => x.nome === nome);
    return duracaoDoPacote(nome, p ? join(raiz, p.dir) : null);
  };
  const itens = [...new Set(nomes)].map((nome) => ({ nome, peso: peso(nome) }));
  if (dbSemSuper) itens.push({ nome: SEM_SUPER, peso: duracaoDoPacote(SEM_SUPER), virtual: true });
  return itens;
}

/** Decisão do shard (1-based). Saída: o que o GITHUB_OUTPUT recebe, mais a divisão inteira (para o log). */
export function decidirShard({ shard, total, itens }) {
  const divisao = dividir(itens, total);
  const meus = divisao[shard - 1].itens;
  const pacotes = meus
    .filter((i) => !i.virtual)
    .map((i) => i.nome)
    .sort();
  return {
    filtro: pacotes.map((n) => `--filter=${n}`).join(' '),
    db_sem_super: String(meus.some((i) => i.virtual)),
    vazio: String(pacotes.length === 0),
    divisao,
  };
}

/** Lê e valida SHARD e TOTAL (inteiros, 1 ≤ SHARD ≤ TOTAL). Erro = exceção (saída 2). */
export function lerParametros(env) {
  const total = Number(env.TOTAL);
  const shard = Number(env.SHARD);
  if (!Number.isInteger(total) || total < 1) throw new Error(`TOTAL inválido: "${env.TOTAL ?? ''}"`);
  if (!Number.isInteger(shard) || shard < 1 || shard > total)
    throw new Error(`SHARD inválido: "${env.SHARD ?? ''}" (de 1 a ${total})`);
  return { shard, total, filtro: env.FILTRO ?? '', dbSemSuper: env.DB_SEM_SUPER === 'true' };
}

function principal(env) {
  const raiz = process.cwd();
  const { shard, total, filtro, dbSemSuper } = lerParametros(env);
  const itens = itensDoWorkspace(lerWorkspace(raiz), raiz, filtro, dbSemSuper);
  const d = decidirShard({ shard, total, itens });
  d.divisao.forEach((s, i) =>
    console.log(
      `[shards] ${i + 1}/${total}${i + 1 === shard ? ' (este)' : ''} peso ${s.soma}s: ${s.itens.map((x) => `${x.nome}=${x.peso}s`).join(' ') || '-'}`,
    ),
  );
  const linhas = [`filtro=${d.filtro}`, `db_sem_super=${d.db_sem_super}`, `vazio=${d.vazio}`];
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${linhas.join('\n')}\n`);
  else console.log(linhas.join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    principal(process.env);
  } catch (e) {
    console.error(`::error title=shards::${e.message}`);
    process.exit(2);
  }
}
