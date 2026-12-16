"""Emite uma chave restrita no Macuxi Mail, sem repassar a chave administrativa."""
import base64
import datetime as dt
import fcntl
import hashlib
import http.client
import json
import re
import runpy
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path

# A mesma sessão de banco do operador institucional. Não consultar contas,
# destinatários, caixas de entrada ou a assinatura do webhook.
CONSULTA = """
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SELECT encode(api_key_cifrada, 'hex')
  FROM mail.config_resend
 WHERE NOT row_security_active('mail.config_resend')
   AND ativa AND deleted_at IS NULL AND dominio = 'macuxifdv.com.br'
   AND dominio_verificado AND api_key_cifrada IS NOT NULL
   AND (SELECT count(*) FROM mail.config_resend WHERE ativa AND deleted_at IS NULL) = 1;
COMMIT;
"""

FALHAS = ("receptor", "trava", "cofre", "servico", "dominio", "permissao",
          "limite", "inventario", "existente", "emissao_incerta")


def exigir(condicao):
    if not condicao:
        raise ValueError


def github(caminho):
    # Consultas públicas, sem token, URL de entrada, desvio ou download de código.
    with closing(http.client.HTTPSConnection("api.github.com", timeout=7)) as cliente:
        cliente.request("GET", "/repos/aloirr/bapcentral/actions/runs/" + caminho,
                        headers={"User-Agent": "Arturo-emissor/1", "Accept": "application/vnd.github+json"})
        r = cliente.getresponse()
        bruto = r.read(65537)
        exigir(r.status == 200 and len(bruto) <= 65536)
        return json.loads(bruto)


def confirmar(numero, objeto):
    exigir(re.fullmatch(r"[1-9][0-9]{8,15}", numero))
    run = github(numero)
    exigir(run["id"] == int(numero) and run["workflow_id"] == 452294400
           and run["path"] == ".github/workflows/bap-vm.yml"
           and run["repository"]["id"] == run["head_repository"]["id"] == 1465404255
           and run["actor"]["id"] == run["triggering_actor"]["id"] == 29822524
           and run["event"] == "workflow_dispatch" and run["head_branch"] == "main"
           and run["run_attempt"] == 1 and run["status"] == "completed" and run["conclusion"] == "success")
    instante = dt.datetime.strptime(run["created_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.UTC)
    exigir(0 <= time.time() - instante.timestamp() < 3600)
    itens = github(numero + "/artifacts")
    exigir(itens["total_count"] == 1)
    [item] = itens["artifacts"]
    exigir(item["expired"] is False and item["name"] == "arturo-receptor-" + hashlib.sha256(objeto).hexdigest()
           and item["workflow_run"]["id"] == run["id"] and item["workflow_run"]["head_sha"] == run["head_sha"])


def montar(destinatario):
    # O titular passa apenas número e pública. O nome do artefato da outra
    # execução autentica os bytes antes de carregar a credencial de transporte.
    marca, numero, chave = destinatario.split(".")
    exigir(marca == "AE1" and re.fullmatch(r"[A-Za-z0-9_-]{734}", chave))
    der = base64.urlsafe_b64decode(chave + "==")
    exigir(len(der) == 550 and base64.urlsafe_b64encode(der).decode().rstrip("=") == chave)
    confirmar(numero, der)
    pasta = Path(__file__).resolve().parent
    operador = pasta / "recuperar_mail.py"
    sdk = runpy.run_path(str(operador))["sdk_conferido"](pasta)
    # Como no diagnóstico do Mail, apenas fontes do checkout. Na VM o Python
    # lê de stdin e o ponto de entrada de recuperar_mail.py não é disparado.
    print(operador.read_text())
    print(Path(__file__).read_text())
    print("executar_arturo(", repr(chave), ",", repr(sdk), ",",
          repr((pasta / "emitir-arturo.mjs").read_text()), ")")


def executar_arturo(chave, sdk, provedor):
    etapa = "trava"
    try:
        with open("/var/lock/macuxi-producao-vm.lock", "rb") as trava:
            fcntl.flock(trava, fcntl.LOCK_EX | fcntl.LOCK_NB)
            etapa = "cofre"
            api = consultar_banco(CONSULTA)
            exigir(re.fullmatch(r"(?:[0-9a-f]{2}){47,300}", api))
            etapa = "servico"
            cid = servico("macuxierp-mail")
            dados = json.dumps(dict(receptor=chave, api=api))
            programa = sdk + "\nconst parametros = " + dados + ";\n" + provedor
            etapa = "emissao_incerta"
            r = json.loads(ler(["docker", "exec", "-i", cid, "node",
                                "--input-type=module-typescript", "-"], programa))
            if r.get("erro") in FALHAS:
                etapa = r["erro"]
                raise ValueError
            exigir(re.fullmatch(r"[A-Za-z0-9_-]{683}", r["selada"]))
            print(r["selada"])
    except (OSError, ValueError, TypeError, LookupError, subprocess.SubprocessError):
        print("bloqueio:" + etapa)
        raise SystemExit(1) from None


def guardar(destino):
    saida = sys.stdin.buffer.read(686)
    for motivo in FALHAS:
        if saida == ("bloqueio:" + motivo + "\n").encode():
            raise SystemExit("Arturo: operação interrompida em " + motivo + ".")
    exigir(re.fullmatch(rb"[A-Za-z0-9_-]{683}\n", saida))
    cifra = base64.urlsafe_b64decode(saida[:-1] + b"=")
    exigir(len(cifra) == 512 and base64.urlsafe_b64encode(cifra)[:-1] == saida[:-1])
    with destino.open("xb") as arquivo:
        arquivo.write(cifra)
    print("remessa=arturo-remessa-" + hashlib.sha256(cifra).hexdigest())


if __name__ == "__main__" and sys.argv[0] != "-":
    try:
        if sys.argv[1] == "montar":
            montar(sys.argv[2])
        elif sys.argv[1] == "guardar":
            guardar(Path(sys.argv[2]))
        else:
            raise ValueError
    except (OSError, ValueError, TypeError, LookupError, http.client.HTTPException):
        raise SystemExit("Arturo: origem ou entrega não confirmada. Não repetir a emissão.") from None
