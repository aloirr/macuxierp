"""Amostra passiva do host Linux via stdin. Nenhuma escrita ou consulta ao banco."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time


def contadores(linha):
    # guest e guest_nice já estão incluídos em user e nice.
    partes = [int(v) for v in linha.split()[1:9]]
    return sum(partes), partes[3], partes[4]


def percentuais(antes, depois):
    total, ocioso, espera = (b - a for a, b in zip(antes, depois))
    if total <= 0 or min(ocioso, espera) < 0 or ocioso + espera > total:
        return None, None
    return (round(100 * (total - ocioso - espera) / total, 2),
            round(100 * espera / total, 2))


def memoria(texto):
    campos = {l.split(':')[0]: int(l.split()[1]) for l in texto.splitlines() if l.strip()}
    return dict(total_mib=campos['MemTotal'] // 1024,
                disponivel_mib=campos['MemAvailable'] // 1024,
                swap_usada_mib=(campos['SwapTotal'] - campos['SwapFree']) // 1024)


def docker():
    # Não elevar permissões. Qualquer serviço desconhecido fica anônimo.
    try:
        linhas = subprocess.check_output(
            ['docker', 'stats', '--no-stream', '--format', '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}'],
            stderr=subprocess.DEVNULL, text=True, timeout=12)
    except (OSError, subprocess.SubprocessError):
        return None
    saida = []
    for linha in linhas.splitlines():
        nome, cpu, ram = linha.split('|')
        m = re.fullmatch(r'macuxi(erp|fdv)?[-_](api|worker|bko|web|mail|cloudflared)(?:[-_]\d+)?', nome)
        servico = ((m[1] or 'fdv') + '-' + m[2]) if m else 'outro'
        if re.fullmatch(r'[0-9.]+%', cpu) and re.fullmatch(r'[0-9.]+[KMGT]?i?B / [0-9.]+[KMGT]?i?B', ram):
            saida.append(dict(servico=servico, cpu=cpu, memoria=ram))
    return saida


def ler_cpu():
    return contadores(Path('/proc/stat').read_text().splitlines()[0])


def coletar():
    relatorio = dict(inicio_utc=datetime.now(timezone.utc).isoformat(),
                     vcpu=os.cpu_count(), discos={}, amostras=[])
    for pasta in ['/', '/opt', '/var/lib/docker']:
        try:
            disco = shutil.disk_usage(pasta)
            relatorio['discos'][pasta] = dict(total_mib=disco.total // 2**20,
                                             livre_mib=disco.free // 2**20,
                                             dispositivo=os.stat(pasta).st_dev)
        except OSError:
            relatorio['discos'][pasta] = None
    anterior = ler_cpu()
    for _ in range(12):
        time.sleep(5)
        atual = ler_cpu()
        cpu, espera = percentuais(anterior, atual)
        anterior = atual
        relatorio['amostras'].append(dict(utc=datetime.now(timezone.utc).isoformat(),
                                         cpu_pct=cpu, espera_io_pct=espera,
                                         carga_1_5_15=os.getloadavg(),
                                         **memoria(Path('/proc/meminfo').read_text())))
    relatorio['docker_instantaneo'] = docker()
    return relatorio


if __name__ == '__main__':
    print(json.dumps(coletar(), allow_nan=False))
