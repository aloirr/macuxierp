/**
 * Ponto de entrada do contêiner isolado `macuxierp-mail` (ADR 0029).
 * Lê configuração exclusivamente de variáveis de ambiente (sem segredos em código).
 */
import { chaveMailDoAmbiente } from '@macuxierp/platform-sdk';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BancoMailPg } from './banco';
import { criarArmazenamentoMemoria, criarArmazenamentoS3 } from './s3';
import { criarServidorMail } from './servidor';

const porta = Number(process.env.MACUXIERP_MAIL_PORTA ?? 8200);
const host = process.env.MACUXIERP_HOST ?? '0.0.0.0';
const cookieSeguro = (process.env.MACUXIERP_COOKIE_SEGURO ?? '1') === '1';
const versao = process.env.MACUXIERP_VERSAO ?? 'dev';
const chaveMail = chaveMailDoAmbiente(process.env);

const s3Endpoint = (process.env.MACUXI_S3_ENDPOINT ?? '').trim();
const s3Bucket = (process.env.MACUXI_S3_BUCKET ?? '').trim();
const s3Chave = (process.env.MACUXI_S3_CHAVE_ID ?? '').trim();
const s3Segredo = (process.env.MACUXI_S3_SEGREDO ?? '').trim();
const s3Regiao = (process.env.MACUXI_S3_REGIAO ?? 'us-east-1').trim();

const armazenamento =
  s3Endpoint && s3Bucket && s3Chave && s3Segredo
    ? criarArmazenamentoS3({
        endpoint: s3Endpoint,
        bucket: s3Bucket,
        regiao: s3Regiao,
        chaveId: s3Chave,
        segredo: s3Segredo,
      })
    : criarArmazenamentoMemoria();

const banco = new BancoMailPg();
const publicDir =
  process.env.MACUXIERP_MAIL_PUBLIC_DIR ??
  join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

const app = criarServidorMail({
  banco,
  chaveMail,
  armazenamento,
  cookieSeguro,
  versao,
  publicDir,
  logger: true,
});

const encerrar = async () => {
  await app.close();
  await banco.fechar();
  process.exit(0);
};
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);

await app.listen({ host, port: porta });
