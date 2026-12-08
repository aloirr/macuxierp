import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pode } from '@macuxierp/platform-sdk';
import { TelaCarteira } from '@/components/parametros/tela-carteira';
import { TEXTOS_CARTEIRA } from '@/lib/carteira';
import { contexto } from '@/lib/sessao';
import { UUID_COMPLETO } from '@/lib/uuid';

export const metadata: Metadata = { title: TEXTOS_CARTEIRA.titulo };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Parâmetros › Carteira (T-0152, PR 10b; ERP-UI-07): ver e mexer na carteira de qualquer vendedor da sua visão (RN-CAD-21, RN-CORE-47). Rota própria ao lado de
 * `/parametros/[secao]` (a mais específica vale) porque a carteira é ferramenta, não parâmetro gravado: não há Descartar · Salvar, cada ação grava pela API
 * da T-0151. Sem a licença do cadastros ou sem `cadastros.ver`: 404. Sem `cadastros.carteira.transferir` a tela só mostra (sem caixa, sem Ações ▾ de carteira e sem barra).
 * O escopo da equipe (gerente, supervisor, vendedor) é da API: o 403 aparece na tela, nada é filtrado aqui.
 */
export default async function Carteira({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const { eu } = await contexto();
  const perfil = eu.usuario.perfil;
  if (!eu.modulos.some((m) => m.id === 'cadastros') || !pode(perfil, 'cadastros.ver')) notFound();
  const sp = searchParams ? await searchParams : {};
  const editarBruto = (um(sp.editar) ?? '').trim();
  const podeEditar = pode(perfil, 'cadastros.cliente.editar');
  const editarInicialId = podeEditar && UUID_COMPLETO.test(editarBruto) ? editarBruto : null;
  return (
    <>
      <h1>{TEXTOS_CARTEIRA.titulo}</h1>
      <TelaCarteira
        podeMexer={pode(perfil, 'cadastros.carteira.transferir')}
        podeEditar={podeEditar}
        fuso={eu.empresa.fuso}
        perfil={perfil}
        editarInicialId={editarInicialId}
      />
    </>
  );
}
