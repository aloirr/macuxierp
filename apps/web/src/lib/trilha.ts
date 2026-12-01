import { ativoDoMenu, type ItemMenu } from './menu';

/** O que a trilha precisa de um grupo do menu (`GrupoVisual` do `agruparMenu` serve). */
export interface GrupoTrilha {
  nome: string;
  itens: readonly ItemMenu[];
  /** Só na Plataforma: a mesma árvore do menu (`GrupoVisual.entradas`); o subgrupo (Equipe Macuxi) vira um nível da trilha, sem segunda lista. */
  entradas?: readonly { tipo: 'item' | 'sub'; rotulo: string; itens?: readonly ItemMenu[] }[];
}

/** Um nível da trilha: com `href` é link; sem `href` não é link (a tela atual, ou um nível que levaria à própria tela). */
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
 * Trilha da tela atual (T-0149): "Empresa › Usuários e perfis". Cada nível é link, menos o último e o que levaria à própria tela. O grupo leva ao 1º item dele
 * e sai quando tem o mesmo nome do item (/core/empresa é só "Empresa").
 * Tela fora do menu: grupo › item da lista de origem (link) › título da página, só quando o título difere do rótulo do item.
 * Sem tela conhecida, devolve [] (o topo mostra só a data). `grupos` é o menu que o perfil vê (`agruparMenu`).
 */
export function montarTrilha(caminhoBruto: string, grupos: readonly GrupoTrilha[], fora: readonly TelaForaDoMenu[]): Migalha[] {
  const caminho = semBarraFinal(caminhoBruto.split('?')[0]?.split('#')[0] ?? caminhoBruto);
  if (caminho === '/') return [{ rotulo: 'Início' }];
  const avulsa = TELAS_AVULSAS.find((t) => t.rota === caminho);
  if (avulsa) return [{ rotulo: avulsa.titulo }];

  const todos = grupos;
  const doItem = (href: string) => {
    for (const grupo of todos) {
      const item = grupo.itens.find((i) => i.href === href);
      if (item) return { grupo, item };
    }
    return undefined;
  };
  /** O nível do grupo (link para o 1º item), ou nenhum quando o nome do grupo é o rótulo do item da tela. */
  const nivelGrupo = (g: GrupoTrilha, item: ItemMenu): Migalha[] => {
    if (g.nome === item.rotulo) return [];
    const primeiro = g.itens[0];
    return [primeiro ? { rotulo: g.nome, href: primeiro.href } : { rotulo: g.nome }, ...nivelSub(g, item)];
  };
  /** Subgrupo do menu que contém o item (Plataforma › Equipe Macuxi › Usuários): link para o 1º item dele. */
  const nivelSub = (g: GrupoTrilha, item: ItemMenu): Migalha[] => {
    const sub = g.entradas?.find((e) => e.tipo === 'sub' && e.itens?.some((i) => i.href === item.href));
    const primeiro = sub?.itens?.[0];
    return sub && primeiro ? [{ rotulo: sub.rotulo, href: primeiro.href }] : [];
  };
  /** Nível que levaria à própria tela atual fica sem link (só o último é a página atual, `aria-current`). */
  const semLinkParaSi = (niveis: Migalha[]): Migalha[] => niveis.map((m) => (m.href !== undefined && semBarraFinal(m.href) === caminho ? { rotulo: m.rotulo } : m));

  // Tela que é item do menu (inclusive Auditoria, que o módulo registra sob "Usuários e perfis"): o item vence a lista de telas de fora.
  const exato = doItem(caminho);
  if (exato) return semLinkParaSi([...nivelGrupo(exato.grupo, exato.item), { rotulo: exato.item.rotulo }]);

  // Detalhe e "novo": a rota exata vence a com parâmetro.
  const tela = fora.find((t) => t.rota === caminho) ?? fora.find((t) => casa(t.rota, caminho));
  const origem = tela ? doItem(tela.origem) : undefined;
  if (tela && origem) {
    const { grupo, item } = origem;
    if (caminho === item.href || tela.titulo === item.rotulo) return semLinkParaSi([...nivelGrupo(grupo, item), { rotulo: item.rotulo }]);
    return semLinkParaSi([...nivelGrupo(grupo, item), { rotulo: item.rotulo, href: item.href }, { rotulo: tela.titulo }]);
  }

  const ativo = ativoDoMenu(caminho, todos.flatMap((g) => g.itens.map((i) => i.href)));
  const achado = ativo ? doItem(ativo) : undefined;
  return achado ? semLinkParaSi([...nivelGrupo(achado.grupo, achado.item), { rotulo: achado.item.rotulo }]) : [];
}
