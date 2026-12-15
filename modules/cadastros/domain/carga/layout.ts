import { ENTIDADES_CARGA, ENTIDADES_IGNORADAS, type EntidadeCarga } from '../../contracts';
import { EXTERNAL_ID_MAX, LIMITE_CODIGO_FORMA_PAGAMENTO } from '@macuxierp/platform-sdk/hub-v1';
import { LIMITES_CATALOGO } from '../catalogo';

/**
 * Layout dos 8 arquivos da carga (T-0058: condições de pagamento e cliente com endereço são um arquivo cada) (docs/desenho/T-0026.md, seção 3; D1 e D2). `usadas` = colunas do kit lidas mais as
 * colunas do ERP (todas opcionais); `ignoradas` = colunas do kit sem destino no ERP (aviso, uma vez por arquivo).
 * Tamanhos máximos são os do contrato do ERP, em `LIMITES`: acima disso a linha é recusada, nunca cortada.
 */
export interface LayoutArquivo {
  obrigatorias: readonly string[];
  usadas: readonly string[];
  ignoradas: readonly string[];
}

const ign = (s: string) => s.split(' ');

/** RN-CAD-19: modelo CSV, leitor e adaptador do lote compartilham as mesmas posições. */
export const COLUNAS_REFERENCIAS = Array.from({ length: LIMITES_CATALOGO.referencias }, (_, i) => ({
  codigo: `referencia_${i + 1}`, marca_codigo: `marca_referencia_codigo_${i + 1}`, marca: `marca_referencia_${i + 1}`,
}));

export const LAYOUT: Readonly<Record<EntidadeCarga, LayoutArquivo>> = {
  filial: {
    obrigatorias: ign('external_id codigo nome cidade uf cnpj logradouro numero bairro cep'),
    usadas: ign('external_id nome ativo cidade uf cnpj logradouro numero complemento bairro cep crt ie municipio_ibge industrial_ipi regime_pis_cofins'),
    ignoradas: ign('codigo alterado_em telefone'),
  },
  vendedor: {
    obrigatorias: ign('external_id nome'),
    usadas: ign('external_id nome ativo filial_external_id codigo'),
    ignoradas: ign('alterado_em email telefone'),
  },
  catalogo_no: {
    obrigatorias: ign('external_id codigo nome'),
    usadas: ign('external_id codigo nome ativo pai_external_id ordem'),
    ignoradas: ign('alterado_em nivel'),
  },
  condicao_pagamento: {
    obrigatorias: ign('external_id codigo parcelas_dias prazo_medio_dias forma_codigo forma_nome'),
    usadas: ign('external_id codigo parcelas_dias prazo_medio_dias forma_codigo forma_nome ativo descricao forma_external_id forma_tpag'),
    ignoradas: ign('alterado_em percentual_ajuste ordem'),
  },
  produto: {
    obrigatorias: ign('external_id sku nome unidade'),
    usadas: [
      ...ign('external_id sku nome unidade ativo ean marca custo_cents desconto_maximo_pct ncm cest origem grupo_tributacao producao_propria marca_codigo aplicacao catalogo_no_external_id'),
      ...COLUNAS_REFERENCIAS.flatMap(({ codigo, marca_codigo, marca }) => [codigo, marca_codigo, marca]),
    ],
    ignoradas: ign(
      'alterado_em categoria embalagem_medida embalagem_quantidade preco_venda_cents',
    ),
  },
  produto_unidade: {
    obrigatorias: ign('external_id produto_external_id unidade fator'),
    usadas: ign('external_id produto_external_id unidade fator ativo ean'),
    ignoradas: ign('alterado_em padrao'),
  },
  preco: {
    obrigatorias: ign('external_id tabela_external_id tabela_nome vigencia_inicio produto_external_id preco_cents'),
    usadas: ign('external_id tabela_external_id tabela_nome vigencia_inicio produto_external_id preco_cents ativo vigencia_fim unidade filial_external_id'),
    ignoradas: ign('alterado_em'),
  },
  estoque: {
    obrigatorias: ign('external_id deposito_external_id produto_external_id saldo'),
    usadas: ign('external_id produto_external_id saldo filial_external_id'),
    ignoradas: ign('deposito_external_id alterado_em ativo deposito_nome'),
  },
  cliente: {
    obrigatorias: ign('external_id razao_social'),
    usadas: ign(
      'external_id razao_social ativo nome_fantasia documento vendedor_external_id endereco.logradouro endereco.numero endereco.complemento ' +
        'endereco.bairro endereco.cidade endereco.uf endereco.cep email limite_credito_cents inscricao_estadual tabela_preco_external_id ' +
        'filial_external_id ind_ie_dest endereco.municipio_ibge condicao_pagamento_external_id tipo_endereco seq prazo_medio_dias',
    ),
    ignoradas: ign('alterado_em latitude longitude telefone observacao bloqueado canal prazo_medio_max_dias formas_pagamento'),
  },
};

/** Tamanhos do contrato do ERP (limite da NF-e): excedeu, `CARGA_TAMANHO`. `external_id` e `*_external_id`: `EXTERNAL_ID_MAX` (ADR 0019). */
export const LIMITES = {
  id_externo: EXTERNAL_ID_MAX, texto60: 60, razao160: 160, codigo20: 20, codigo_forma: LIMITE_CODIGO_FORMA_PAGAMENTO, nome80: 80, marca80: 80, descricao120: 120, descricao200: 200, unidade6: 6, grupo30: 30,
} as const;

/** UF: 2 letras maiúsculas (a coluna é normalizada antes). */
export const PADRAO_UF = /^[A-Z]{2}$/;

/** Nome do arquivo de cada carga: `<entidade>.csv`, exceto a condição de pagamento (`condicoes_pagamento.csv`, T-0058). */
export const ARQUIVO_DA_ENTIDADE: Readonly<Partial<Record<EntidadeCarga, string>>> = { condicao_pagamento: 'condicoes_pagamento.csv' };
export const nomeArquivoCarga = (entidade: EntidadeCarga): string => ARQUIVO_DA_ENTIDADE[entidade] ?? `${entidade}.csv`;
/** O nome sem extensão que também vale para a entidade (`condicao_pagamento.csv` é aceito: é o que a tela do portal envia). */
const APELIDO_DO_ARQUIVO: Readonly<Record<string, EntidadeCarga>> = { condicoes_pagamento: 'condicao_pagamento' };

/** Aviso fixo dos arquivos que deixaram de ser carga (T-0058): ignorados, sem erro. */
export const AVISO_ARQUIVO_IGNORADO: Readonly<Partial<Record<(typeof ENTIDADES_IGNORADAS)[number], string>>> = {
  cliente_endereco: 'Os endereços agora vêm no cliente.csv',
  forma_pagamento: 'A forma de pagamento agora vem no condicoes_pagamento.csv',
  prazo_pagamento: 'O prazo de pagamento agora vem no condicoes_pagamento.csv',
};

export type ClasseArquivo =
  | { classe: 'carga'; entidade: EntidadeCarga }
  | { classe: 'ignorado'; entidade: (typeof ENTIDADES_IGNORADAS)[number] }
  | { classe: 'recusado' };

/** D1: `<entidade>.csv`, sem diferença de maiúsculas; os do kit fora da v1 (e os 3 que deixaram de ser carga) são ignorados; outro nome é recusado. */
export function classificarArquivo(nome: string): ClasseArquivo {
  const m = /^([a-z_]+)\.csv$/i.exec(nome.trim());
  const base = m?.[1]?.toLowerCase();
  const entidade = (ENTIDADES_CARGA as readonly string[]).find((e) => e === base) ?? (base === undefined ? undefined : APELIDO_DO_ARQUIVO[base]);
  if (entidade) return { classe: 'carga', entidade: entidade as EntidadeCarga };
  const ignorada = (ENTIDADES_IGNORADAS as readonly string[]).find((e) => e === base);
  if (ignorada) return { classe: 'ignorado', entidade: ignorada as (typeof ENTIDADES_IGNORADAS)[number] };
  return { classe: 'recusado' };
}
