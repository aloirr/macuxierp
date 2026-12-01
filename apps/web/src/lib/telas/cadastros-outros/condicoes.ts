/**
 * Condições de pagamento no BKO (T-0123, v0.3.32, lote B): lista, novo e edição. A tela "Equipe e carteira" saiu na T-0151 (ADR 0025): vendedor é usuário e a carteira vive no usuário.
 * Nenhuma regra de negócio aqui: campos, validação (RN-CAD-15, D7) e corpo do POST e do PATCH vêm de `@macuxierp/cadastros/web`; a API revalida
 * (regra 6). As parcelas da condição entram num campo só ("30/60/90"), que vira a lista de parcelas do módulo.
 */
import {
  API_CONDICOES, CAMPOS_CONDICAO, ROTA_CONDICOES, camposDaCondicao, corpoAlterarCondicao, corpoCriarCondicao, formularioDoPrazo, paginaCondicoes, validarCondicao,
  type CampoEdicao, type Modo,
} from '@macuxierp/cadastros/web';
import type { Perfil } from '@macuxierp/platform-sdk';
import { tituloExcluir } from '../../descritor/cadastro';
import { formularios, listaDe } from '../cadastros';

export const ROTA_CONDICAO_NOVA = `${ROTA_CONDICOES}/novo`;
export const ROTA_CONDICAO = `${ROTA_CONDICOES}/:id`;
export { ROTA_CONDICOES };

type Valores = Readonly<Record<string, string>>;

// ---- Condições de pagamento ----

const PARCELAS = { nome: 'parcelas', rotulo: 'Dias das parcelas', tipo: 'texto', obrigatorio: true, colunas: 2, marcador: '30/60/90' } as CampoEdicao;
/** Campos do módulo na grade de 12 colunas, com as parcelas num campo só depois da forma. */
const larguras: Readonly<Record<string, CampoEdicao['colunas']>> = { codigo: 2, descricao: 3, forma_tpag: 2, prazo_medio_dias: 2, ajuste_pct: 1 };
const camposCondicao = (perfil: Perfil, modo: Modo): CampoEdicao[] =>
  camposDaCondicao(perfil, modo).flatMap((c) => {
    // ENXUTO: a dica do módulo ("Vazio = calculado…") vira marcador dentro do campo, não texto embaixo.
    const { ajuda: _ajuda, ...base } = c;
    const campo = { ...base, ...(larguras[c.nome] ? { colunas: larguras[c.nome] } : {}), ...(c.nome === 'prazo_medio_dias' ? { marcador: 'Automático' } : {}), ...(c.nome === 'ajuste_pct' ? { rotulo: 'Financ. (%)' } : {}) } as CampoEdicao;
    return c.nome === 'forma_tpag' ? [campo, PARCELAS] : [campo];
  });

/** Texto "30/60/90" (ou separado por vírgula, ponto e vírgula ou espaço) nas parcelas do formulário do módulo. */
export const parcelasDoTexto = (t: string | undefined): string[] => (t ?? '').split(/[/,;\s]+/).filter((x) => x !== '');
const formularioDe = (v: Valores) => ({
  codigo: v.codigo ?? '', descricao: v.descricao ?? '', forma_tpag: v.forma_tpag ?? '', parcelas: parcelasDoTexto(v.parcelas),
  prazo_medio_dias: v.prazo_medio_dias ?? '', prazo_medio_sugerido: '', ajuste_pct: v.ajuste_pct ?? '',
});

const CONDICAO = formularios({
  api: API_CONDICOES, voltar: ROTA_CONDICOES, salvar: 'Salvar condição', campos: camposCondicao,
  validar: (v) => {
    const { prazos_dias, ...resto } = validarCondicao(formularioDe(v));
    return { ...resto, ...(prazos_dias ? { parcelas: prazos_dias } : {}) } as Valores;
  },
  criar: (v) => corpoCriarCondicao(formularioDe(v)),
  abrir: (c) => {
    const x = paginaCondicoes.item.parse(c);
    const f = formularioDoPrazo(x);
    return { valores: { codigo: f.codigo, descricao: f.descricao, forma_tpag: f.forma_tpag, parcelas: f.parcelas.join('/'), prazo_medio_dias: f.prazo_medio_dias, ajuste_pct: f.ajuste_pct ?? '' }, original: x };
  },
  patch: (v, original) => {
    const corpo = corpoAlterarCondicao(formularioDe(v), original).corpo;
    return corpo && Object.keys(corpo).length > 0 ? corpo : null;
  },
  copiaEmBranco: ['codigo'], // o código é único
  tamanho: 'grande', // os 6 campos numa linha de 12 colunas pedem a janela grande
  alinharBase: true, // rótulo de 2 linhas num campo de 1 coluna não empurra o input
});

export const LISTA_CONDICOES = listaDe(paginaCondicoes, {
  rotuloBusca: 'Código ou descrição', tipos: { inativo: 'status', prazo_medio_dias: 'numero', ajuste_pct_bp: 'numero' }, rota: ROTA_CONDICAO, rotuloLinha: 'Abrir condição', campoRotulo: 'descricao',
  novo: { rota: ROTA_CONDICAO_NOVA, rotulo: 'Nova condição', criar: 'cadastros.condicao_pagamento.editar' },
  cadastro: { api: API_CONDICOES, formularioNovo: CONDICAO.novo, janela: { nome: 'condição', salvo: 'Condição salva.' }, excluir: { titulo: tituloExcluir('a condição', 'descricao') } },
});
export const NOVA_CONDICAO = CONDICAO.novo;
export const EDITAR_CONDICAO = CONDICAO.editar;
export { CAMPOS_CONDICAO };
