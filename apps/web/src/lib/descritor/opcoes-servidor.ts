/** Leitura das opções no servidor (T-0150): a lista curta para o seletor e, por id, só o que as linhas da tela usam. Só no servidor (token do cookie). */
import type { Perfil } from '@macuxierp/platform-sdk';
import { ehFalhaDeSessao, getValidado } from '@/lib/api';
import { ordenarPorRotulo } from '../ordem';
import { RespostaFonte, type PartesDoRegistro, caminhoDaFonte, opcoesDaResposta, urlDaFonte, type Opcao } from './fontes';
import { caminhosPorIds, idsFaltantes, opcoesDoMapa, type RotulosPorId } from './busca';

/** Primeiras opções da fonte (até 200) para o seletor fechado; falha da fonte (que não é de sessão) deixa o seletor vazio e a tela abre. */
export async function opcoesDaFonte(fonte: string, acesso: string, perfil: Perfil): Promise<readonly Opcao[]> {
  try {
    return opcoesDaResposta(fonte, await getValidado(urlDaFonte(fonte), RespostaFonte, acesso, 'fonte', true), perfil);
  } catch (e) {
    if (ehFalhaDeSessao(e)) throw e;
    return [];
  }
}

/** Rótulos dos `ids` pedidos à API (`?ids=`), em blocos de até 100. Falha de sessão sobe; outra falha marca `falhou` e a tela não afirma "removido". */
export async function rotulosPorIds(fonte: string, ids: Iterable<string>, acesso: string, perfil: Perfil): Promise<RotulosPorId> {
  const rotulos = new Map<string, string>();
  const partes = new Map<string, PartesDoRegistro>();
  let falhou = false;
  for (const caminho of caminhosPorIds(caminhoDaFonte(fonte), ids)) {
    try {
      for (const o of opcoesDaResposta(fonte, await getValidado(caminho, RespostaFonte, acesso, 'fonte', true), perfil)) { rotulos.set(o.valor, o.rotulo); if (o.partes) partes.set(o.valor, o.partes); }
    } catch (e) {
      if (ehFalhaDeSessao(e)) throw e;
      falhou = true;
    }
  }
  return { rotulos, partes, falhou };
}

/** As opções de `base` mais as dos `usados` que ela não traz, por id (o valor gravado sempre tem rótulo); os que não existem mais ficam de fora e a tela mostra "removido". */
export async function completarComIds(fonte: string, base: readonly Opcao[], usados: Iterable<string>, acesso: string, perfil: Perfil): Promise<{ opcoes: readonly Opcao[]; falhou: boolean }> {
  if (fonte.includes('?')) return { opcoes: base, falhou: false }; // resumo de usuários do core (filtro Superior): sem consulta por id, a lista traz os superiores
  const faltam = idsFaltantes(usados, base);
  if (faltam.length === 0) return { opcoes: base, falhou: false };
  const { rotulos, partes, falhou } = await rotulosPorIds(fonte, faltam, acesso, perfil);
  return { opcoes: ordenarPorRotulo([...base, ...opcoesDoMapa(rotulos, partes)]), falhou };
}

/** Opções da lista curta mais as dos `usados` que ficaram de fora. */
export async function opcoesComUsados(fonte: string, usados: Iterable<string>, acesso: string, perfil: Perfil): Promise<{ opcoes: readonly Opcao[]; falhou: boolean }> {
  return completarComIds(fonte, await opcoesDaFonte(fonte, acesso, perfil), usados, acesso, perfil);
}
