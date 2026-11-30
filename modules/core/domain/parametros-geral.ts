/**
 * Parâmetros › Geral (T-0152, ADR 0026), regras do core.
 *
 * RN-CORE-52: o fuso do tenant é um só, em `plataforma.tenant.fuso`; o administrador o edita em Parâmetros › Geral, vale
 * para todas as filiais e a API e o worker o leem na hora do uso. É IANA (`Área/Local`, ou `UTC`). O banco confere de novo
 * no catálogo do servidor (`plataforma.gravar_fuso`, 22023).
 */
export const MENSAGEM_FUSO_INVALIDO = 'Fuso horário inválido: use o nome IANA, por exemplo America/Manaus';

export type AvaliacaoFuso = { ok: true; fuso: string } | { ok: false; mensagem: string };

/** Mesmo formato que a `plataforma.gravar_fuso` aceita antes de olhar o catálogo (0100). */
const FORMATO_IANA = /^[A-Z][A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$/;

export function avaliarFusoDoTenant(fuso: string): AvaliacaoFuso {
  const invalido: AvaliacaoFuso = { ok: false, mensagem: MENSAGEM_FUSO_INVALIDO };
  if (fuso.length > 60 || !(fuso === 'UTC' || FORMATO_IANA.test(fuso))) return invalido;
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: fuso });
  } catch {
    return invalido;
  }
  return { ok: true, fuso };
}
