'use client';
import { ConfirmarComFrase } from '@/components/confirmar-com-frase';
import type { Resultado } from '@/lib/config/executar';

/** A frase do Revogar (padrão de confirmação destrutiva do ERP, a mesma forma do Zerar). */
export const FRASE_REVOGAR = 'REVOGAR';

/**
 * Janela "Revogar" de uma integração (T-0166): título, UMA frase do que acontece, o campo "Digite REVOGAR para confirmar" e o rodapé com
 * Cancelar à esquerda e Revogar (vermelho) à direita. Serve à entrada (sistema do cliente → ERP) e ao FDV; `revogar` é a ação do servidor.
 */
export function RevogarIntegracao({ titulo, texto, idEnvio, revogar, aoSucesso, aoFechar }: { titulo: string; texto: string; idEnvio: string; revogar: () => Promise<Resultado<null>>; aoSucesso: () => void; aoFechar: () => void }) {
  return (
    <ConfirmarComFrase titulo={titulo} frase={FRASE_REVOGAR} rotulo="Revogar" rotuloEnviando="Revogando…" idEnvio={idEnvio} enviar={() => revogar()} aoSucesso={aoSucesso} aoFechar={aoFechar}>
      <p className="sem-margem">{texto}</p>
    </ConfirmarComFrase>
  );
}
