/**
 * T-0153: a API de produção (`subirApiE2e`, `tests/e2e/apoio-api.ts`) para o e2e `tests/e2e/sino-rodape.mjs`. Depois de subir,
 * o superadmin fictício publica pela própria API do portal (`POST /v1/plataforma/notificacoes`, RN-CORE-49) três comunicados
 * para a empresa do e2e, um de cada tipo (RN-CORE-48): o sino do administrador abre com 3 não lidas. Só dado fictício.
 * Uso: `bash tests/e2e/rodar-sino-rodape.sh`.
 */
import { randomUUID } from 'node:crypto';
import { CABECALHO_CSRF_CONFIG, COOKIE_CONFIG } from '../../packages/platform-sdk/src/index';
import { SENHA_SA } from '../apoio/portal-pg';
import { subirApiE2e } from './apoio-api';

const EMAIL_SA = 'sa-e2e-sino@exemplo.invalid';
const COMUNICADOS = [
  { tipo: 'lancamento', titulo: 'Lançamento fictício do app de entregas', texto: 'Texto fictício do lançamento.', link: null },
  { tipo: 'versao', titulo: 'Macuxi ERP v0.0.0 fictícia no ar', texto: 'Texto fictício da versão.', link: '/notificacoes' },
  { tipo: 'aviso', titulo: 'Aviso fictício de manutenção', texto: 'Texto fictício do aviso.', link: null },
] as const;

await subirApiE2e({
  slug: 'am9153',
  nome: 'Distribuidora Sino Fictícia Ltda',
  modulos: ['core', 'cadastros'],
  sa: { email: EMAIL_SA },
  adm: 'adm-e2e-sino@exemplo.invalid',
  versao: 'api-sino-rodape',
  porta: '3215',
  extra: async ({ tenant, url }) => {
    const login = await fetch(`${url}/v1/plataforma/auth/entrar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CABECALHO_CSRF_CONFIG]: '1' },
      body: JSON.stringify({ email: EMAIL_SA, senha: SENHA_SA }),
    });
    const cookie = login.headers
      .getSetCookie()
      .map((c) => c.split(';')[0]!)
      .find((c) => c.startsWith(`${COOKIE_CONFIG}=`));
    if (login.status !== 200 || !cookie) throw new Error(`login do superadmin do e2e: ${login.status}`);
    for (const c of COMUNICADOS) {
      const r = await fetch(`${url}/v1/plataforma/notificacoes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, [CABECALHO_CSRF_CONFIG]: '1', 'idempotency-key': randomUUID() },
        body: JSON.stringify({ ...c, publicacao_id: randomUUID(), tenant_id: tenant }),
      });
      if (r.status !== 201) throw new Error(`publicar comunicado do e2e: ${r.status}`);
    }
    return { notificacoes: { nao_lidas: COMUNICADOS.length, titulos: COMUNICADOS.map((c) => c.titulo) } };
  },
});
