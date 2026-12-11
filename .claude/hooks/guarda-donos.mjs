#!/usr/bin/env node
// Guardião de donos — hook PreToolUse (Edit|Write|MultiEdit|NotebookEdit).
// Bloqueia (exit 2) quando um agente do time tenta alterar arquivo que não é dele.
// Uso: node .claude/hooks/guarda-donos.mjs [nome-do-agente]
//  - Agente (guardião v4, T-0005; mesma regra do guarda-bash.mjs — identificarAgente em scripts/coord-lib.mjs):
//      1. subagente (agent_id no JSON do hook): o próprio subagente (argumento ou agent_type);
//         vence MACUXI_AGENTE, que vale só para a sessão principal;
//      2. variável MACUXI_AGENTE;
//      3. argumento (frontmatter do agente) ou "agent_type" numa sessão local (na nuvem,
//         CLAUDE_CODE_REMOTE=true, só agent_type diferente do "agent" do .claude/settings.json);
//      4. branch atual: <agente>/T-nnnn-..., agente/T-nnnn-<agente>; nuvem/* → trailer
//         "Agente: <nome>" com um único nome em todos os commits do branch (desde o main) que o têm;
//      5. fonte ausente, ambígua ou que declara alexandre → restrito (agent_type; sessão manual local
//         = liberada; na nuvem sem agente, o "agent" do settings.json).
//  - "alexandre" só por fonte confiável: MACUXI_AGENTE=alexandre ou sessão manual local. Branch
//    alexandre/* e trailer "Agente: alexandre" NÃO dão a identidade alexandre.
//  - "alexandre" altera arquivo de qualquer dono (sem-dono, congelado e recados continuam valendo).
//  - Recado (guardião v5, T-0044): só arquivo novo cujo nome termina com o remetente (R-...-<agente>.md)
//    e, no Write, com "de: <agente>" no cabeçalho — nenhum agente grava "de: alexandre".
//  - Junções de recados (ADR 0035, T-0139): o caminho por .coord/recados/... fica dentro da raiz (nada aqui usa
//    realpath). O caminho de verdade no clone (C:/macuxierp-recados/recados/...) volta a ser .coord/recados/...
//    (mesmas regras) e o resto do clone (.git, .github, README) é bloqueado.
//  - Worktree da ferramenta Agent (R-20261124-181828, b): .claude/worktrees/<nome>/... vale como o caminho a partir do
//    topo do worktree (relativoNoWorktree em guarda-bash-lib.mjs): .claude/worktrees/agent-x/apps/web/a.ts = apps/web/a.ts;
//    .claude/worktrees/agent-x/.claude/hooks/y.mjs continua .claude/** (só alexandre).
//  - sessão manual local (sem agente) → liberado. Desligar tudo: variável MACUXI_GUARDA=off.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  PESSOAS, RAIZ, caminhoRelativo, podeAlterar, agenteDaSessao, juncoesDeRecados, relativoPorJuncao, MOTIVO_CLONE_DE_RECADOS,
} from '../../scripts/coord-lib.mjs';
import { relativoNoWorktree } from './guarda-bash-lib.mjs';

function lerEntrada() {
  return new Promise((ok) => {
    let txt = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => (txt += d));
    process.stdin.on('end', () => {
      try { ok(JSON.parse(txt || '{}')); } catch { ok({}); }
    });
  });
}

const bloquear = (msg) => {
  process.stderr.write(`[guardião Macuxi] BLOQUEADO: ${msg}\n`);
  process.exit(2);
};

if ((process.env.MACUXI_GUARDA || '').toLowerCase() === 'off') process.exit(0);

const entrada = await lerEntrada();
const { agente, origem } = agenteDaSessao({ argumento: process.argv[2], entrada });
const subagente = Boolean(String(entrada.agent_id || '').trim());
const gerenteUnico = !subagente && agente === 'gerente-projetos' && origem === 'variável MACUXI_AGENTE' && String(process.env.MACUXI_GERENTE_UNICO || '').trim() === '1';
const ferramenta = entrada.tool_name || '';
const ti = entrada.tool_input || {};
const alvo = ti.file_path || ti.notebook_path || ti.path;

if (!agente) process.exit(0); // sessão manual, sem agente
if (!alvo) process.exit(0);

let rel = relativoNoWorktree(caminhoRelativo(alvo, RAIZ), RAIZ);
if (rel === null) {
  // ADR 0035: escrita direta no clone de recados (por fora da junção) segue as regras de .coord/recados.
  const j = relativoPorJuncao(resolve(RAIZ, alvo), juncoesDeRecados(RAIZ));
  if (j?.clone) bloquear(`"${alvo}": ${MOTIVO_CLONE_DE_RECADOS}.`);
  if (j?.rel) rel = j.rel;
}
if (rel === null) {
  // Fora do repositório: só bloqueia as pastas marcadas como somente leitura (ex.: Fase M).
  let somenteLeitura = [];
  try { somenteLeitura = JSON.parse(readFileSync(join(RAIZ, '.coord', 'donos.json'), 'utf8')).somente_leitura || []; } catch { /* donos.json ilegível: sem pastas somente leitura */ }
  const norm = (p) => p.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
  const a = norm(alvo);
  const pasta = somenteLeitura.find((p) => a === norm(p) || a.startsWith(norm(p) + '/'));
  if (pasta) bloquear(`"${alvo}" está numa pasta somente leitura (${pasta}). Copie o que precisar para dentro do repositório.`);
  process.exit(0);
}

if (!PESSOAS.includes(agente)) {
  bloquear(`o agente "${agente}" não faz parte do time; só os agentes de .claude/agents podem alterar o repositório.`);
}

// v5 (T-0044): no Write de recado, o conteúdo vai junto para conferir o "de:" (de: alexandre só o Alexandre).
// Modo gerente único (Codex/nuvem): libera escrita de código/governança para abrir PRs, mas recados/diários seguem no próprio agente.
const caminhoPessoal = rel.startsWith('.coord/recados/') || /^\.coord\/(diario|lidos)\//i.test(rel);
const agenteEscrita = gerenteUnico && !caminhoPessoal ? 'alexandre' : agente;
const r = podeAlterar({ agente: agenteEscrita, ferramenta, rel, conteudo: typeof ti.content === 'string' ? ti.content : undefined });
if (!r.ok) bloquear(r.motivo);
process.exit(0);
