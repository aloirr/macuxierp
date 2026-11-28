/** Estado e validação do formulário genérico (parte pura). A API sempre revalida (RN-CORE-02). */
import type { CampoFormulario, ErrosFormulario } from './tipos';

export function temErros(e: ErrosFormulario): boolean {
  return Object.keys(e).length > 0;
}

/** Mensagem do primeiro erro de um mapa campo -> texto (o diálogo mostra uma por vez). */
export function primeiroErro(e: ErrosFormulario): string {
  return Object.values(e)[0] ?? '';
}

/** Nomes dos campos que estão na tela agora: os ocultos por `mostrarSe` não contam (o erro deles não tem onde aparecer). */
export function nomesVisiveis(campos: readonly Pick<CampoFormulario, 'nome' | 'mostrarSe'>[], valores: Readonly<Record<string, string>>): string[] {
  return campos.filter((c) => !c.mostrarSe || c.mostrarSe(valores)).map((c) => c.nome);
}

/**
 * Erros de campo que a API devolve para um nome que NÃO está no formulário (ex.: `cliente_ids` na transferência de carteira).
 * Sem campo embaixo do qual aparecer, a mensagem sobe ao topo do formulário; `itens` e `itens.N.campo` ficam com a grade de itens.
 */
export function errosForaDoFormulario(erros: ErrosFormulario, nomesDosCampos: readonly string[], temItens: boolean): string[] {
  return Object.entries(erros)
    .filter(([k]) => !nomesDosCampos.includes(k) && !(temItens && (k === 'itens' || k.startsWith('itens.'))))
    .map(([, m]) => m)
    .filter((m, i, todas) => m !== '' && todas.indexOf(m) === i);
}

/** Texto genérico da API para erro de validação (platform-sdk `validacao`): com erro órfão no topo, repeti-lo é redundância. */
const MENSAGEM_GENERICA = 'Dados inválidos';

/** Com órfãos no topo, só o "Dados inválidos" genérico sai do rodapé; mensagem geral específica (conflito, falha da tela) continua. */
export function resultadoSemDuplicar<R extends { texto: string } | null>(resultado: R, orfaos: readonly string[]): R | null {
  if (resultado && orfaos.length > 0 && resultado.texto.replace(/[.\s]+$/, '') === MENSAGEM_GENERICA) return null;
  return resultado;
}
