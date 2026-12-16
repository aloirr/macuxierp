"""Monta a operação fixa no runner. Nenhum segredo é enviado à VM pelo operador."""
import fcntl
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys


def sdk_conferido(pasta):
    # Ambas as imagens usam Node 24. Reusar a implementação de cifra do SDK desta revisão.
    fonte = (pasta.parents[1] / 'packages/platform-sdk/src/cifra.ts').read_bytes()
    # Uma alteração fora da governança não pode introduzir código na operação.
    if hashlib.sha256(fonte).hexdigest() != 'd0163433a8ff8be6ae2231b65650f7ebcaf6978546032055f665b15fa0d0abbf':
        raise ValueError
    return fonte.decode()


def montar(opcao):
    if opcao not in ('verificar-mail', 'corrigir-mail'):
        raise ValueError
    pasta = Path(__file__).resolve().parent
    sdk = sdk_conferido(pasta)
    provedor = (pasta / 'resend-mail.mjs').read_text()
    sql = (pasta / 'caixa-mail.sql').read_text()
    print(Path(__file__).read_text())
    print('SDK =', repr(sdk))
    print('PROVEDOR =', repr(provedor))
    print('SQL =', repr(sql))
    print('executar(', opcao == 'corrigir-mail', ')')


def ler(cmd, entrada=''):
    return subprocess.check_output(cmd, cwd='/opt/macuxierp', input=entrada, text=True,
                                   stderr=subprocess.DEVNULL, timeout=55).strip()


def servico(nome):
    linhas = ler(['docker', 'ps', '--no-trunc', '--filter', 'status=running',
                  '--filter', 'label=com.docker.compose.service=' + nome,
                  '--format', '{{.ID}} {{.Label "com.docker.compose.project"}}']).splitlines()
    [linha] = linhas
    cid, projeto = linha.split()
    projetos = {'macuxierp', 'macuxierp-mail'} if nome == 'macuxierp-mail' else {'macuxierp'}
    if projeto not in projetos or not re.fullmatch('[a-f0-9]{64}', cid):
        raise ValueError
    return cid


def conferir_cifras(dados, permitir_nulo=False):
    for chave in ('api', 'svix'):
        valor = dados[chave]
        if valor is None and permitir_nulo:
            continue
        if not re.fullmatch(r'(?:[0-9a-f]{2}){47,300}', valor):
            raise ValueError


def banco(versao=None, cifras=None):
    # Sem valores no argv. Só hex de tamanho limitado e dois literais de controle no stdin.
    if versao is None and cifras is None:
        prefixo = "\\set gravar false\n\\set versao ''\n\\set api ''\n\\set svix ''\n"
    else:
        if not re.fullmatch('[a-f0-9]{64}', versao):
            raise ValueError
        conferir_cifras(cifras)
        prefixo = ("\\set gravar true\n\\set versao " + versao + "\n\\set api " +
                   cifras['api'] + "\n\\set svix " + cifras['svix'] + "\n")
    resultado = json.loads(consultar_banco(prefixo + SQL))
    conferir_cifras(resultado, permitir_nulo=True)
    return resultado


def consultar_banco(consulta):
    cmd = ['docker', 'compose', '--env-file', '.env', '--env-file', 'gerados.env',
           '--env-file', 'banco.env', '--env-file', 'imagens.env', '--profile', 'ferramentas',
           'run', '--rm', '--no-deps', '--pull', 'never', '-T', 'psql', 'psql', '-X', '-w', '-qAt',
           '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=terse', '-f', '-']
    # Só aceitar o resultado depois do COMMIT confirmado pelo psql.
    return ler(cmd, consulta)


class Impedimento(Exception):
    pass


def node(cid, fase, dados, esperado=None):
    parametros = dict(fase=fase, api=dados['api'], svix=dados['svix'], idEsperado=esperado)
    programa = SDK + '\nconst parametros = ' + json.dumps(parametros) + ';\n' + PROVEDOR
    r = json.loads(ler(['docker', 'exec', '-i', cid, 'node', '--input-type=module-typescript', '-'], programa))
    if 'erro' in r:
        if r['erro'] not in ('acesso_recusado', 'limite_resend', 'origem_invalida', 'assinatura_invalida',
                              'alvo_ambiguo', 'dominio_pendente', 'mx_pendente', 'webhook_alterado',
                              'webhook_incompativel', 'assinatura_divergente', 'pendente', 'cofre_ausente',
                              'mail_indisponivel', 'indisponivel'):
            raise ValueError
        raise Impedimento(r['erro'])
    if fase == 'preparar':
        conferir_cifras(r)
        if not re.fullmatch('[0-9a-f-]{36}', r['id']) or type(r['ativo']) is not bool:
            raise ValueError
    elif r != ({'ativo': True} if fase == 'habilitar' else {'pronto': True}):
        raise ValueError
    return r


CAIXAS = ('individual', 'reservada', 'ausente')
COFRES = ('ausente', 'incompleto', 'configurado')


def informar(r, estado):
    if estado['caixa'] not in CAIXAS + ('inativa', 'conflito', 'titular_indefinido', 'titular_nao_confirmado',
                                       'login_em_conflito', 'compartilhada'):
        raise ValueError
    if estado['cofre'] not in COFRES + ('outro_dominio', 'arquivado', 'revogado'):
        raise ValueError
    r.update(caixa=estado['caixa'], cofre=estado['cofre'], destino_unico=estado['destinos'] == 1)


def operar(r, corrigir):
    r['etapa'] = 'verificar_caixa'
    antes = banco()
    informar(r, antes)
    if r['caixa'] not in CAIXAS or r['cofre'] not in COFRES:
        raise Impedimento('revisar_titular_ou_cofre')
    r['etapa'] = 'servicos'
    erp = servico('macuxierp-api')
    mail = servico('macuxierp-mail')
    r['etapa'] = 'validar_resend'
    preparado = node(erp, 'preparar', antes)
    r.update(webhook_ativo=preparado['ativo'], dominio_validado=True)
    r['etapa'] = 'validar_cifra_no_mail'
    node(mail, 'conferir', preparado)
    if not corrigir:
        r['etapa'] = 'verificado'
        return
    r['etapa'] = 'gravar'
    r['caixa_anterior'] = r['caixa']
    r['cofre_anterior'] = r['cofre']
    banco(antes['versao'], preparado)
    r['gravacao_confirmada'] = True
    r['etapa'] = 'reler'
    atual = banco()
    informar(r, atual)
    if (r['caixa'] not in ('individual', 'reservada') or not r['destino_unico']
            or r['cofre'] != 'configurado' or any(atual[k] != preparado[k] for k in ('api', 'svix'))):
        raise Impedimento('estado_divergente')
    r['etapa'] = 'validar_mail'
    node(mail, 'prontidao', atual)
    r['etapa'] = 'habilitar_resend'
    r['webhook_ativo_anterior'] = r.pop('webhook_ativo')
    # Um timeout após o PATCH requer consulta do estado, nunca um novo disparo automático.
    node(erp, 'habilitar', atual, preparado['id'])
    r.update(webhook_ativo=True, etapa='concluido')


def executar(corrigir):
    r = {'etapa': 'trava', 'correcao': corrigir}
    try:
        with open('/var/lock/macuxi-producao-vm.lock', 'rb') as trava:
            fcntl.flock(trava, fcntl.LOCK_EX | fcntl.LOCK_NB)
            operar(r, corrigir)
    except Impedimento as erro:
        r['bloqueio'] = str(erro)
    except Exception:
        r['bloqueio'] = 'falha_tecnica'
    print(json.dumps(r, sort_keys=True))
    if 'bloqueio' in r:
        raise SystemExit(1)


# No runner há uma seleção obrigatória. Na VM o arquivo é recebido via stdin e
# a única chamada a executar é o literal que o montador escreve no final.
if __name__ == '__main__' and sys.argv[0] != '-':
    montar(*sys.argv[1:])
