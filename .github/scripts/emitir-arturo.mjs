// Executado somente dentro do Mail com o SDK fixado. A única saída de sucesso
// é a chave restrita já cifrada para o receptor verificado da macuxi-bap.
import { constants, createPublicKey, publicEncrypt } from 'node:crypto';

const dominio = 'macuxifdv.com.br';
const nome = 'Arturo Web';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const formato = /^re_[A-Za-z0-9_-]{16,253}$/;
let etapa = 'receptor';

function exigir(condicao) {
  if (!condicao) throw new Error();
}

async function emitir() {
  const der = Buffer.from(parametros.receptor, 'base64url');
  const key = createPublicKey({ key: der, type: 'spki', format: 'der' });
  exigir(
    key.asymmetricKeyType === 'rsa' &&
      key.asymmetricKeyDetails.modulusLength === 4096 &&
      key.asymmetricKeyDetails.publicExponent === 65537n &&
      key.export({ type: 'spki', format: 'der' }).equals(der),
  );
  const selar = (bytes) =>
    publicEncrypt(
      {
        key,
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
        oaepLabel: Buffer.from('arturo-mail/v1/resend'),
      },
      bytes,
    );
  exigir(selar(Buffer.alloc(256)).length === 512);

  etapa = 'cofre';
  const mestra = chaveMailDoAmbiente(process.env);
  exigir(mestra);
  const credencial = decifrarCampo({
    tenantId: 'macuxi-mail/config-resend@v1',
    chave: derivarSubchave(mestra, FINALIDADE_MAIL_RESEND_API_KEY),
    cifrado: Buffer.from(parametros.api, 'hex'),
  }).toString('utf8');
  exigir(formato.test(credencial));
  let proxima = 0;
  async function consultar(caminho, criacao) {
    if (Date.now() < proxima) await new Promise((ok) => setTimeout(ok, proxima - Date.now()));
    proxima = Date.now() + 650;
    const r = await fetch('https://api.resend.com/' + caminho, {
      method: criacao ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + credencial, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(6500),
      body: criacao && JSON.stringify(criacao),
    });
    if (r.status === 401 || r.status === 403) etapa = 'permissao';
    if (r.status === 429) etapa = 'limite';
    exigir(r.ok);
    return r.json();
  }

  etapa = 'dominio';
  const lista = await consultar('domains');
  const alvos = lista.data.filter((item) => item.name === dominio);
  exigir(lista.has_more === false && alvos.length === 1 && uuid.test(alvos[0].id));
  const id = alvos[0].id;
  const atual = await consultar('domains/' + id);
  exigir(
    atual.id === id &&
      atual.name === dominio &&
      atual.status === 'verified' &&
      atual.capabilities?.sending === 'enabled',
  );

  etapa = 'inventario';
  const chaves = await consultar('api-keys');
  exigir(
    chaves.has_more === false &&
      Array.isArray(chaves.data) &&
      chaves.data.every((item) => typeof item.name === 'string'),
  );
  etapa = 'existente';
  exigir(!chaves.data.some((item) => /arturo/i.test(item.name)));
  // Sem retry de POST, rotação automática ou substituição após resultado incerto.
  etapa = 'emissao_incerta';
  const nova = await consultar('api-keys', {
    name: nome,
    permission: 'sending_access',
    domain_id: id,
  });
  exigir(
    uuid.test(nova.id) &&
      !chaves.data.some((item) => item.id === nova.id) &&
      typeof nova.token === 'string' &&
      formato.test(nova.token) &&
      nova.token !== credencial &&
      (nova.permission === undefined || nova.permission === 'sending_access') &&
      (nova.domain_id === undefined || nova.domain_id === id),
  );
  return { selada: selar(Buffer.from(nova.token)).toString('base64url') };
}

try {
  console.log(JSON.stringify(await emitir()));
} catch {
  console.log(JSON.stringify({ erro: etapa }));
}
