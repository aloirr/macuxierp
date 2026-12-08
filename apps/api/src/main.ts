/**
 * Entrada do servidor da API:
 * - Suporta boot limpo em `primeira_configuracao` (sem PostgreSQL e sem SMTP, quando `setup-concluido.json` não existe
 *   e o banco não está configurado ou `MACUXI_MODO_SETUP=1`), respondendo HTTP 200 em `/v1/saude` para `macuxierp-web` subir;
 * - Se `setup-concluido.json` existir e o banco estiver fora do ar na partida, entra em `manutencao_banco`
 *   (NUNCA reabre `primeira_configuracao`; `/v1/setup/*` responde 403 `SETUP_ENCERRADO` e rotas de negócio 503);
 * - Em operação normal: adaptadores PostgreSQL no papel `macuxierp_app` (conferido na partida: sem superusuário nem
 *   BYPASSRLS), dependências de produção pelo `montarDependenciasProducao` (T-0042) e encerramento limpo no SIGTERM
 *   do deploy (ADR 0003), com o dreno no SIGUSR2 (troca sem parada, dreno.ts).
 */
import { relogioDoSistema } from '@macuxierp/platform-sdk';
import { BancoPg, BancoPlataformaPg, criarPool, criarPoolComCredenciais } from '@macuxierp/platform-sdk/pg';
import { pino } from 'pino';
import { criarApp } from './app';
import { ConfigEmailRuntime, lerConfigApi } from './config';
import { montarDependenciasModoSetup, montarDependenciasProducao } from './modulos';
import { criarClienteDbctl } from './plataforma/dbctl-cliente';
import { bancoConfiguradoNoAmbiente, GerenciadorSetupESmtp } from './setup/estado';

const cfg = lerConfigApi(process.env);
const log = pino({ level: 'info', base: { servico: 'macuxierp-api' } });
for (const aviso of cfg.avisos) log.warn({ modulo: 'core' }, aviso); // só nomes de variáveis, nunca valores (T-0076)

const dbctl = criarClienteDbctl(cfg.dbctlSocket);
const emailRuntime = new ConfigEmailRuntime(cfg.email, cfg.emailEnvArquivo ?? null);
const bancoConfigurado = bancoConfiguradoNoAmbiente(process.env);
const gerenciadorSetup = new GerenciadorSetupESmtp({
  setupDir: cfg.setupDir ?? '/etc/macuxi/erp',
  modoSetupForcado: cfg.modoSetupForcado ?? false,
  bancoConfiguradoInicial: bancoConfigurado,
  dbctl,
  relogio: relogioDoSistema,
  emailRuntime,
});

const setupConcluido = await gerenciadorSetup.setupConcluido();
const setupTokenExiste = !setupConcluido && (await gerenciadorSetup.setupTokenExiste());
const iniciarEmSetup = !setupConcluido && (cfg.modoSetupForcado === true || !bancoConfigurado || setupTokenExiste);

let pool: ReturnType<typeof criarPool> | null = null;
let poolConfig: ReturnType<typeof criarPoolComCredenciais> | null = null;
let app: Awaited<ReturnType<typeof criarApp>>;

if (iniciarEmSetup) {
  log.info({ modo: 'primeira_configuracao', banco: 'pendente' }, 'API iniciando em modo primeira_configuracao (sem PostgreSQL/SMTP obrigatórios)');
  app = await criarApp(
    montarDependenciasModoSetup({
      config: cfg,
      gerenciador: gerenciadorSetup,
      dbctl,
    }),
  );
} else {
  let bancoOkNaPartida = false;
  let banco: BancoPg | null = null;
  let bancoPlataforma: BancoPlataformaPg | null = null;

  if (bancoConfigurado) {
    try {
      pool = criarPool('macuxierp-api', cfg.poolMax);
      banco = new BancoPg(pool);
      await banco.conferirPapel('macuxierp_app');

      // T-0090 (ADR 0012 §7-A): segundo pool no papel macuxierp_config (sem SET ROLE) quando MACUXIERP_SENHA_CONFIG existe.
      poolConfig = cfg.senhaConfig
        ? criarPoolComCredenciais('macuxierp-api-config', { user: 'macuxierp_config', password: cfg.senhaConfig }, Math.min(cfg.poolMax, 5))
        : null;
      if (poolConfig) {
        await new BancoPg(poolConfig).conferirPapel('macuxierp_config');
      }
      bancoPlataforma = poolConfig
        ? new BancoPlataformaPg(poolConfig, { usarSetRole: false, totpObrigatorio: true, planosAtivos: cfg.planosAtivos })
        : new BancoPlataformaPg(pool, { usarSetRole: true, totpObrigatorio: false, planosAtivos: cfg.planosAtivos });

      // T-0054 (ADR 0022 §7): com MACUXIERP_PLANOS=1, exige ao menos um plano ativo no banco na partida (falha cedo).
      if (cfg.planosAtivos) {
        const [r] = await banco.semTenant((tx) =>
          tx.consultar<{ n: number }>('SELECT count(*)::int AS n FROM plataforma.plano WHERE ativo AND deleted_at IS NULL'),
        );
        if (!r || r.n < 1) {
          throw new Error('MACUXIERP_PLANOS=1 exige ao menos um plano ativo no catálogo (migração 0125)');
        }
      }
      bancoOkNaPartida = true;
    } catch (err) {
      if (!setupConcluido) {
        throw err;
      }
      log.error({ modo: 'manutencao_banco' }, 'banco indisponível na partida com setup já concluído: entrando em manutencao_banco sem reabrir setup');
      await Promise.allSettled([pool?.end(), poolConfig?.end()]);
      pool = null;
      poolConfig = null;
    }
  }

  if (bancoOkNaPartida && banco && bancoPlataforma) {
    app = await criarApp(
      montarDependenciasProducao({
        banco,
        bancoPlataforma,
        chaveA1: cfg.chaveA1,
        chaveIntegracao: cfg.chaveIntegracao,
        pepperEntrada: cfg.pepperEntrada,
        config: cfg,
        log,
        dbctl,
        emailRuntime,
        setup: {
          gerenciador: gerenciadorSetup,
          dbctl,
          interceptarSemBanco: setupConcluido,
        },
      }),
    );
  } else {
    // setupConcluido === true e banco indisponível -> manutencao_banco (NUNCA reabre setup)
    app = await criarApp(
      montarDependenciasModoSetup({
        config: cfg,
        gerenciador: gerenciadorSetup,
        dbctl,
      }),
    );
  }
}

await app.listen({ port: cfg.porta, host: cfg.host });

// Troca sem parada (v0.3.25): o deploy manda SIGUSR2 antes de tirar esta réplica do túnel (dreno.ts).
process.on('SIGUSR2', () => app.dreno.entrarEmDreno());

for (const sinal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sinal, () => {
    app.log.info({ sinal }, 'encerrando a API');
    void app
      .close()
      .then(() => Promise.all([pool ? pool.end() : Promise.resolve(), poolConfig ? poolConfig.end() : Promise.resolve()]))
      .finally(() => process.exit(0));
  });
}
