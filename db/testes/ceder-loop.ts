import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';

// T-0073: o psql roda com spawnSync (src/psql.ts) e bloqueia o event loop do worker durante o teste inteiro.
// Sem drenar a fase poll de I/O (onde chegam os ACKs IPC do birpc/onTaskUpdate, timeout fixo de 60 s), o
// vitest cai com "Timeout calling onTaskUpdate" mesmo com 100% dos testes verdes. Como o Vitest envia
// onTaskUpdate também após o afterEach e antes de beforeAll/testes síncronos, ceder via setTimeout(15 ms)
// em todos os hooks garante a leitura das respostas IPC entre cada bloco síncrono.
const cederLoop = (): Promise<void> => new Promise<void>((r) => setTimeout(r, 15));

beforeAll(cederLoop);
beforeEach(cederLoop);
afterEach(cederLoop);
afterAll(cederLoop);
