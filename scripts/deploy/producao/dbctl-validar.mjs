/**
 * Validações de destino, proteção anti-SSRF/rota VPC, conferência de CA PEM (openssl x509),
 * hash canônico de parâmetros e sanitização sem segredos para o `macuxi-erp-dbctl` (ADR 0028, RN-BD-05, RN-BD-08, RN-BD-13).
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const PADRAO_IDENTIFICADOR_PG = /^[a-z_][a-z0-9_]{0,62}$/;
export const PADRAO_HOST = /^[A-Za-z0-9]([A-Za-z0-9.:-]{0,251}[A-Za-z0-9])?$/;
export const TAMANHO_MAXIMO_CA_PEM = 64 * 1024;
const INTERFACES_BLOQUEADAS = /^(lo|docker\d*|br-[a-f0-9]+|veth[a-z0-9-]+)$/i;

/** Sanitiza qualquer texto antes de gravar log ou retornar erro (Regra 9 / RN-BD-13). */
export function sanitizarSemSegredos(texto, segredos = []) {
  let limpo = String(texto ?? '')
    .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, 'postgresql://[oculto]')
    .replace(/PGPASSWORD=[^\s'"`]+/gi, 'PGPASSWORD=[oculto]')
    .replace(/MACUXI[A-Z0-9_]*(?:SENHA|SEGREDO|CHAVE|TOKEN|PEPPER)=[^\s'"`]+/gi, '[segredo-oculto]')
    .replace(/-----BEGIN[ \t]+[A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END[ \t]+[A-Z0-9 ]*PRIVATE KEY-----/gi, '[chave-privada-oculta]');
  for (const s of segredos) {
    if (typeof s === 'string' && s.length >= 3) {
      limpo = limpo.split(s).join('[oculto]');
    }
  }
  return limpo;
}

/** Validação estática de host (bloqueia localhost, 127/8, ::1, 0.0.0.0, 169.254/16, fe80::). */
export function validarHostEstatico(hostBruto) {
  if (typeof hostBruto !== 'string') throw new Error('Host inválido.');
  const host = hostBruto.trim();
  if (!host || !PADRAO_HOST.test(host) || host.includes('..')) {
    throw new Error('Host ou IP fora do formato permitido.');
  }
  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower === '::1' ||
    lower === '0:0:0:0:0:0:0:1' ||
    lower === '::' ||
    lower === '0.0.0.0' ||
    lower.startsWith('fe80:') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata'
  ) {
    throw new Error('Host local ou de metadados de nuvem recusado.');
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4) {
    const oct = ipv4.slice(1).map(Number);
    if (oct.some((n) => n < 0 || n > 255)) throw new Error('Endereço IPv4 inválido.');
    if (oct[0] === 127 || oct[0] === 0) throw new Error('Endereço loopback recusado.');
    if (oct[0] === 169 && oct[1] === 254) throw new Error('Endereço link-local / metadata recusado.');
  }
  return host;
}

/**
 * Conferência de rota de rede na VM (`ip -o route get <host>`): bloqueia saídas via `lo`, `docker*`, `br-*`, `veth*`.
 * Aceita `executar` injetado para testes determinísticos.
 */
export function conferirRotaHost(host, executar = execFileSync) {
  try {
    const saida = String(executar('ip', ['-o', 'route', 'get', host], { encoding: 'utf8', timeout: 3000 }));
    const m = /\bdev\s+(\S+)/.exec(saida);
    const dev = m?.[1] ?? 'desconhecida';
    if (INTERFACES_BLOQUEADAS.test(dev)) {
      throw new Error(`Rota para o host passa por interface proibida (${dev}).`);
    }
    return dev;
  } catch (err) {
    if (err instanceof Error && err.message.includes('interface proibida')) throw err;
    // Se `ip` não estiver disponível ou o host for FQDN que `ip route get` não aceita direto, devolve 'vpc' após validação estática.
    return 'vpc';
  }
}

/** Valida certificado CA PEM via formato + `openssl x509 -noout` (RN-BD-05). */
export function validarCaPem(caBruto, executar = execFileSync) {
  if (caBruto === undefined || caBruto === null) return '';
  if (typeof caBruto !== 'string') throw new Error('Certificado CA inválido.');
  const ca = caBruto.trim();
  if (ca.length === 0) return '';
  if (ca.length > TAMANHO_MAXIMO_CA_PEM) {
    throw new Error('Certificado CA excede o limite de 64 KiB.');
  }
  if (/BEGIN[ \t]+[A-Z0-9 ]*PRIVATE KEY/i.test(ca)) {
    throw new Error('Chave privada recusada no campo de certificado CA.');
  }
  if (!/-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(ca)) {
    throw new Error('Certificado CA PEM inválido (bloco CERTIFICATE ausente).');
  }
  try {
    executar('openssl', ['x509', '-noout'], { input: ca, encoding: 'utf8', timeout: 3000 });
  } catch {
    throw new Error('Certificado CA PEM inválido (rejeitado pelo openssl x509).');
  }
  return ca;
}

/** Valida e normaliza o objeto `destino` recebido pelo protocolo JSON fechado do `macuxi-erp-dbctl`. */
export function validarDestino(destino, { validarCa = true, executar = execFileSync } = {}) {
  if (!destino || typeof destino !== 'object') throw new Error('Parâmetros de destino ausentes.');
  const host = validarHostEstatico(destino.host);
  const porta = Number(destino.porta ?? 5432);
  if (!Number.isInteger(porta) || porta < 1024 || porta > 65535) {
    throw new Error('Porta inválida (permitido: 1024 a 65535).');
  }
  const banco = String(destino.banco ?? '').trim();
  if (!PADRAO_IDENTIFICADOR_PG.test(banco)) {
    throw new Error('Nome do banco fora do padrão PostgreSQL.');
  }
  const admin_usuario = String(destino.admin_usuario ?? '').trim();
  if (!PADRAO_IDENTIFICADOR_PG.test(admin_usuario)) {
    throw new Error('Usuário admin fora do padrão PostgreSQL.');
  }
  const admin_senha = typeof destino.admin_senha === 'string' ? destino.admin_senha : '';
  if (admin_senha.length < 1 || admin_senha.length > 256) {
    throw new Error('Senha admin obrigatória (até 256 caracteres).');
  }
  const volume_gib = Number(destino.volume_gib ?? 20);
  if (!Number.isInteger(volume_gib) || volume_gib < 5 || volume_gib > 65536) {
    throw new Error('Volume contratado inválido (permitido: 5 a 65536 GiB).');
  }
  const ca_pem = validarCa ? validarCaPem(destino.ca_pem, executar) : String(destino.ca_pem ?? '').trim();
  return { host, porta, banco, volume_gib, admin_usuario, admin_senha, ca_pem };
}

/** Hash SHA-256 canônico dos parâmetros de destino (vincula `testar` → `preparar`/`copiar` → `ativar`, RN-BD-08). */
export function hashParametrosDestino(destino) {
  const caSha = destino.ca_pem ? createHash('sha256').update(destino.ca_pem).digest('hex') : '';
  const canonico = JSON.stringify({
    host: destino.host,
    porta: destino.porta,
    banco: destino.banco,
    admin_usuario: destino.admin_usuario,
    volume_gib: destino.volume_gib,
    ca_sha256: caSha,
  });
  return createHash('sha256').update(canonico).digest('hex');
}
