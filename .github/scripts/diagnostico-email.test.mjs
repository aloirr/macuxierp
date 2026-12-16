import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('.', import.meta.url));
const fluxo = readFileSync(new URL('../workflows/capacidade-vm.yml', import.meta.url), 'utf8');

function conferir(trecho) {
  const resultado = spawnSync(
    'python3',
    [
      '-I',
      '-B',
      '-c',
      [
        'import json, runpy, subprocess, sys',
        'from unittest.mock import patch',
        'd = runpy.run_path("diagnostico_email.py")',
        'api, mail = d["API"], d["MAIL"]',
        'resumir = d["resumir"]',
        trecho,
      ].join('\n'),
      process.execPath,
    ],
    { cwd: scripts, encoding: 'utf8' },
  );
  assert.equal(resultado.status, 0, resultado.stderr);
  assert.equal(resultado.stdout, '');
}

test('consultas fechadas antes do SSH, capacidade por padrão e relatórios cifrados', () => {
  assert.match(fluxo, /default: capacidade/);
  assert.match(fluxo, /\n +- superadmin\n/);
  assert.match(fluxo, /case "\$CONSULTA" in[\s\S]*\*\) exit 2 ;;/);
  assert.match(fluxo, /python3 -I -B -' < "\.github\/scripts\/\$COLETOR" 2>\/dev\/null \|/);
  assert.match(fluxo, /-r "\$DESTINATARIO" -o "\$RUNNER_TEMP\/\$ARQUIVO"/);
  assert.match(fluxo, /path: \$\{\{ runner\.temp \}\}\/\$\{\{ steps\.validar\.outputs\.arquivo \}\}/);
  assert.match(fluxo, /retention-days: 1/);
  const selecao = fluxo.match(/case "\$CONSULTA" in[\s\S]*?esac/)[0];
  for (const [entrada, saida] of [
    ['', 'capacidade.py capacidade.json.age capacidade-vm'],
    ['capacidade', 'capacidade.py capacidade.json.age capacidade-vm'],
    ['email', 'diagnostico_email.py diagnostico-email.json.age diagnostico-email'],
    ['superadmin', 'superadmin_mascarado.py superadmin.json.age superadmin-mascarado'],
    ['verificar-mail', 'operacao_mail.py mail.json.age mail-institucional'],
    ['corrigir-mail', 'operacao_mail.py mail.json.age mail-institucional'],
    ['corrigir-mail\nemail', null],
    ['superadmin --listar', null],
    ['../superadmin', null],
    ['superadmin\nemail', null],
    ['../email', null],
    ['email\noutra=valor', null],
  ]) {
    const r = spawnSync('bash', ['-euc', selecao + '\necho "$coletor $arquivo $nome"'], {
      env: { CONSULTA: entrada },
      encoding: 'utf8',
    });
    assert.equal(r.status, saida === null ? 2 : 0);
    assert.equal(r.stdout.trim(), saida ?? '');
  }
});

test('psql só aceita a consulta estática em leitura, sem baixar imagem nem valores livres na saída', () => {
  conferir(`
sql = d["CONSULTA"]
assert sql.strip().startswith("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;")
assert sql.strip().endswith("ROLLBACK;")
assert "SET LOCAL search_path = pg_catalog" in sql
assert sql.count(";") == 4
assert not any(p in sql.lower().split() for p in ["update", "delete", "insert", "copy", "call", "alter"])
linha = "f|1|1|0|1|1|0|1|0|0|0|0|f|1|0|t|0|0|0|0|f|1|1|0|0|0|0|0|0"
with patch.object(subprocess, "check_output", return_value=linha) as stub:
    res = d["banco"]()
    assert res["superadmin"]["institucional_temporaria_vigente"] == 1
    assert res["mestres_com_emissao_48h"] == {"institucional":1, "gmail":0}
    assert res["caixa_institucional"] == "visibilidade_limitada"
    assert res["resend_no_mail"]["com_segredo_webhook"] == 0
    args = stub.call_args.args[0]
    assert "default_transaction_read_only=on" in " ".join(args)
    assert "--no-deps" in args and "--rm" in args and args[args.index("--pull")+1] == "never"
    assert stub.call_args.kwargs["input"] == sql
    assert stub.call_args.kwargs["stderr"] == subprocess.DEVNULL
    for ruim in [linha + "|segredo", linha.replace("|1|", "|privado|", 1), "", "f"]:
        stub.return_value = ruim
        try:
            d["banco"]()
        except (ValueError, IndexError):
            continue
        raise AssertionError("resposta fora do contrato")
`);
});

test('HTTP 202 da recuperação não prova envio e sucesso do adaptador não prova entrega', () => {
  conferir(`
linhas = [b"linha sem formato", b"[]"]
for i, evento in enumerate([
    {"evento":"email.falha", "codigo":"EAUTH"},
    {"evento":"email.enviado", "envio_id":"privado"},
    {"evento":"esqueci.sem_envio", "motivo":"conta_inexistente_ou_inativa"},
    {"evento":"esqueci.sem_envio", "motivo":"privado"},
    {"evento":"email.falha", "codigo":["privado"]},
    {},
]):
    url = ("/v1/auth/esqueci" if i % 2 else "/v1/plataforma/auth/esqueci") + "?email=privado"
    for m in [{"req":{"url":url, "method":"POST"}}, {"res":{"statusCode":202}}, evento]:
        linhas.append(json.dumps({"request_id":"privado-"+str(i), **m}))
r = resumir(linhas, api)
assert r["nao_interpretadas"] == 2
a, b = r["rotas"]["entrada_erp"], r["rotas"]["portal_erp"]
assert a["http"] == b["http"] == {"202":3}
assert a["desfechos"] == {"aceite_adaptador":1, "sem_desfecho":1, "sem_envio.outro":1}
assert b["desfechos"] == {"falha.EAUTH":1, "sem_envio.conta_inexistente_ou_inativa":1, "falha.outro":1}
assert "privado" not in json.dumps(r)
`);
});

test('não mistura ações, IDs repetidos, eventos duplicados ou mensagens do Mail', () => {
  conferir(`
req = {"req":{"url":"/v1/auth/esqueci","method":"POST"}}
outro = {"req":{"url":"/outra","method":"POST"}}
ok = {"evento":"email.enviado"}
def linhas(id, eventos):
    return [json.dumps({"request_id":id, **e}) for e in eventos]
r = resumir(linhas("a", [outro, ok, req]) + linhas("b", [req, ok, ok])
            + linhas("c", [outro, ok]) + linhas("d", [req, {"res":{"statusCode":429}}]), api)
assert r["pedidos_observados"] == 3
r = r["rotas"]["entrada_erp"]
assert r["http"] == {"ambiguo":2, "429":1}
assert r["desfechos"] == {"ambiguo":2, "sem_desfecho":1}
eventos = [{"req":{"url":"/webhook/resend","method":"POST"}}, {"res":{"statusCode":503}}]
pedidos = [{"req":{"url":"/api/mail/auth/esqueci","method":"POST"}}, {"res":{"statusCode":202}}]
r = resumir([json.dumps({"reqId":chave, **m}) for chave, itens in [("a", eventos), ("b", pedidos)]
             for m in itens], mail)
assert r["rotas"] == {"webhook":{"http":{"503":1}}, "recuperacao_mail":{"http":{"202":1}}}
r = resumir([json.dumps({"reqId":"repetido", **m}) for m in eventos + pedidos + eventos], mail)
assert r["pedidos_observados"] == 3
assert r["rotas"]["webhook"]["http"] == {"ambiguo":2}
assert r["rotas"]["recuperacao_mail"]["http"] == {"ambiguo":1}
assert resumir([], api)["pedidos_observados"] == 0
assert resumir(["{}"] * d["LIMITE"], mail)["limite_atingido"]
`);
});

test('exige um único serviço em execução no projeto certo, sem interpolar env do Mail', () => {
  conferir(`
cid = "a"*64
with patch.object(subprocess, "check_output") as stub:
    for projeto in ("macuxierp", "macuxierp-mail"):
        stub.return_value = cid + " " + projeto
        assert d["container"](mail) == cid
        assert "label=com.docker.compose.service=macuxierp-mail" in stub.call_args.args[0]
    for invalido in ("", cid+" outro", "-i macuxierp", (cid+" macuxierp\\n")*2):
        stub.return_value = invalido
        assert d["tentar"](d["container"], mail) is None
    stub.return_value = cid+" macuxierp-mail"
    assert d["tentar"](d["container"], api) is None
    stub.return_value = ""
    d["historico"](api, cid)
    assert stub.call_args.args[0] == ["docker", "logs", "--since", "48h", "--tail", "20000", cid]
`);
});

test('indicadores de partida e de recuperação usam apenas GET interno e valores booleanos', () => {
  conferir(`
for servico, js in [(api, d["ERP_JS"]), (mail, d["MAIL_JS"])]:
    assert "http://127.0.0.1:" in js and "resend.com/" not in js
    assert "redirect: 'error'" in d["GET_JS"] and "POST" not in d["GET_JS"] + js
    simular = "async function get(){return {smtp:'ativo',esqueci_disponivel:false}}"
    env = {"MACUXI_SMTP_HOST":"smtp.resend.com", "MACUXI_SMTP_SENHA":"privado",
           "MACUXIERP_CHAVE_MAIL":"privado", "MACUXI_SMTP_USUARIO":"resend"}
    saida = subprocess.check_output([sys.argv[1],"--input-type=module","-"], input=simular+js, env=env, text=True)
    assert "privado" not in saida
    with patch.object(subprocess, "check_output", return_value=saida) as stub:
        r = d["ambiente"](servico, "a"*64)
        assert r["recuperacao_disponivel"] is False
        if servico == api:
            assert all(r[k] for k in ("smtp", "smtp_ativo", "host_resend", "senha_presente", "porta_tls_resend"))
        else:
            assert r["chave_mail_presente"]
        assert stub.call_args.args[0][-5:] == ["-i", "a"*64, "node", "--input-type=module", "-"]
        stub.return_value = json.dumps({**r,"recuperacao_disponivel":"privado"})
        try:
            d["ambiente"](servico, "a"*64)
        except ValueError:
            continue
        raise AssertionError("aceitou texto livre")
`);
});

test('oculta erros e saídas brutas, diferencia fonte indisponível de janela vazia e respeita trava', () => {
  conferir(`
erro = subprocess.CalledProcessError(1, "privado", output="privado")
with patch.object(subprocess, "check_output", side_effect=[erro, "a"*64+" macuxierp", "{}", "", erro]):
    r = d["coletar"]()
    assert r["banco"] is None and r["erp"] is None and r["mail_48h"] is None
    assert r["erp_48h"]["pedidos_observados"] == 0
    assert "privado" not in json.dumps(r)
with patch.object(subprocess, "check_output", side_effect=erro):
    try:
        d["coletar"]()
        raise AssertionError("nenhuma fonte disponível")
    except RuntimeError:
        pass
with patch("builtins.open") as arquivo, patch("fcntl.flock", side_effect=BlockingIOError), \
     patch.object(subprocess, "check_output") as stub:
    try:
        d["main"]()
        raise AssertionError("trava ocupada")
    except BlockingIOError:
        pass
    assert arquivo.call_args.args[1] == "rb"
    stub.assert_not_called()
`);
});
