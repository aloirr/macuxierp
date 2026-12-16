"""Leitura fixa da VM. Somente contagens, indicadores e categorias predefinidas saem do host."""
from collections import Counter
from datetime import datetime, timezone
import fcntl
import json
from pathlib import Path
import re
import subprocess


PASTA = Path('/opt/macuxierp')
API = 'macuxierp-api'
MAIL = 'macuxierp-mail'
LIMITE = 20000


def ler(cmd, entrada='', *, logs=False):
    return subprocess.check_output(cmd, cwd=PASTA, input=entrada, text=True, errors='replace',
                                   stderr=subprocess.STDOUT if logs else subprocess.DEVNULL, timeout=25)


def container(servico):
    # O Mail pode pertencer ao projeto principal ou ao satélite. Não reler
    # seus arquivos de interpolação nem escolher arbitrariamente uma réplica.
    linhas = ler(['docker', 'ps', '--no-trunc', '--filter', 'status=running',
                  '--filter', 'label=com.docker.compose.service=' + servico,
                  '--format', '{{.ID}} {{.Label "com.docker.compose.project"}}']).splitlines()
    if len(linhas) != 1:
        raise ValueError
    cid, projeto = linhas[0].split()
    projetos = {'macuxierp', 'macuxierp-mail'} if servico == MAIL else {'macuxierp'}
    if projeto not in projetos or not re.fullmatch('[0-9a-f]{64}', cid):
        raise ValueError
    return cid


# O cliente psql efêmero é o mesmo do diagnóstico oficial. A conta de administração
# já pertence ao serviço. Nenhuma variável do banco é copiada pelo coletor.
CONSULTA = """
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
WITH alvo AS (
  SELECT 'superadmin' || '@' || 'macuxifdv.com.br' AS email
), mestres AS (
  SELECT s.id, s.ativo, s.bloqueado_ate > now() AS bloqueado,
         s.senha_temporaria_expira_em > now() AS temporaria,
         s.email = a.email AS institucional,
         split_part(s.email, '@', 2) = 'gmail.com' AS gmail,
         EXISTS (SELECT 1 FROM plataforma.conta_por_email(s.email)
                 WHERE tipo = 'usuario') AS usuario_primeiro
    FROM plataforma.superadmin s CROSS JOIN alvo a
   WHERE s.deleted_at IS NULL AND s.perfil = 'superadmin'
), emissoes AS (
  SELECT m.institucional, m.gmail FROM mestres m
   WHERE EXISTS (SELECT 1 FROM plataforma.auditoria h
                  WHERE h.superadmin_id = m.id AND h.acao = 'plataforma.superadmin.senha_esquecida'
                    AND h.ocorrido_em BETWEEN now() - interval '48 hours' AND now()
                    AND h.deleted_at IS NULL)
), caixas AS (
  SELECT c.ativa, nullif(btrim(c.email_secundario), '') IS NOT NULL AS secundaria,
         c.senha_temporaria_expira_em > now() AS temporaria
    FROM mail.conta c CROSS JOIN alvo a
   WHERE lower(c.email) = a.email AND c.deleted_at IS NULL
), configuracao AS (
  SELECT dominio = 'macuxifdv.com.br' AS dominio_esperado,
         octet_length(api_key_cifrada) > 0 AS api,
         octet_length(webhook_secret_cifrado) > 0 AS webhook,
         dominio_verificado, mx_ativo, ultimo_teste_ok
    FROM mail.config_resend WHERE ativa AND deleted_at IS NULL
)
SELECT
  row_security_active('plataforma.superadmin') OR row_security_active('plataforma.usuario')
    OR row_security_active('plataforma.tenant'),
  count(*), count(*) FILTER (WHERE ativo), count(*) FILTER (WHERE ativo AND bloqueado),
  count(*) FILTER (WHERE institucional), count(*) FILTER (WHERE institucional AND ativo),
  count(*) FILTER (WHERE institucional AND ativo AND bloqueado),
  count(*) FILTER (WHERE institucional AND ativo AND temporaria),
  count(*) FILTER (WHERE institucional AND usuario_primeiro),
  count(*) FILTER (WHERE gmail AND ativo), count(*) FILTER (WHERE gmail AND ativo AND temporaria),
  count(*) FILTER (WHERE gmail AND usuario_primeiro),
  row_security_active('plataforma.superadmin') OR row_security_active('plataforma.auditoria'),
  (SELECT count(*) FROM emissoes WHERE institucional),
  (SELECT count(*) FROM emissoes WHERE gmail),
  row_security_active('mail.conta') OR row_security_active('mail.caixa_compartilhada'),
  (SELECT count(*) FROM caixas WHERE ativa),
  (SELECT count(*) FROM caixas WHERE ativa AND secundaria),
  (SELECT count(*) FROM caixas WHERE ativa AND temporaria),
  (SELECT count(*) FROM mail.caixa_compartilhada c CROSS JOIN alvo a
    WHERE lower(c.email) = a.email AND c.ativa AND c.deleted_at IS NULL),
  row_security_active('mail.config_resend'),
  (SELECT count(*) FROM configuracao),
  (SELECT count(*) FROM configuracao WHERE dominio_esperado),
  (SELECT count(*) FROM configuracao WHERE api),
  (SELECT count(*) FROM configuracao WHERE webhook),
  (SELECT count(*) FROM configuracao WHERE dominio_verificado),
  (SELECT count(*) FROM configuracao WHERE mx_ativo),
  (SELECT count(*) FROM configuracao WHERE ultimo_teste_ok IS NOT NULL),
  (SELECT count(*) FROM configuracao WHERE ultimo_teste_ok)
FROM mestres;
ROLLBACK;
"""

# Colunas posicionais fechadas. Recusar dados ocultos por política de acesso e
# qualquer texto inesperado, mesmo se um cliente devolver mais que a consulta.
GRUPOS = {
    'superadmin': ('total', 'ativos', 'bloqueados', 'institucional', 'institucional_ativo',
                   'institucional_bloqueado', 'institucional_temporaria_vigente',
                   'institucional_usuario_precede', 'gmail_ativos', 'gmail_temporaria_vigente',
                   'gmail_usuario_precede'),
    'mestres_com_emissao_48h': ('institucional', 'gmail'),
    'caixa_institucional': ('individual_ativa', 'com_secundario', 'temporaria_vigente', 'compartilhada_ativa'),
    'resend_no_mail': ('configuracoes_ativas', 'dominio_esperado', 'com_api', 'com_segredo_webhook',
                       'registro_dominio_verificado', 'registro_mx_ativo', 'testados', 'ultimo_teste_ok'),
}


def banco():
    opcoes = '-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=1000'
    cmd = ['docker', 'compose', '--env-file', '.env', '--env-file', 'gerados.env',
           '--env-file', 'banco.env', '--env-file', 'imagens.env', '--profile', 'ferramentas',
           'run', '--rm', '--no-deps', '--pull', 'never', '-T', '-e', 'PGOPTIONS=' + opcoes,
           'psql', 'psql', '-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=terse', '-f', '-']
    campos = ler(cmd, CONSULTA).strip().split('|')
    resultado = {}
    for nome, chaves in GRUPOS.items():
        restrito, valores = campos[0], campos[1:len(chaves) + 1]
        campos = campos[len(chaves) + 1:]
        if (restrito not in ('t', 'f') or len(valores) != len(chaves)
                or any(not v.isascii() or not v.isdecimal() or len(v) > 9 for v in valores)):
            raise ValueError
        resultado[nome] = 'visibilidade_limitada' if restrito == 't' else dict(zip(chaves, map(int, valores)))
    if campos:
        raise ValueError
    return resultado


# O processo auxiliar só compara as variáveis de partida. As rotas internas,
# sem autenticação, consultam separadamente a configuração em uso.
ERP_JS = r"""
const v = nome => process.env[nome] || '';
const host = v('MACUXI_SMTP_HOST').toLowerCase();
const modo = v('MACUXI_EMAIL_TRANSPORTE') || (host ? 'smtp' : 'desligado');
const valor = v('MACUXI_SMTP_PORTA') || '587';
const porta = /^\d{1,5}$/.test(valor) ? Number(valor) : 0;
const tls = v('MACUXI_SMTP_TLS') || (porta === 465 ? 'tls' : 'starttls');
const inicio = {
  smtp: modo === 'smtp', arquivo: modo === 'arquivo',
  host_resend: host === 'smtp.resend.com', usuario_resend: v('MACUXI_SMTP_USUARIO') === 'resend',
  senha_presente: Boolean(v('MACUXI_SMTP_SENHA')),
  remetente_dominio: /@macuxifdv\.com\.br>?$/i.test(v('MACUXI_SMTP_REMETENTE')),
  porta_tls_resend: (porta === 465 && tls === 'tls') || ([25, 587, 2587].includes(porta) && tls === 'starttls')
};
const base = 'http://127.0.0.1:8100/v1';
const saude = await get(base + '/saude');
const situacao = await get(base + '/auth/esqueci/situacao');
console.log(JSON.stringify({...inicio, smtp_ativo: saude?.smtp == null ? null : saude.smtp === 'ativo',
  recuperacao_disponivel: situacao?.esqueci_disponivel ?? null}));
"""

MAIL_JS = """
const situacao = await get('http://127.0.0.1:8200/api/mail/auth/esqueci/situacao');
console.log(JSON.stringify({
  chave_mail_presente: Boolean(process.env.MACUXIERP_CHAVE_MAIL?.trim()),
  recuperacao_disponivel: situacao?.esqueci_disponivel ?? null
}));
"""

GET_JS = """
async function get(url) {
  try {
    const r = await fetch(url, {redirect: 'error', signal: AbortSignal.timeout(3000)});
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
"""


def ambiente(servico, cid):
    if servico == API:
        js = ERP_JS
        nomes = {'smtp', 'arquivo', 'host_resend', 'usuario_resend', 'senha_presente',
                 'remetente_dominio', 'porta_tls_resend', 'smtp_ativo', 'recuperacao_disponivel'}
    else:
        js = MAIL_JS
        nomes = {'chave_mail_presente', 'recuperacao_disponivel'}
    cmd = ['docker', 'exec', '-i', cid, 'node', '--input-type=module', '-']
    dados = json.loads(ler(cmd, GET_JS + js))
    if (not isinstance(dados, dict) or dados.keys() != nomes
            or any(type(v) is not bool and v is not None for v in dados.values())):
        raise ValueError
    return dados


ROTAS = {
    API: {'/v1/auth/esqueci': 'entrada_erp', '/v1/plataforma/auth/esqueci': 'portal_erp'},
    MAIL: {'/webhook/resend': 'webhook', '/api/mail/auth/esqueci': 'recuperacao_mail'},
}
MOTIVOS = {'conta_inexistente_ou_inativa', 'empresa_inexistente_ou_suspensa',
           'email_desligado', 'plataforma_indisponivel'}
CODIGOS = {'EAUTH', 'ETIMEDOUT', 'EDNS', 'ECONNECTION', 'ESOCKET', 'EENVELOPE',
           'ETLS', 'EMESSAGE', 'EPROTOCOL', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET',
           'CERT_HAS_EXPIRED', 'ENOTFOUND', 'EPIPE', 'ESMTP'}


def categoria(valor, permitidos):
    return valor if isinstance(valor, str) and valor in permitidos else 'outro'


def resumir(linhas, servico):
    # Nunca atribuir um envio de outra rota à recuperação. Um ID reutilizado ou
    # dois desfechos na mesma requisição tornam a evidência ambígua.
    vistos, repetidos, pedidos = set(), set(), {}
    entradas = []
    quantidade = invalidas = 0
    for linha in linhas:
        quantidade += 1
        try:
            item = json.loads(linha) if len(linha) <= 131072 else None
        except (ValueError, RecursionError):
            item = None
        if not isinstance(item, dict):
            invalidas += 1
            continue
        chave = item.get('request_id' if servico == API else 'reqId')
        if not isinstance(chave, str) or not 0 < len(chave) <= 128:
            continue
        req = item.get('req')
        if isinstance(req, dict):
            if chave in vistos:
                repetidos.add(chave)
            vistos.add(chave)
            url = req.get('url')
            rota = ROTAS[servico].get(url.partition('?')[0]) if isinstance(url, str) else None
            if req.get('method') == 'POST' and rota:
                entradas.append((chave, rota))
                pedidos.setdefault(chave, {'resultados': []})
            continue
        if chave not in pedidos:
            continue
        pedido = pedidos[chave]
        res = item.get('res')
        if isinstance(res, dict):
            if 'http' in pedido:
                repetidos.add(chave)
            status = res.get('statusCode')
            pedido['http'] = (str(status) if type(status) is int and status in
                              (200, 202, 400, 401, 403, 404, 422, 429, 500, 502, 503, 504) else 'outro')
        if servico == MAIL:
            continue
        evento = item.get('evento')
        if evento == 'esqueci.sem_envio':
            pedido['resultados'].append('sem_envio.' + categoria(item.get('motivo'), MOTIVOS))
        elif evento == 'email.falha':
            pedido['resultados'].append('falha.' + categoria(item.get('codigo'), CODIGOS))
        elif evento == 'email.enviado':
            pedido['resultados'].append('aceite_adaptador')

    por_rota = {rota: {'http': Counter()} for rota in ROTAS[servico].values()}
    for chave, nome in entradas:
        pedido = pedidos[chave]
        eventos = pedido['resultados']
        rota = por_rota[nome]
        ambiguo = chave in repetidos or len(eventos) > 1
        rota['http']['ambiguo' if ambiguo else pedido.get('http', 'sem_resposta')] += 1
        if servico == API:
            estado = eventos[0] if eventos else 'sem_desfecho'
            rota.setdefault('desfechos', Counter())['ambiguo' if ambiguo else estado] += 1
    return dict(linhas=quantidade, nao_interpretadas=invalidas, limite_atingido=quantidade >= LIMITE,
                pedidos_observados=len(entradas), rotas=por_rota)


def historico(servico, cid):
    cmd = ['docker', 'logs', '--since', '48h', '--tail', str(LIMITE), cid]
    return resumir(ler(cmd, logs=True).splitlines(), servico)


def tentar(consulta, *args):
    try:
        return consulta(*args)
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        # Saída do processo, exceções e linhas de log podem conter dados privados.
        return None


def coletar():
    relatorio = {'banco': tentar(banco)}
    for servico, nome in [(API, 'erp'), (MAIL, 'mail')]:
        cid = tentar(container, servico)
        relatorio[nome] = tentar(ambiente, servico, cid) if cid else None
        relatorio[nome + '_48h'] = tentar(historico, servico, cid) if cid else None
    if all(v is None for v in relatorio.values()):
        raise RuntimeError
    return relatorio


def main():
    # A mesma exclusão mútua dos deploys de ERP e FDV, sem criar arquivos na VM.
    with open('/var/lock/macuxi-producao-vm.lock', 'rb') as trava:
        fcntl.flock(trava, fcntl.LOCK_EX | fcntl.LOCK_NB)
        inicio = datetime.now(timezone.utc).isoformat()
        print(json.dumps({'inicio_utc': inicio, **coletar()}, sort_keys=True))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        raise SystemExit(1) from None
