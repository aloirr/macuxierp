// O operador concatena o SDK da revisão. Só os processos do ERP e do Mail
// manuseiam os valores claros. O host recebe cifras e resultados enumerados.
const dominio = 'macuxifdv.com.br';
const destino = 'https://mail.macuxifdv.com.br/webhook/resend';
const aad = 'macuxi-mail/config-resend@v1';
const { fase, api, svix, idEsperado } = parametros;
let chaveDoMail;
function exigir(valor, motivo) {
  if (!valor) throw new Error(motivo);
}
function abrir(campo, finalidade) {
  return decifrarCampo({
    tenantId: aad,
    chave: derivarSubchave(chaveDoMail, finalidade),
    cifrado: Buffer.from(campo, 'hex'),
  }).toString('utf8');
}
function proteger(claro, finalidade) {
  return cifrarCampo({ tenantId: aad, chave: derivarSubchave(chaveDoMail, finalidade), claro }).toString(
    'hex',
  );
}

async function consultar(url, opcoes = {}) {
  const r = await fetch(url, { ...opcoes, redirect: 'error', signal: AbortSignal.timeout(6500) });
  if (r.status === 401 || r.status === 403) throw new Error('acesso_recusado');
  if (r.status === 429) throw new Error('limite_resend');
  exigir(r.ok, 'indisponivel');
  return r.json();
}

// O Resend usa a própria API key no SMTP. Nunca testar uma senha genérica,
// chaves de outras contas ou uma credencial alternativa após uma recusa.
function obterChave() {
  if (api) return abrir(api, FINALIDADE_MAIL_RESEND_API_KEY);
  const e = process.env;
  exigir(
    (e.MACUXI_EMAIL_TRANSPORTE || 'smtp') === 'smtp' &&
      e.MACUXI_SMTP_HOST?.toLowerCase() === 'smtp.resend.com' &&
      e.MACUXI_SMTP_USUARIO === 'resend' &&
      /@macuxifdv\.com\.br>?$/i.test(e.MACUXI_SMTP_REMETENTE || ''),
    'origem_invalida',
  );
  return e.MACUXI_SMTP_SENHA;
}

function validarToken(token) {
  exigir(/^re_[A-Za-z0-9_-]{16,256}$/.test(token), 'origem_invalida');
}
function validarAssinatura(assinatura) {
  exigir(
    /^whsec_[A-Za-z0-9+/=_-]{22,256}$/.test(assinatura) &&
      Buffer.from(assinatura.slice(6), 'base64').length >= 16,
    'assinatura_invalida',
  );
}

async function provedor() {
  const token = obterChave();
  validarToken(token);
  // Roteiro sequencial dentro da cota padrão. Nenhum retry de mutação.
  let proxima = 0;
  async function requisitar(caminho, mudanca) {
    if (Date.now() < proxima) await new Promise((ok) => setTimeout(ok, proxima - Date.now()));
    proxima = Date.now() + 650;
    return consultar('https://api.resend.com/' + caminho, {
      method: mudanca ? 'PATCH' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: mudanca && JSON.stringify(mudanca),
    });
  }
  async function localizar(recurso, campo, esperado) {
    const lista = await requisitar(recurso);
    const alvos = lista.data?.filter((x) => x[campo] === esperado);
    exigir(lista.has_more === false && alvos?.length === 1, 'alvo_ambiguo');
    exigir(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(alvos[0].id), 'alvo_ambiguo');
    return alvos[0].id;
  }
  const idDominio = await localizar('domains', 'name', dominio);
  const d = await requisitar('domains/' + idDominio);
  exigir(
    d.id === idDominio &&
      d.name === dominio &&
      d.status === 'verified' &&
      d.capabilities?.receiving === 'enabled' &&
      d.capabilities?.sending === 'enabled',
    'dominio_pendente',
  );
  // MX de envio (send/feedback-smtp) não prova que o domínio recebe.
  const { default: dnsMail } = await import('node:dns/promises');
  const registros = await dnsMail.resolveMx(dominio);
  exigir(
    registros.length > 0 && registros.every((r) => /^receive-sae1\.forge\.rmta\.net\.?$/i.test(r.exchange)),
    'mx_pendente',
  );
  const id = await localizar('webhooks', 'endpoint', destino);
  exigir(!idEsperado || id === idEsperado, 'webhook_alterado');
  const caminho = 'webhooks/' + id;
  const detalhe = async () => {
    const h = await requisitar(caminho);
    exigir(
      h.id === id &&
        h.endpoint === destino &&
        ['disabled', 'enabled'].includes(h.status) &&
        Array.isArray(h.events) &&
        h.events.includes('email.received'),
      'webhook_incompativel',
    );
    validarAssinatura(h.signing_secret);
    if (svix)
      exigir(abrir(svix, FINALIDADE_MAIL_RESEND_WEBHOOK) === h.signing_secret, 'assinatura_divergente');
    return h;
  };
  const h = await detalhe();
  if (fase === 'preparar') {
    return {
      id,
      ativo: h.status === 'enabled',
      api: api || proteger(token, FINALIDADE_MAIL_RESEND_API_KEY),
      svix: svix || proteger(h.signing_secret, FINALIDADE_MAIL_RESEND_WEBHOOK),
    };
  }
  exigir(fase === 'habilitar' && api && svix && idEsperado === id, 'fase_invalida');
  if (h.status === 'disabled') {
    await requisitar(caminho, { status: 'enabled' });
    const apos = await detalhe();
    exigir(
      apos.status === 'enabled' &&
        JSON.stringify([...apos.events].sort()) === JSON.stringify([...h.events].sort()),
      'pendente',
    );
  }
  return { ativo: true };
}
async function executarMail() {
  chaveDoMail = chaveMailDoAmbiente(process.env);
  exigir(chaveDoMail, 'cofre_ausente');
  if (fase === 'conferir' || fase === 'prontidao') {
    validarToken(abrir(api, FINALIDADE_MAIL_RESEND_API_KEY));
    validarAssinatura(abrir(svix, FINALIDADE_MAIL_RESEND_WEBHOOK));
    if (fase === 'prontidao') {
      const r = await consultar('http://127.0.0.1:8200/api/mail/auth/esqueci/situacao');
      exigir(r.esqueci_disponivel === true, 'mail_indisponivel');
    }
    return { pronto: true };
  }
  return provedor();
}

try {
  console.log(JSON.stringify(await executarMail()));
} catch (erro) {
  const permitidos = [
    'acesso_recusado',
    'limite_resend',
    'origem_invalida',
    'assinatura_invalida',
    'alvo_ambiguo',
    'dominio_pendente',
    'mx_pendente',
    'webhook_alterado',
    'webhook_incompativel',
    'assinatura_divergente',
    'pendente',
    'cofre_ausente',
    'mail_indisponivel',
  ];
  console.log(JSON.stringify({ erro: permitidos.includes(erro?.message) ? erro.message : 'indisponivel' }));
}
