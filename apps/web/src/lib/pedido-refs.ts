/**
 * Nomes e códigos que a API do pedido não traz (só ids): a tela os resolve por id nas listas do cadastros, uma consulta por tipo
 * (T-0158). Só no servidor (token do cookie). Falha que não é de sessão deixa o registro de fora e a tela mostra "—".
 */
import { ehFalhaDeSessao, getValidado } from '@/lib/api';
import { RespostaFonte } from '@/lib/descritor/fontes';
import { caminhosPorIds } from '@/lib/descritor/busca';

export type RegistroDoCadastro = Readonly<Record<string, unknown>>;

/** Registros do cadastros pelos `ids`, em blocos de até 100 (`?ids=`). */
export async function registrosPorIds(fonte: string, ids: Iterable<string>, acesso: string): Promise<Map<string, RegistroDoCadastro>> {
  const m = new Map<string, RegistroDoCadastro>();
  for (const caminho of caminhosPorIds(fonte, ids)) {
    try {
      for (const r of (await getValidado(caminho, RespostaFonte, acesso, 'fonte', true)).itens) m.set(r.id, r);
    } catch (e) {
      if (ehFalhaDeSessao(e)) throw e;
    }
  }
  return m;
}

const texto = (r: RegistroDoCadastro | undefined, k: string): string => (r && typeof r[k] === 'string' ? (r[k] as string) : '');

/** Nome da filial: nome ou razão social. */
export const nomeDaFilial = (r?: RegistroDoCadastro): string => texto(r, 'nome') || texto(r, 'razao_social');
/** Descrição da condição ("30/60/90"). */
export const nomeDaCondicao = (r?: RegistroDoCadastro): string => texto(r, 'descricao') || texto(r, 'codigo');
/** Nome da tabela de preço. */
export const nomeDaTabela = (r?: RegistroDoCadastro): string => texto(r, 'nome') || texto(r, 'descricao') || texto(r, 'codigo');
export const codigoDe = (r?: RegistroDoCadastro): string => texto(r, 'codigo');
export const nomeDoVendedor = (r?: RegistroDoCadastro): string => texto(r, 'nome');

/** Mapa id → texto, a partir dos registros e de quem extrai o texto; registro sem texto fica de fora. */
export function mapaDe(registros: ReadonlyMap<string, RegistroDoCadastro>, f: (r: RegistroDoCadastro) => string): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [id, r] of registros) {
    const t = f(r);
    if (t) o[id] = t;
  }
  return o;
}
