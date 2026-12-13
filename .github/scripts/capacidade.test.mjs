// Diagnóstico operacional. Sem VM, credenciais, conexão Docker ou tráfego externo.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const pasta = fileURLToPath(new URL('.', import.meta.url));
const fluxo = () => readFileSync(new URL('../workflows/capacidade-vm.yml', import.meta.url), 'utf8');

function conferir(trecho) {
  const r = spawnSync('python3', ['-B', '-c', 'import capacidade as c\n' + trecho], {
    cwd: pasta,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
}

test('CPU desconta o tempo ocioso e não soma guest duas vezes', () => {
  conferir(`
a = c.contadores("cpu  20 0 10 70 0 0 0 0 12 0")
b = c.contadores("cpu  40 0 20 130 10 0 0 0 25 0")
assert c.percentuais(a, b) == (30, 10)
assert c.percentuais(b, b) == (None, None)
`);
});

test('memória disponível é diferente de livre e a troca é contabilizada em MiB', () => {
  conferir(`
m = c.memoria("MemTotal: 4096 kB\\nMemAvailable: 2048 kB\\nMemFree: 512 kB\\nSwapTotal: 5000 kB\\nSwapFree: 904 kB")
assert m == {"total_mib": 4, "disponivel_mib": 2, "swap_usada_mib": 4}
`);
});

test('Docker só fornece métricas, sem repassar nomes, IDs, erros ou campos extras', () => {
  conferir(`
from unittest.mock import patch
with patch.object(c.subprocess, "check_output", return_value="macuxierp-api-1|2.00%|123MiB / 512MiB\\nprivado|1.00%|80MiB / 4GiB\\n") as stub:
    r = c.docker()
    assert r[0]["servico"] == "erp-api" and r[1]["servico"] == "outro"
    assert "privado" not in str(r)
    assert stub.call_args.args[0][:3] == ["docker", "stats", "--no-stream"]
with patch.object(c.subprocess, "check_output", side_effect=PermissionError()):
    assert c.docker() is None
`);
});

test('somente despacho manual do dono no main, sem deploy, com host verificado e artefato cifrado', () => {
  const y = fluxo();
  assert.match(y, /on:\s+workflow_dispatch:/);
  for (const s of [
    "github.repository == 'aloirr/macuxierp'",
    "github.ref == 'refs/heads/main'",
    "github.actor_id == '29822524'",
    "github.triggering_actor == 'aloirr'",
    "github.run_attempt == '1'",
    'deployment: false',
    'StrictHostKeyChecking=yes',
    'chave-host.sh',
    'python3 -I -B -',
    'capacidade.json.age',
  ]) {
    assert.ok(y.includes(s), s);
  }
  assert.doesNotMatch(
    y,
    /pull_request:|push:|schedule:|id-token:|contents: write|sudo |docker compose|ssh -A|curl .*\| bash/,
  );
});
