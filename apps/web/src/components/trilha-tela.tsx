'use client';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { comQueryGuardada, montarTrilha, queryDaLista, type GrupoTrilha, type TelaForaDoMenu } from '../lib/trilha';

const CHAVE = 'macuxi:trilha-listas';

/**
 * T-0149: onde a tela está, "Empresa › Usuários e perfis", com cada nível clicável para voltar. Cliente porque o layout não
 * renderiza de novo na navegação. Só o último nível é a tela atual (`aria-current="page"`); nível sem `href` não é link.
 */
export function TrilhaTela({ grupos, fora }: { grupos: readonly GrupoTrilha[]; fora: readonly TelaForaDoMenu[] }) {
  const caminho = usePathname();
  const busca = useSearchParams()?.toString() ?? '';
  const [guardadas, setGuardadas] = useState<Record<string, string>>({});
  // T-0159: o nível da lista volta com os filtros que ela tinha. A query de cada tela fica na sessão da aba (só caminho e filtros).
  useEffect(() => {
    try {
      const lido = JSON.parse(sessionStorage.getItem(CHAVE) ?? '{}') as Record<string, string>;
      const q = queryDaLista(busca);
      if (q) lido[caminho] = q;
      else delete lido[caminho];
      sessionStorage.setItem(CHAVE, JSON.stringify(lido));
      setGuardadas(lido);
    } catch { /* sem armazenamento: os links vão sem filtro */ }
  }, [caminho, busca]);
  const migalhas = comQueryGuardada(montarTrilha(caminho, grupos, fora), guardadas);
  if (migalhas.length === 0) return null;
  return (
    <nav className="trilha-tela" aria-label="Você está em">
      <ol>
        {migalhas.map((m, i) => (
          <li key={`${i}-${m.rotulo}`}>
            {i > 0 && <span className="separador" aria-hidden="true">›</span>}
            {m.href ? <Link href={m.href}>{m.rotulo}</Link> : <span aria-current={i === migalhas.length - 1 ? 'page' : undefined}>{m.rotulo}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}
