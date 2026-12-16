"""Consulta fixa e auditada do único superadmin ativo. Sem entrada de endereço ou senha."""
import fcntl
import json
import re
import subprocess


# Mesmo tenant, ação e máscara de operador.sh superadmin --listar. A lista
# geral inclui outros perfis e IDs. Aqui só a máscara de um único mestre sai do banco.
CONSULTA = r"""
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SELECT set_config('app.tenant_id', plataforma.tenant_referencia()::text, true) AS referencia \gset
WITH ativos AS MATERIALIZED (
  SELECT CASE WHEN s.email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
              THEN nullif(plataforma.mascarar_email(s.email), s.email) END AS mascara
  FROM plataforma.superadmin s
  WHERE s.ativo AND s.deleted_at IS NULL AND s.perfil = 'superadmin'
), resumo AS (
  SELECT count(*) AS quantidade, CASE WHEN count(*) = 1 THEN min(mascara) END AS unica
  FROM ativos
  HAVING NOT row_security_active('plataforma.superadmin')
), registro AS (
  INSERT INTO plataforma.auditoria (tenant_id, acao, entidade, depois, request_id)
  SELECT plataforma.tenant_referencia(), 'plataforma.superadmin.listar', 'superadmin',
         jsonb_build_object('quantidade', quantidade, 'operador', 'aloirr',
                            'motivo', 'capacidade-vm.superadmin-ativo'),
         'operador-' || gen_random_uuid()::text
  FROM resumo
  RETURNING 1
)
SELECT CASE WHEN quantidade = 0 THEN 'ausente' WHEN quantidade > 1 THEN 'ambiguo'
            ELSE coalesce(unica, 'invalido') END
FROM resumo CROSS JOIN registro;
COMMIT;
"""

# Regra da migração 0035. A parte local curta vira um quinto asterisco.
ROTULO = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
MASCARA = re.compile(rf"(?:[a-z0-9._+%-]{{2}}|\*)\*{{4}}@{ROTULO}(?:\.{ROTULO})+")


def consultar():
    cmd = ['docker', 'compose', '--env-file', '.env', '--env-file', 'gerados.env',
           '--env-file', 'banco.env', '--env-file', 'imagens.env', '--profile', 'ferramentas',
           'run', '--rm', '--no-deps', '--pull', 'never', '-T',
           '-e', 'PGOPTIONS=-c statement_timeout=5000 -c lock_timeout=1000',
           'psql', 'psql', '-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=terse', '-f', '-']
    # Esperar o sucesso do COMMIT antes de aceitar qualquer saída do cliente.
    saida = subprocess.check_output(cmd, cwd='/opt/macuxierp', input=CONSULTA, text=True,
                                    stderr=subprocess.DEVNULL, timeout=25).removesuffix('\n')
    if saida in ('ausente', 'ambiguo', 'invalido'):
        return {'situacao': saida}
    if len(saida) > 257 or not MASCARA.fullmatch(saida):
        raise ValueError
    return {'email_mascarado': saida}


def main():
    with open('/var/lock/macuxi-producao-vm.lock', 'rb') as trava:
        fcntl.flock(trava, fcntl.LOCK_EX | fcntl.LOCK_NB)
        print(json.dumps(consultar()))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        raise SystemExit(1) from None
