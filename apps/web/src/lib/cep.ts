export type FonteCep = 'viacep' | 'brasilapi';

export interface EnderecoCep {
  cep: string;
  logradouro: string;
  bairro: string;
  municipio: string;
  municipio_ibge: string | null;
  uf: string;
  fonte: FonteCep;
}

export type ResultadoConsultaCep =
  | { ok: true; endereco: EnderecoCep }
  | { ok: false; status: 400 | 401 | 404 | 503; erro: string };

export interface MapaCamposEndereco {
  logradouro?: string;
  bairro?: string;
  municipio_ibge?: string;
  uf?: string;
}

const TIMEOUT_PADRAO_MS = 5000;
const TEXTO_CEP_INVALIDO = 'Informe um CEP válido com 8 dígitos.';
const TEXTO_CEP_NAO_ENCONTRADO = 'CEP não encontrado.';
const TEXTO_SERVICO_INDISPONIVEL = 'Consulta de CEP indisponível no momento. Tente novamente.';

function textoLimpo(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function ibgeValido(v: unknown): string | null {
  const s = textoLimpo(v).replace(/\D/g, '');
  return /^\d{7}$/.test(s) ? s : null;
}

function ufValida(v: unknown): string {
  const s = textoLimpo(v).toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? s : '';
}

/** Extrai exatamente 8 dígitos numéricos de um CEP, ou retorna null se incompleto/inválido. */
export function normalizarCep(valor: string | null | undefined): string | null {
  const digitos = (valor ?? '').replace(/\D/g, '');
  return /^\d{8}$/.test(digitos) ? digitos : null;
}

/** Indica se o valor contém um CEP completo (8 dígitos). */
export function cepCompleto(valor: string | null | undefined): boolean {
  return normalizarCep(valor) !== null;
}

/** Interpreta o retorno JSON do ViaCEP (inclui `ibge` de 7 dígitos). */
export function parseViaCep(cep: string, corpo: unknown): EnderecoCep | null {
  if (!corpo || typeof corpo !== 'object') return null;
  const r = corpo as Record<string, unknown>;
  if (r.erro === true || r.erro === 'true') return null;
  const uf = ufValida(r.uf);
  const municipio = textoLimpo(r.localidade);
  const logradouro = textoLimpo(r.logradouro);
  if (!uf || (!municipio && !logradouro)) return null;
  return {
    cep,
    logradouro,
    bairro: textoLimpo(r.bairro),
    municipio,
    municipio_ibge: ibgeValido(r.ibge),
    uf,
    fonte: 'viacep',
  };
}

/** Interpreta o retorno JSON da BrasilAPI v2 (fallback quando ViaCEP falha ou não encontra). */
export function parseBrasilApi(cep: string, corpo: unknown): EnderecoCep | null {
  if (!corpo || typeof corpo !== 'object') return null;
  const r = corpo as Record<string, unknown>;
  const uf = ufValida(r.state);
  const municipio = textoLimpo(r.city);
  const logradouro = textoLimpo(r.street);
  if (!uf || (!municipio && !logradouro)) return null;
  return {
    cep,
    logradouro,
    bairro: textoLimpo(r.neighborhood),
    municipio,
    municipio_ibge: ibgeValido(r.ibge),
    uf,
    fonte: 'brasilapi',
  };
}

/**
 * Consulta um CEP no servidor: tenta ViaCEP primeiro (retorna `municipio_ibge` de 7 dígitos) e faz
 * fallback para BrasilAPI v2, ambos com timeout de 5 segundos.
 */
export async function consultarCep(
  cepBruto: string | null | undefined,
  opcoes: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ResultadoConsultaCep> {
  const cep = normalizarCep(cepBruto);
  if (!cep) return { ok: false, status: 400, erro: TEXTO_CEP_INVALIDO };

  const f = opcoes.fetchImpl ?? fetch;
  const timeoutMs = opcoes.timeoutMs ?? TIMEOUT_PADRAO_MS;
  let viaCepNaoEncontrado = false;

  try {
    const resp = await f(`https://viacep.com.br/ws/${cep}/json/`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (resp.ok) {
      const corpo: unknown = await resp.json();
      const parsed = parseViaCep(cep, corpo);
      if (parsed) return { ok: true, endereco: parsed };
      const r = corpo && typeof corpo === 'object' ? (corpo as Record<string, unknown>) : null;
      if (r && (r.erro === true || r.erro === 'true')) viaCepNaoEncontrado = true;
    } else if (resp.status === 404) {
      viaCepNaoEncontrado = true;
    }
  } catch {
    // Falha de rede ou timeout no ViaCEP: segue para fallback BrasilAPI v2.
  }

  try {
    const resp = await f(`https://brasilapi.com.br/api/cep/v2/${cep}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (resp.ok) {
      const corpo: unknown = await resp.json();
      const parsed = parseBrasilApi(cep, corpo);
      if (parsed) return { ok: true, endereco: parsed };
    } else if (resp.status === 404) {
      return { ok: false, status: 404, erro: TEXTO_CEP_NAO_ENCONTRADO };
    }
  } catch {
    // Falha de rede ou timeout na BrasilAPI v2.
  }

  if (viaCepNaoEncontrado) {
    return { ok: false, status: 404, erro: TEXTO_CEP_NAO_ENCONTRADO };
  }
  return { ok: false, status: 503, erro: TEXTO_SERVICO_INDISPONIVEL };
}

/**
 * Identifica os campos irmãos de endereço para um campo CEP (`cep` ou `end_cep`) presentes no formulário.
 * Retorna null quando o campo não é CEP ou não há nenhum campo irmão de endereço no formulário.
 */
export function camposEnderecoDoCep(
  nomeCampo: string,
  nomesDisponiveis: Iterable<string>,
): MapaCamposEndereco | null {
  if (nomeCampo !== 'cep' && nomeCampo !== 'end_cep') return null;
  const conjunto = nomesDisponiveis instanceof Set ? nomesDisponiveis : new Set(nomesDisponiveis);
  const prefixo = nomeCampo === 'end_cep' ? 'end_' : '';
  const mapa: MapaCamposEndereco = {};
  if (conjunto.has(`${prefixo}logradouro`)) mapa.logradouro = `${prefixo}logradouro`;
  if (conjunto.has(`${prefixo}bairro`)) mapa.bairro = `${prefixo}bairro`;
  if (conjunto.has(`${prefixo}municipio_ibge`)) mapa.municipio_ibge = `${prefixo}municipio_ibge`;
  if (conjunto.has(`${prefixo}uf`)) mapa.uf = `${prefixo}uf`;
  return Object.keys(mapa).length > 0 ? mapa : null;
}

/**
 * Aplica os dados de um endereço consultado por CEP sobre os valores atuais do formulário,
 * preenchendo apenas os campos existentes que vieram preenchidos da consulta.
 */
export function aplicarEnderecoNoFormulario<T extends Record<string, string>>(
  atual: T,
  mapa: MapaCamposEndereco,
  dados: EnderecoCep,
): { proximo: T; alterados: string[] } {
  const proximo: Record<string, string> = { ...atual };
  const alterados: string[] = [];
  const atribuir = (chave: string | undefined, valor: string | null) => {
    if (!chave || !valor) return;
    if (proximo[chave] !== valor) {
      proximo[chave] = valor;
      alterados.push(chave);
    }
  };
  atribuir(mapa.logradouro, dados.logradouro);
  atribuir(mapa.bairro, dados.bairro);
  atribuir(mapa.municipio_ibge, dados.municipio_ibge);
  atribuir(mapa.uf, dados.uf);
  return { proximo: proximo as T, alterados };
}

/** Mensagem discreta de sucesso exibida abaixo do campo CEP após o preenchimento. */
export function textoSucessoCep(dados: EnderecoCep): string {
  const local = dados.municipio && dados.uf ? `${dados.municipio}/${dados.uf}` : dados.uf;
  return local ? `Endereço preenchido (${local}).` : 'Endereço preenchido.';
}

/**
 * Chama `/api/cep?cep=...` a partir do navegador. No portal `/plataforma`, se o superadmin estiver
 * em sessão só-de-plataforma (cookie `mx_config` restrito ao path `/plataforma`) e `/api/cep` responder 401,
 * tenta automaticamente `/plataforma/api/cep?cep=...`.
 */
export async function buscarCepNoCliente(
  cepBruto: string,
  opcoes: { portal?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<ResultadoConsultaCep> {
  const cep = normalizarCep(cepBruto);
  if (!cep) return { ok: false, status: 400, erro: TEXTO_CEP_INVALIDO };

  const f = opcoes.fetchImpl ?? fetch;
  const chamar = (url: string) => f(url, { credentials: 'same-origin', cache: 'no-store' });

  try {
    let resp = await chamar(`/api/cep?cep=${encodeURIComponent(cep)}`);
    if (resp.status === 401 && opcoes.portal) {
      resp = await chamar(`/plataforma/api/cep?cep=${encodeURIComponent(cep)}`);
    }
    const corpo = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    if (resp.ok && corpo && typeof corpo.uf === 'string') {
      return {
        ok: true,
        endereco: {
          cep: textoLimpo(corpo.cep) || cep,
          logradouro: textoLimpo(corpo.logradouro),
          bairro: textoLimpo(corpo.bairro),
          municipio: textoLimpo(corpo.municipio),
          municipio_ibge: ibgeValido(corpo.municipio_ibge),
          uf: ufValida(corpo.uf),
          fonte: corpo.fonte === 'brasilapi' ? 'brasilapi' : 'viacep',
        },
      };
    }
    const erro =
      (corpo && typeof corpo.erro === 'string' && corpo.erro.trim()) ||
      (resp.status === 404
        ? TEXTO_CEP_NAO_ENCONTRADO
        : resp.status === 400
          ? TEXTO_CEP_INVALIDO
          : resp.status === 401
            ? 'Sessão expirada. Entre novamente para consultar CEP.'
            : TEXTO_SERVICO_INDISPONIVEL);
    const status = resp.status === 400 || resp.status === 401 || resp.status === 404 ? resp.status : 503;
    return { ok: false, status, erro };
  } catch {
    return { ok: false, status: 503, erro: TEXTO_SERVICO_INDISPONIVEL };
  }
}
