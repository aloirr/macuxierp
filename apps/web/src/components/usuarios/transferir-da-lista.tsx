'use client';
/**
 * "Transferir carteira" do Ações ▾ da lista de usuários (T-0151, RN-CAD-21): a janela média abre sobre a lista por `?transferir=<id>`; fechar volta à lista
 * e concluir atualiza a lista e avisa ("Carteira transferida."), como o "Usuário salvo.". Usa o componente reutilizável da carteira.
 */
import { useRouter } from 'next/navigation';
import { EVENTO_CADASTRO_SALVO } from '@/lib/descritor/janela';
import { resultadoSucesso } from '@/lib/resultado-acao';
import { JanelaTransferirCarteira } from '@/components/carteira/transferir-carteira';

export function TransferirDaLista({ usuarioId, nome, urlDaLista }: { usuarioId: string; nome: string; urlDaLista: string }) {
  const router = useRouter();
  const fechar = () => router.replace(urlDaLista, { scroll: false });
  return (
    <JanelaTransferirCarteira
      origemNome={nome}
      aoFechar={fechar}
      entrada={{
        usuarioOrigemId: usuarioId,
        aoConcluir: () => {
          router.refresh();
          window.dispatchEvent(new CustomEvent(EVENTO_CADASTRO_SALVO, { detail: resultadoSucesso('Carteira transferida.') }));
        },
      }}
    />
  );
}
