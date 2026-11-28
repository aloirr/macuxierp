import { formatarDataHora, FUSO_PADRAO, type SituacaoEquipe } from '@macuxierp/platform-sdk';

export { ROTULO_SITUACAO_EQUIPE, SITUACOES_EQUIPE, UsuarioEquipe } from '@macuxierp/platform-sdk';

/** Acesso da Config (v0.3.33, decisão 144 B): lista só leitura da equipe da Macuxi ERP; o contrato é do platform-sdk. */

/** Tom do selo por situação (o texto vai junto; estado nunca só por cor). */
export const TOM_SITUACAO_EQUIPE: Readonly<Record<SituacaoEquipe, string>> = {
  ativo: 'selo-ativo',
  troca_de_senha: 'selo-aviso',
  bloqueado: 'selo-erro',
  inativo: 'selo-inativo',
};

/** "28/11/2026 10:05" no fuso de Manaus; nulo (nunca entrou) vira "—". */
export const ultimoAcessoTexto = (iso: string | null): string => (iso === null ? '—' : formatarDataHora(iso, FUSO_PADRAO));
