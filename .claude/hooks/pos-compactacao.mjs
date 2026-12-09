#!/usr/bin/env node
/**
 * Hook SessionStart (matcher: "compact") — Macuxi ERP.
 * Ultra-leve (< 30 ms, ~310 bytes, zero rede, exit 0): injeta apenas estado dinâmico
 * pós-compactação sem repetir regras já presentes em CLAUDE.md/AGENTS.md.
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function lerTextoSeguro(caminho) {
  try {
    return readFileSync(caminho, 'utf8').trim();
  } catch {
    return '';
  }
}

export function lerEstadoGit(raiz) {
  const dotGit = join(raiz, '.git');
  let gitDir = dotGit;
  try {
    const st = statSync(dotGit);
    if (st.isFile()) {
      const linha = lerTextoSeguro(dotGit);
      const m = /^gitdir:\s*(.+)$/i.exec(linha);
      if (m) gitDir = isAbsolute(m[1].trim()) ? m[1].trim() : resolve(raiz, m[1].trim());
    }
  } catch {
    return 'desconhecido@0000000';
  }

  let commonDir = gitDir;
  const commonTxt = lerTextoSeguro(join(gitDir, 'commondir'));
  if (commonTxt) commonDir = resolve(gitDir, commonTxt);

  const head = lerTextoSeguro(join(gitDir, 'HEAD'));
  if (!head) return 'desconhecido@0000000';

  if (!head.startsWith('ref:')) {
    return `detached@${head.slice(0, 7) || '0000000'}`;
  }

  const ref = head.slice(4).trim();
  const branch = ref.replace(/^refs\/heads\//, '');
  let sha = lerTextoSeguro(join(gitDir, ref)) || lerTextoSeguro(join(commonDir, ref));

  if (!sha) {
    const packed = lerTextoSeguro(join(commonDir, 'packed-refs'));
    for (const linha of packed.split('\n')) {
      if (!linha || linha.startsWith('#') || linha.startsWith('^')) continue;
      const partes = linha.trim().split(/\s+/);
      if (partes[1] === ref && partes[0]) {
        sha = partes[0];
        break;
      }
    }
  }

  return `${branch}@${(sha || '0000000').slice(0, 7)}`;
}

export function formatarHoraManaus(agora = new Date()) {
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Manaus',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(agora);
  const v = (tipo) => partes.find((p) => p.type === tipo)?.value ?? '00';
  return `${v('day')}/${v('month')}/${v('year')} ${v('hour')}h${v('minute')}`;
}

export function detectarPapel(env = process.env, raiz = process.cwd()) {
  const deEnv = (env.MACUXI_AGENTE || env.CLAUDE_AGENT || '').trim();
  if (deEnv) return deEnv;
  try {
    const cfg = JSON.parse(readFileSync(join(raiz, '.claude', 'settings.json'), 'utf8'));
    const deCfg = (cfg?.env?.MACUXI_AGENTE || '').trim();
    if (deCfg) return deCfg;
  } catch {
    // fallback silencioso
  }
  return 'gerente-projetos';
}

export function montarResumoPosCompactacao({ raiz = process.cwd(), env = process.env, agora = new Date() } = {}) {
  const agente = detectarPapel(env, raiz);
  const git = lerEstadoGit(raiz);
  const manaus = formatarHoraManaus(agora);
  return [
    `[POS-COMPACTACAO] Papel: ${agente} | Git: ${git} | Manaus: ${manaus}`,
    `1. Estado dinamico: confira node scripts/coord.mjs caixa ${agente}, .coord/quadro.md e docs/status/ESTADO-CODEX.md.`,
    `2. NAO releia CLAUDE.md/AGENTS.md (ja ativos no contexto fixo).`,
    `3. Travas: Graphify antes de Read/Grep | Simule+3 revisores antes de UI | 1 PR/dono | Decisoes no fim em txt.`,
  ].join('\n');
}

const ehPrincipal =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (ehPrincipal) {
  const raizRepo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  process.stdout.write(`${montarResumoPosCompactacao({ raiz: raizRepo })}\n`);
  process.exit(0);
}
