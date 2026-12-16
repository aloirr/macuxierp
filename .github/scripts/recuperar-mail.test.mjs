import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const pasta = fileURLToPath(new URL('.', import.meta.url));
const ler = (nome) => readFileSync(pasta + nome, 'utf8');
function montar(opcao) {
  return spawnSync('python3', ['-I', '-B', 'recuperar_mail.py', opcao], { cwd: pasta, encoding: 'utf8' });
}

test('só operações literais, SDK fixado, sem senha, nova conta pessoal ou permissão de leitura', () => {
  assert.notEqual(montar('corrigir-mail outra').status, 0);
  for (const [entrada, final] of [
    ['verificar-mail', 'False'],
    ['corrigir-mail', 'True'],
  ]) {
    const script = montar(entrada);
    assert.equal(script.status, 0, script.stderr);
    assert.ok(script.stdout.endsWith('executar( ' + final + ' )\n'));
    assert.ok(script.stdout.includes(ler('resend-mail.mjs').split('\n')[0]));
    assert.ok(script.stdout.includes('hashlib.sha256(fonte)'));
  }
  const sql = ler('caixa-mail.sql');
  assert.doesNotMatch(
    sql,
    /senha|UPDATE\s+mail\.conta|INSERT INTO mail\.(?:caixa_membro|conta)|\b(?:DELETE|ALTER|DROP|GRANT|TRUNCATE)\b/i,
  );
  assert.match(sql, /count\(\*\) OVER \(\)[\s\S]*?perfil = 'superadmin'[\s\S]*?total = 1/);
  assert.match(
    sql,
    /LOCK TABLE[\s\S]+versao <> current_setting[\s\S]+IF destinos <> 1[\s\S]+INSERT INTO plataforma\.auditoria[\s\S]+COMMIT;/,
  );
  assert.match(sql, /plataforma\.email\.config_revogar/);
  assert.match(
    ler('../workflows/capacidade-vm.yml'),
    /failure\(\) && steps\.validar\.outputs\.coletor == 'operacao_mail.py'/,
  );
});

test('verificação nunca grava e um resultado incerto não repete nem presume o estado do webhook', () => {
  const programa = [
    'import runpy, json, io, contextlib',
    'from unittest.mock import patch, mock_open',
    'd = runpy.run_path("recuperar_mail.py")["executar"].__globals__',
    'v = dict(caixa="ausente",cofre="ausente",destinos=0,versao="0"*64,api=None,svix=None)',
    'preparado = dict(id="0"*36,ativo=False,api="ab"*64,svix="cd"*64)',
    'depois = dict(v,caixa="reservada",cofre="configurado",destinos=1,api=preparado["api"],svix=preparado["svix"])',
    'def ensaiar(corrigir, estados, falha=""):',
    '    saida = io.StringIO()',
    '    def node(cid, fase, *args):',
    '        fases.append(fase)',
    '        if falha == fase: raise TimeoutError("privado")',
    '        if fase == "preparar": return preparado',
    '    fases=[]',
    '    with patch("builtins.open", mock_open()), patch("fcntl.flock"), patch.dict(d, node=node,servico=lambda s:s), contextlib.redirect_stdout(saida):',
    '        with patch.dict(d, banco=lambda *args: estados.pop(0)):',
    '            try: d["executar"](corrigir)',
    '            except SystemExit as e: assert e.code == 1',
    '    assert all(x not in saida.getvalue() for x in ("ab"*10, "cd"*10, "privado", "0"*36))',
    '    assert not estados',
    '    return json.loads(saida.getvalue()), fases',
    'assert ensaiar(False, [v])[1] == ["preparar","conferir"]',
    'for caixa in ("compartilhada","inativa","conflito","titular_nao_confirmado","titular_indefinido","login_em_conflito","privado"):',
    '    r,f = ensaiar(True, [dict(v,caixa=caixa)])',
    '    assert not f and "bloqueio" in r',
    'for cofre in ("revogado","outro_dominio","arquivado"):',
    '    assert not ensaiar(True, [dict(v,cofre=cofre)])[1]',
    'assert ensaiar(True,[v],"conferir")[0]["etapa"] == "validar_cifra_no_mail"',
    'assert ensaiar(True,[v,depois,dict(depois,svix=None)])[0]["bloqueio"] == "estado_divergente"',
    'r,f=ensaiar(True,[v,depois,depois],"habilitar")',
    'assert f == ["preparar","conferir","prontidao","habilitar"] and r["gravacao_confirmada"]',
    'assert "webhook_ativo" not in r and r["webhook_ativo_anterior"] == False',
    'assert ensaiar(True,[v,depois,depois])[0]["webhook_ativo"] is True',
  ].join('\n');
  const r = spawnSync('python3', ['-I', '-B', '-c', programa], { cwd: pasta, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});

// Simulação sem rede no Node das imagens. A cifra é a do SDK desta revisão.
const sdk = ler('../../packages/platform-sdk/src/cifra.ts');
const servico = ler('resend-mail.mjs');
const simulacao = String.raw`
import dns from 'node:dns/promises';
const UUID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const simulador = process.env.CASO;
const base = 'https://api.resend.com/';
const segredo = 'whsec_' + Buffer.alloc(32, 7).toString('base64');
const chaveApi = 're_' + 'x'.repeat(32);
const app = { id: UUID, name:'macuxifdv.com.br', status:'verified', capabilities:{ sending:'enabled',receiving:'enabled' } };
const gancho = { id: UUID, events:['email.received','email.sent'], status:'disabled',
  endpoint:'https://mail.macuxifdv.com.br/webhook/resend', signing_secret:segredo };
if (simulador === 'ativo') gancho.status = 'enabled';
if (simulador === 'dominio') app.capabilities.receiving = 'disabled';
if (simulador === 'alvo') gancho.endpoint += '/outro';
if (simulador === 'evento') gancho.events = ['email.sent'];
if (simulador === 'assinatura') gancho.signing_secret = 'whsec_' + Buffer.alloc(32, 9).toString('base64');
dns.resolveMx = async () => [{ exchange: simulador==='mx' ? 'feedback-smtp.exemplo.invalid' : 'receive-sae1.forge.rmta.net.' }];
globalThis.setTimeout = (f) => f();
let alteracoes=0;
globalThis.fetch = async (url,o) => {
  if (o.redirect!=='error') throw Error('redirecionamento');
  if (url==='http://127.0.0.1:8200/api/mail/auth/esqueci/situacao' && !o.headers)
    return Response.json({esqueci_disponivel: simulador !== 'mail'});
  if (!url.startsWith(base) || o.headers.Authorization !== 'Bearer '+chaveApi) throw Error('origem');
  if (simulador==='negado') return Response.json({}, {status:403});
  if (simulador==='cota') return Response.json({}, {status:429});
  const rota = url.slice(base.length);
  if (o.method==='PATCH') {
    if (rota !== 'webhooks/'+UUID || o.body !== JSON.stringify({status:'enabled'})) throw Error('corpo');
    alteracoes++;
    if (simulador !== 'nao_confirmado') gancho.status='enabled';
    return Response.json({id:UUID});
  }
  if (o.method !== 'GET') throw Error('metodo');
  if (rota==='domains') return Response.json({data:[app],has_more:simulador==='pagina'});
  if (rota==='webhooks') return Response.json({data:simulador==='duplicado'?[gancho,gancho]:[gancho],has_more:false});
  if (rota==='domains/'+UUID) return Response.json(app);
  if (rota==='webhooks/'+UUID) return Response.json(gancho);
  throw Error('rota');
};
process.on('exit', () => console.log(alteracoes));
`;

function executar(fase, dados = {}, caso = '', mudancas = 0) {
  const p = { fase, api: dados.api, svix: dados.svix, idEsperado: dados.id };
  const env = {
    CASO: caso,
    MACUXIERP_CHAVE_MAIL: (caso === 'chave' ? '02' : '01').repeat(32),
    MACUXI_SMTP_HOST: caso === 'origem' ? 'outro.invalid' : 'smtp.resend.com',
    MACUXI_SMTP_USUARIO: 'resend',
    MACUXI_SMTP_REMETENTE: 'local@macuxifdv.com.br',
    MACUXI_SMTP_SENHA: 're_' + 'x'.repeat(32),
  };
  const r = spawnSync(process.execPath, ['--input-type=module-typescript', '-'], {
    input: sdk + '\n' + simulacao + '\nconst parametros = ' + JSON.stringify(p) + ';\n' + servico,
    env,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.doesNotMatch(r.stdout, /whsec_|re_xxxx/);
  const [resultado, n] = r.stdout.trim().split('\n');
  assert.equal(n, String(mudancas));
  return JSON.parse(resultado);
}

test('prepara no ERP, confere no Mail, só habilita uma vez e verifica preservação', () => {
  const dado = executar('preparar');
  assert.equal(dado.ativo, false);
  assert.match(dado.api, /^[0-9a-f]+$/);
  assert.notEqual(dado.api, executar('preparar').api);
  assert.deepEqual(executar('prontidao', dado), { pronto: true });
  assert.deepEqual(executar('habilitar', dado, '', 1), { ativo: true });
  assert.deepEqual(executar('habilitar', dado, 'ativo'), { ativo: true });
  assert.equal(executar('habilitar', dado, 'nao_confirmado', 1).erro, 'pendente');
  assert.equal(executar('habilitar', dado, 'assinatura').erro, 'assinatura_divergente');
  assert.equal(executar('conferir', dado, 'chave').erro, 'indisponivel');
  assert.equal(executar('prontidao', dado, 'mail').erro, 'mail_indisponivel');
});
test('bloqueia origem errada, recusa, ambiguidade, cota, MX errado e ausência do evento de recebimento', () => {
  for (const [caso, erro] of Object.entries({
    origem: 'origem_invalida',
    negado: 'acesso_recusado',
    dominio: 'dominio_pendente',
    duplicado: 'alvo_ambiguo',
    pagina: 'alvo_ambiguo',
    alvo: 'alvo_ambiguo',
    evento: 'webhook_incompativel',
    cota: 'limite_resend',
    mx: 'mx_pendente',
  }))
    assert.deepEqual(executar('preparar', {}, caso), { erro });
});
