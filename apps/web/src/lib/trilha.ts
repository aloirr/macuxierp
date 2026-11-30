import { hrefAtivo, type ItemMenu } from './menu';

/** O que a trilha precisa de um grupo do menu (`GrupoVisual` do `agruparMenu` serve). */
export interface GrupoTrilha {
  nome: string;
  itens: readonly ItemMenu[];
}

/** Um nível da trilha: com `href` é link; sem `href` é a tela atual. */
export interface Migalha {
  rotulo: string;
  href?: string;
}

/** Tela que abre pela URL sem item de menu (detalhe e "novo"): o item de origem é o da lista a que ela pertence. */
export interface TelaForaDoMenu {
  /** Rota do descritor, com `:param` no detalhe (ex.: `/faturamento/notas/:id`). */
  rota: string;
  /** Título da página (ex.: "Nova nota"). */
  titulo: string;
  /** `href` do item de menu da página, no menu que o perfil vê. */
  origem: string;
}

/** Telas do shell que não são item de menu nem pertencem a um módulo: mostram só o nome. */
export const TELAS_AVULSAS: readonly { rota: string; titulo: string }[] = [
  { rota: '/perfil', titulo: 'Meu perfil' },
  { rota: '/senha', titulo: 'Alterar senha' },
];

/** "Conta" não vem dos módulos (o NavLateral monta à parte): é o grupo das Licenças. */
export const GRUPO_CONTA: GrupoTrilha = { nome: 'Conta', itens: [{ rotulo: 'Licenças', href: '/licencas' }] };

const semBarraFinal = (s: string) => (s.length > 1 ? s.replace(/\/+$/, '') : s);

/** Casa a rota do descritor (com `:param` de um segmento) com o caminho; a exata vence a com parâmetro (como `casarRota`). */
function casa(molde: string, caminho: string): boolean {
  if (molde === caminho) return true;
  if (!molde.includes(':')) return false;
  const m = molde.split('/');
  const c = caminho.split('/');
  return m.length === c.length && m.every((parte, i) => (parte.startsWith(':') ? Boolean(c[i]) : parte === c[i]));
}

/**
 * Trilha da tela atual (T-0149): "Empresa › Usuários e perfis". Cada nível é link, menos o último. O grupo leva ao 1º item dele.
 * Tela fora do menu: grupo › item da lista de origem (link) › título da página, só quando o título difere do rótulo do item.
 * Sem tela conhecida, devolve [] (o topo mostra só a data). `grupos` é o menu que o perfil vê (`agruparMenu`).
 */
export function montarTrilha(caminhoBruto: string, grupos: readonly GrupoTrilha[], fora: readonly TelaForaDoMenu[]): Migalha[] {
  const caminho = semBarraFinal(caminhoBruto.split('?')[0]?.split('#')[0] ?? caminhoBruto);
  if (caminho === '/') return [{ rotulo: 'Início' }];
  const avulsa = TELAS_AVULSAS.find((t) => t.rota === caminho);
  if (avulsa) return [{ rotulo: avulsa.titulo }];

  const todos = [...grupos, GRUPO_CONTA];
  const doItem = (href: string) => {
    for (const grupo of todos) {
      const item = grupo.itens.find((i) => i.href === href);
      if (item) return { grupo, item };
    }
    return undefined;
  };
  const nivelGrupo = (g: GrupoTrilha): Migalha => {
    const primeiro = g.itens[0];
    return primeiro ? { rotulo: g.nome, href: primeiro.href } : { rotulo: g.nome };
  };

  // Detalhe e "novo": a rota exata vence a com parâmetro.
  const tela = fora.find((t) => t.rota === caminho) ?? fora.find((t) => casa(t.rota, caminho));
  const origem = tela ? doItem(tela.origem) : undefined;
  if (tela && origem) {
    const { grupo, item } = origem;
    if (caminho === item.href || tela.titulo === item.rotulo) return [nivelGrupo(grupo), { rotulo: item.rotulo }];
    return [nivelGrupo(grupo), { rotulo: item.rotulo, href: item.href }, { rotulo: tela.titulo }];
  }

  const ativo = hrefAtivo(caminho, todos.flatMap((g) => g.itens.map((i) => i.href)));
  const achado = ativo ? doItem(ativo) : undefined;
  return achado ? [nivelGrupo(achado.grupo), { rotulo: achado.item.rotulo }] : [];
}
