'use client';
import { MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type ColunaTabela } from '@macuxierp/ui';
import { ROTULO_PERFIL_PLATAFORMA, type PerfilPlataformaMatriz } from '@macuxierp/platform-sdk';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { DESCRICAO_PERFIL } from '@/lib/config/perfis';
import { rotaPerfilEditar } from '@/lib/config/menu-config';
import { resultadoSucesso } from '@/lib/resultado-acao';

type Linha = { perfil: 'superadmin' | PerfilPlataformaMatriz['perfil']; quantos: number };

/**
 * Plataforma > Perfis (T-0165, simulação "T65 aprovado"): Nome, descrição e quantos usuários; o Master é "Somente leitura" (tudo, sempre) e os
 * outros dois têm "Editar", que abre a janela da matriz. Sem "+ Novo": os três perfis são fixos (RN-CORE-53).
 */
export function ListaPerfis({ perfis, quantos, aviso = null }: { perfis: PerfilPlataformaMatriz[]; quantos: Record<string, number>; aviso?: string | null }) {
  const router = useRouter();
  const [resultado, chave, mostrar] = useResultado();
  useEffect(() => { if (aviso) mostrar(resultadoSucesso(aviso)); }, [aviso, mostrar]);
  const linhas: Linha[] = [{ perfil: 'superadmin', quantos: quantos.superadmin ?? 0 }, ...perfis.map((p) => ({ perfil: p.perfil, quantos: quantos[p.perfil] ?? 0 }))];
  const colunas: ColunaTabela<Linha>[] = [
    { id: 'nome', titulo: 'Nome', celula: (l) => <>{ROTULO_PERFIL_PLATAFORMA[l.perfil]}<small className="equipe-sub">{DESCRICAO_PERFIL[l.perfil]}</small></> },
    { id: 'descricao', titulo: 'Descrição', celula: (l) => DESCRICAO_PERFIL[l.perfil] },
    { id: 'usuarios', titulo: 'Usuários', celula: (l) => l.quantos },
    {
      id: 'acoes',
      titulo: 'Ações', // só para o leitor de tela (.cabeca-acoes-so-leitor)
      celula: (l) => l.perfil === 'superadmin'
        ? <span className="leitura">Somente leitura</span>
        : <MenuAcoes
            rotuloLinha={ROTULO_PERFIL_PLATAFORMA[l.perfil]}
            principal={{ rotulo: 'Editar', aoAcionar: () => router.push(rotaPerfilEditar(l.perfil)) }}
            acoes={[]}
          />,
    },
  ];
  return (
    <>
      <div className="titulo-lista">
        <h1>Perfis</h1>
      </div>
      <ResultadoAcao resultado={resultado} chave={chave} />
      <div className="cartao-tabela">
        <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor cabeca-acoes-so-leitor tabela-perfis acoes-direita">
          <TabelaDensa colunas={colunas} linhas={linhas} chaveLinha={(l) => l.perfil} textoVazio="Nenhum perfil." legenda="Perfis da plataforma" />
        </div>
      </div>
    </>
  );
}
