/**
 * Testes automatizados do cofre cifrado SMTP, Setup inicial, token temporário, trava pós-setup,
 * lock concorrente e validação de SCHEMA_INCONSISTENTE (13 tabelas obrigatórias) no `dbctl-servidor.mjs` / `dbctl-cripto.mjs`.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  AAD_EMAIL_ERP,
  AAD_EMAIL_FDV,
  AAD_ERP,
  cifrarConfigEmail,
  decifrarConfigEmail,
  garantirChaveMestraDbctl,
} from './producao/dbctl-cripto.mjs';
import {
  TABELAS_OBRIGATORIAS_CONFERENCIA,
  criarControladorDbctl,
  verificarTabelasObrigatoriasSchema,
} from './producao/dbctl-servidor.mjs';

const baseTmp = mkdtempSync(join(tmpdir(), 'setup-smtp-dbctl-'));
after(() => rmSync(baseTmp, { recursive: true, force: true }));

function criarAmbiente(nome, extra = {}) {
  const dir = join(baseTmp, nome);
  const pastaConfig = join(dir, 'etc-macuxi');
  const pastaApp = join(dir, 'opt-macuxierp');
  const pastaAppFdv = join(dir, 'opt-macuxi');
  const pastaTmpBase = join(dir, 'tmp');
  const arquivoAuditoria = join(dir, 'log', 'auditoria.jsonl');
  mkdirSync(pastaApp, { recursive: true });
  mkdirSync(pastaTmpBase, { recursive: true });

  let travaOcupada = false;
  let relogioAtual = new Date('2026-12-08T03:00:00.000Z');
  let saudeOk = true;
  let recriacoes = 0;
  let ultimaSenhaTestada = null;

  const operacoes = {
    async adquirirTrava(fn) {
      if (travaOcupada) {
        const e = new Error('Já existe outra operação de manutenção/publicação em andamento na VM.');
        e.codigo = 'OPERACAO_EM_ANDAMENTO';
        throw e;
      }
      travaOcupada = true;
      try {
        return await fn();
      } finally {
        travaOcupada = false;
      }
    },
    async testarConexao() {
      return {
        conectado: true,
        tls_ativo: true,
        versao_pg: '16.4',
        privilegios_ok: true,
        espaco_suficiente: true,
        destino_tem_dados: false,
      };
    },
    async prepararBanco(_destino, opts) {
      if (typeof extra.prepararBanco === 'function') return await extra.prepararBanco(_destino, opts);
      return {
        banco_criado: true,
        ultima_migracao: '0135_fim.sql',
        papeis_ok: true,
        modo_preparo: opts.modoPreparo,
        tabelas_presentes: [...TABELAS_OBRIGATORIAS_CONFERENCIA],
        duracao_ms: 10,
      };
    },
    async recriarApi() {
      recriacoes += 1;
      if (typeof extra.onRecriar === 'function') await extra.onRecriar();
    },
    async recriarServicos() {
      recriacoes += 1;
    },
    async validarSaudeApi() {
      return saudeOk ? { ok: true, versao: 'v1.0.0' } : { ok: false, motivo: 'API falhou /v1/saude' };
    },
    async validarSaude() {
      return saudeOk ? { ok: true, versao: 'v1.0.0' } : { ok: false, motivo: 'API falhou /v1/saude' };
    },
    async testarConexaoSmtp(cfg) {
      ultimaSenhaTestada = cfg.senha;
      return { ok: true, categoria: 'ok', mensagem: 'Conexão, TLS e autenticação SMTP validados com sucesso.', latencia_ms: 12 };
    },
    async enviarEmailTesteSmtp(cfg) {
      ultimaSenhaTestada = cfg.senha;
      return {
        ok: true,
        categoria: 'ok',
        mensagem: 'Mensagem aceita pelo servidor SMTP. A entrega na caixa de entrada depende do provedor de destino.',
        aceita_pelo_servidor: true,
        latencia_ms: 18,
      };
    },
  };

  const controlador = criarControladorDbctl({
    pastaConfig,
    pastaApp,
    pastaAppFdv,
    arquivoAuditoria,
    pastaTmpBase,
    validarCa: false,
    relogio: () => relogioAtual,
    operacoes,
  });

  return {
    dir,
    pastaConfig,
    pastaApp,
    pastaAppFdv,
    arquivoAuditoria,
    controlador,
    avancarMs: (ms) => {
      relogioAtual = new Date(relogioAtual.getTime() + ms);
    },
    definirSaude: (ok) => {
      saudeOk = ok;
    },
    obterRecriacoes: () => recriacoes,
    obterUltimaSenhaTestada: () => ultimaSenhaTestada,
  };
}

describe('dbctl-cripto e dbctl-servidor: cofre SMTP, setup, token e SCHEMA_INCONSISTENTE', () => {
  it('cifra/decifra SMTP com AES-256-GCM e AAD macuxi-dbctl-email:erp:v1 (recusa AAD diferente)', () => {
    const chavePath = join(baseTmp, 'chave-aad', 'dbctl-master.key');
    const chave = garantirChaveMestraDbctl(chavePath);
    assert.equal(statSync(chavePath).mode & 0o777, 0o600);

    const enc = cifrarConfigEmail({ host: 'smtp.exemplo.invalid', senha: 'segredo-super-forte' }, chave, AAD_EMAIL_ERP);
    const dec = decifrarConfigEmail(enc, chave, AAD_EMAIL_ERP);
    assert.equal(dec.senha, 'segredo-super-forte');

    assert.throws(() => decifrarConfigEmail(enc, chave, AAD_ERP));
    assert.throws(() => decifrarConfigEmail(enc, chave, AAD_EMAIL_FDV));
  });

  it('salva SMTP em cofre 0600, meta 0640 sem senha, materializa email.env 0600, preserva senha mascarada e aplica no FDV quando escopo=ambos', async () => {
    const env = criarAmbiente('smtp-cofre');
    const SENHA_ORIG = 'SenhaSmtpCofre#2026!';

    // Cria chave e pasta do FDV para testar escopo === 'ambos'
    mkdirSync(env.pastaAppFdv, { recursive: true });
    garantirChaveMestraDbctl(join(env.pastaConfig, 'fdv', 'dbctl-master.key'));

    const resSalvar = await env.controlador.processarRequisicao({
      verbo: 'email_salvar',
      config: {
        host: 'smtp.exemplo.invalid',
        porta: 587,
        tls: 'starttls',
        usuario: 'envio@exemplo.invalid',
        senha: SENHA_ORIG,
        remetente: 'Macuxi ERP <nao-responder@exemplo.invalid>',
        escopo: 'ambos',
      },
    });
    assert.equal(resSalvar.ok, true, JSON.stringify(resSalvar));
    assert.equal(resSalvar.escopo_fdv_aplicado, true);
    assert.equal(resSalvar.smtp.status, 'ativo');
    assert.equal(resSalvar.smtp.tem_senha, true);
    assert.equal('senha' in resSalvar.smtp, false);
    assert.ok(!JSON.stringify(resSalvar).includes(SENHA_ORIG));

    // Permissões e arquivos ERP + FDV
    const encErp = join(env.pastaConfig, 'erp', 'email-gerenciado.env.enc');
    const metaErp = join(env.pastaConfig, 'erp', 'email-gerenciado.meta.json');
    const emailEnvErp = join(env.pastaApp, 'email.env');
    assert.equal(statSync(encErp).mode & 0o777, 0o600);
    assert.equal(statSync(metaErp).mode & 0o777, 0o640);
    assert.equal(statSync(emailEnvErp).mode & 0o777, 0o600);
    assert.ok(!readFileSync(metaErp, 'utf8').includes(SENHA_ORIG), 'meta não pode conter senha');
    assert.match(readFileSync(emailEnvErp, 'utf8'), /MACUXI_EMAIL_TRANSPORTE='smtp'/);

    const encFdv = join(env.pastaConfig, 'fdv', 'email-gerenciado.env.enc');
    const emailEnvFdv = join(env.pastaAppFdv, 'email.env');
    assert.equal(statSync(encFdv).mode & 0o777, 0o600);
    assert.equal(statSync(emailEnvFdv).mode & 0o777, 0o600);

    // Preservação de senha mascarada ao testar e salvar sem informar senha
    const resTeste = await env.controlador.processarRequisicao({
      verbo: 'email_testar_conexao',
      config: {
        host: 'smtp.exemplo.invalid',
        porta: 587,
        tls: 'starttls',
        usuario: 'envio@exemplo.invalid',
        remetente: 'Macuxi ERP <nao-responder@exemplo.invalid>',
        escopo: 'produto',
      },
    });
    assert.equal(resTeste.ok, true);
    assert.equal(resTeste.resultado.ok, true);
    assert.equal(env.obterUltimaSenhaTestada(), SENHA_ORIG);

    const resEdit = await env.controlador.processarRequisicao({
      verbo: 'email_salvar',
      config: {
        host: 'smtp2.exemplo.invalid',
        porta: 465,
        tls: 'tls',
        usuario: 'envio@exemplo.invalid',
        senha: '',
        remetente: 'Macuxi ERP <nao-responder@exemplo.invalid>',
        escopo: 'produto',
      },
    });
    assert.equal(resEdit.ok, true);
    assert.equal(resEdit.smtp.host, 'smtp2.exemplo.invalid');
    assert.equal(resEdit.smtp.tem_senha, true);
    assert.match(readFileSync(emailEnvErp, 'utf8'), /MACUXI_SMTP_SENHA='SenhaSmtpCofre#2026!'/);

    // Rollback se healthcheck falhar
    env.definirSaude(false);
    const resRollback = await env.controlador.processarRequisicao({
      verbo: 'email_salvar',
      config: {
        host: 'smtp-quebrado.exemplo.invalid',
        porta: 587,
        tls: 'starttls',
        usuario: 'envio@exemplo.invalid',
        remetente: 'nao-responder@exemplo.invalid',
        escopo: 'produto',
      },
    });
    assert.equal(resRollback.ok, false);
    assert.equal(resRollback.codigo, 'ROLLBACK_EXECUTADO');
    assert.equal(resRollback.rollback_executado, true);
    const statusPosRollback = await env.controlador.processarRequisicao({ verbo: 'email_status' });
    assert.equal(statusPosRollback.smtp.host, 'smtp2.exemplo.invalid');
  });

  it('token de setup: uso único, expiração, arquivo 0600 sem código em claro e trava definitiva pós-setup-concluido.json', async () => {
    const env = criarAmbiente('setup-token');

    const gerado = await env.controlador.processarRequisicao({ verbo: 'setup_gerar_codigo', ttl_minutos: 10 });
    assert.equal(gerado.ok, true);
    assert.match(gerado.codigo, /^MX-/);

    const tokenPath = join(env.pastaConfig, 'erp', 'setup-token.json');
    assert.equal(statSync(tokenPath).mode & 0o777, 0o600);
    const tokenTexto = readFileSync(tokenPath, 'utf8');
    assert.ok(!tokenTexto.includes(gerado.codigo), 'setup-token.json não pode guardar o código em texto puro');

    // Código errado -> CODIGO_INVALIDO
    const errado = await env.controlador.processarRequisicao({ verbo: 'setup_consumir_codigo', codigo: 'MX-000000-000000' });
    assert.equal(errado.ok, false);
    assert.equal(errado.codigo, 'CODIGO_INVALIDO');

    // Código correto -> consome 1 vez
    const ok1 = await env.controlador.processarRequisicao({ verbo: 'setup_consumir_codigo', codigo: gerado.codigo });
    assert.equal(ok1.ok, true);

    // Reuso -> CODIGO_JA_USADO
    const reuso = await env.controlador.processarRequisicao({ verbo: 'setup_consumir_codigo', codigo: gerado.codigo });
    assert.equal(reuso.ok, false);
    assert.equal(reuso.codigo, 'CODIGO_JA_USADO');

    // Novo código expirado -> CODIGO_EXPIRADO
    const gerado2 = await env.controlador.processarRequisicao({ verbo: 'setup_gerar_codigo', ttl_minutos: 5 });
    assert.equal(gerado2.ok, true);
    env.avancarMs(6 * 60 * 1000);
    const exp = await env.controlador.processarRequisicao({ verbo: 'setup_consumir_codigo', codigo: gerado2.codigo });
    assert.equal(exp.ok, false);
    assert.equal(exp.codigo, 'CODIGO_EXPIRADO');

    // Concluir setup -> grava setup-concluido.json (0640) e bloqueia definitivamente qualquer operação de setup
    const conc = await env.controlador.processarRequisicao({ verbo: 'setup_concluir', superadmin_email: 'master@exemplo.invalid' });
    assert.equal(conc.ok, true);
    const concPath = join(env.pastaConfig, 'erp', 'setup-concluido.json');
    assert.equal(statSync(concPath).mode & 0o777, 0o640);
    assert.equal(existsSync(tokenPath), false);

    for (const req of [
      { verbo: 'setup_gerar_codigo' },
      { verbo: 'setup_consumir_codigo', codigo: gerado2.codigo },
      { verbo: 'setup_concluir' },
    ]) {
      const bloq = await env.controlador.processarRequisicao(req);
      assert.equal(bloq.ok, false);
      assert.equal(bloq.codigo, 'SETUP_ENCERRADO');
    }
  });

  it('lock concorrente impede duas escritas SMTP simultâneas com OPERACAO_EM_ANDAMENTO', async () => {
    let liberar;
    const espera = new Promise((r) => {
      liberar = r;
    });
    const env = criarAmbiente('smtp-lock', {
      async onRecriar() {
        await espera;
      },
    });

    const p1 = env.controlador.processarRequisicao({
      verbo: 'email_salvar',
      config: {
        host: 'smtp.exemplo.invalid',
        porta: 587,
        tls: 'starttls',
        usuario: 'u@exemplo.invalid',
        senha: 'SenhaForteLock!123',
        remetente: 'noreply@exemplo.invalid',
        escopo: 'produto',
      },
    });

    // Aguarda p1 entrar no lock
    await new Promise((r) => setTimeout(r, 20));

    const p2 = await env.controlador.processarRequisicao({
      verbo: 'email_pendente',
    });
    assert.equal(p2.ok, false);
    assert.equal(p2.codigo, 'OPERACAO_EM_ANDAMENTO');

    liberar();
    const r1 = await p1;
    assert.equal(r1.ok, true);
  });

  it('preparar modo primeira_instalacao detecta SCHEMA_INCONSISTENTE se faltar qualquer das 13 tabelas obrigatórias', async () => {
    assert.equal(TABELAS_OBRIGATORIAS_CONFERENCIA.length, 13);
    const incompleto = verificarTabelasObrigatoriasSchema(TABELAS_OBRIGATORIAS_CONFERENCIA.slice(0, 12));
    assert.equal(incompleto.ok, false);
    assert.deepEqual(incompleto.ausentes, ['integracao_fdv.credencial']);

    const destino = {
      host: 'banco-teste.internal',
      porta: 5432,
      banco: 'macuxierp_novo',
      volume_gib: 20,
      admin_usuario: 'pgadmin',
      admin_senha: 'SenhaAdminPg#2026',
    };

    // Caso 1: falta 1 tabela obrigatória mesmo com ultima_migracao preenchida -> SCHEMA_INCONSISTENTE
    const envFalta = criarAmbiente('schema-inconsistente', {
      async prepararBanco(_dest, opts) {
        assert.equal(opts.modoPreparo, 'primeira_instalacao');
        assert.equal(opts.superadminSnapshot, undefined);
        return {
          banco_criado: true,
          ultima_migracao: '0135_fim.sql',
          papeis_ok: true,
          modo_preparo: 'primeira_instalacao',
          tabelas_presentes: TABELAS_OBRIGATORIAS_CONFERENCIA.filter((t) => t !== 'fiscal.regra_tributaria'),
          duracao_ms: 15,
        };
      },
    });
    const t1 = await envFalta.controlador.processarRequisicao({ verbo: 'testar', destino });
    assert.equal(t1.ok, true);
    const prepFalha = await envFalta.controlador.processarRequisicao({
      verbo: 'preparar',
      operacao_id: t1.operacao_id,
      destino,
      modo_preparo: 'primeira_instalacao',
    });
    assert.equal(prepFalha.ok, false);
    assert.equal(prepFalha.codigo, 'SCHEMA_INCONSISTENTE');
    assert.match(prepFalha.motivo, /fiscal\.regra_tributaria/);

    // Caso 2: todas as 13 tabelas presentes -> sucesso sem superadmin_snapshot
    const envOk = criarAmbiente('schema-ok');
    const t2 = await envOk.controlador.processarRequisicao({ verbo: 'testar', destino });
    assert.equal(t2.ok, true);
    const prepOk = await envOk.controlador.processarRequisicao({
      verbo: 'preparar',
      operacao_id: t2.operacao_id,
      destino,
      modo_preparo: 'primeira_instalacao',
    });
    assert.equal(prepOk.ok, true);
    assert.equal(prepOk.preparo_ok, true);
  });
});
