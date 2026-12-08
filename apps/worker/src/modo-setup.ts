/**
 * Detecção de modo `primeira_configuracao` no worker: quando o banco ainda não foi configurado e
 * `setup-concluido.json` não existe, o worker entra em espera limpa (log claro + sleep sem crash loop)
 * até ser recriado quando o banco for ativado pelo assistente.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface LogModoSetupWorker {
  info(obj: object, msg: string): void;
}

export function deveAguardarPrimeiraConfiguracao(
  env: Readonly<Record<string, string | undefined>>,
  setupDir = env.MACUXIERP_SETUP_DIR?.trim() || '/etc/macuxi/erp',
): boolean {
  const marcadorConcluido = join(setupDir, 'setup-concluido.json');
  if (existsSync(marcadorConcluido)) return false;

  if (env.MACUXI_MODO_SETUP === '1' || env.MACUXIERP_MODO_SETUP === '1') return true;
  const host = env.PGHOST?.trim() ?? '';
  const senha = env.PGPASSWORD?.trim() ?? '';
  return host.length === 0 || senha.length === 0;
}

export function aguardarPrimeiraConfiguracao(
  log: LogModoSetupWorker,
  opcoes: { intervaloMs?: number; signal?: AbortSignal } = {},
): Promise<void> {
  const intervaloMs = opcoes.intervaloMs ?? 30_000;
  log.info(
    { modo: 'primeira_configuracao', intervalo_ms: intervaloMs },
    'worker em espera limpa aguardando conclusão da primeira configuração do banco de dados',
  );

  return new Promise<void>((resolve) => {
    if (opcoes.signal?.aborted) {
      resolve();
      return;
    }
    const timer = setInterval(() => {
      log.info({ modo: 'primeira_configuracao' }, 'worker aguardando ativação do banco de dados na primeira configuração');
    }, intervaloMs);

    const encerrar = () => {
      clearInterval(timer);
      resolve();
    };

    if (opcoes.signal) {
      opcoes.signal.addEventListener('abort', encerrar, { once: true });
    }
  });
}
