'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { montarTrilha, type GrupoTrilha, type TelaForaDoMenu } from '../lib/trilha';

/**
 * T-0149: onde a tela está, "Empresa › Usuários e perfis", com cada nível clicável para voltar. Cliente porque o layout não
 * renderiza de novo na navegação. Só o último nível é a tela atual (`aria-current="page"`); nível sem `href` não é link.
 */
export function TrilhaTela({ grupos, fora }: { grupos: readonly GrupoTrilha[]; fora: readonly TelaForaDoMenu[] }) {
  const migalhas = montarTrilha(usePathname(), grupos, fora);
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
