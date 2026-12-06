/**
 * Hashing Argon2id nativo do Node >= 24.7 (`crypto.argon2`), no mesmo formato PHC do ERP.
 */
import * as crypto from 'node:crypto';
import { promisify } from 'node:util';

const ARGON2_PADRAO = { memoria: 19_456, passes: 2, paralelismo: 1 };

type Argon2Fn = (
  algoritmo: 'argon2id',
  p: { message: string | Buffer; nonce: Buffer; parallelism: number; tagLength: number; memory: number; passes: number },
  cb: (erro: Error | null, chave: Buffer) => void,
) => void;

function argon2() {
  const fn = (crypto as unknown as { argon2?: Argon2Fn }).argon2;
  if (!fn) throw new Error('crypto.argon2 indisponível: Macuxi Mail exige Node >= 24.7');
  return promisify(fn) as (algoritmo: 'argon2id', p: Parameters<Argon2Fn>[1]) => Promise<Buffer>;
}

const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '');
const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

export async function gerarHashSenhaMail(senha: string): Promise<string> {
  const sal = crypto.randomBytes(16);
  const h = await argon2()('argon2id', {
    message: senha,
    nonce: sal,
    parallelism: ARGON2_PADRAO.paralelismo,
    tagLength: 32,
    memory: ARGON2_PADRAO.memoria,
    passes: ARGON2_PADRAO.passes,
  });
  return `$argon2id$v=19$m=${ARGON2_PADRAO.memoria},t=${ARGON2_PADRAO.passes},p=${ARGON2_PADRAO.paralelismo}$${b64(sal)}$${b64(h)}`;
}

export async function conferirSenhaMail(senha: string, hash: string): Promise<boolean> {
  const m = PHC.exec(hash);
  if (!m) return false;
  const esperado = Buffer.from(m[5] ?? '', 'base64');
  const obtido = await argon2()('argon2id', {
    message: senha,
    nonce: Buffer.from(m[4] ?? '', 'base64'),
    memory: Number(m[1]),
    passes: Number(m[2]),
    parallelism: Number(m[3]),
    tagLength: esperado.length,
  });
  return obtido.length === esperado.length && crypto.timingSafeEqual(obtido, esperado);
}

export function hashTokenSessaoMail(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}
