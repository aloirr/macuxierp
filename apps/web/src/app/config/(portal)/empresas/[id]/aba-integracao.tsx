'use client';
import type { PortalEntradaLeitura, SituacaoCargasPlataforma } from '@macuxierp/platform-sdk';
import { useRouter } from 'next/navigation';
import { AbaDados } from './aba-dados';
import { EnviosRecentes } from './envios-recentes';
import { LigacaoEntrada } from './ligacao-entrada';

/**
 * Aba "Integrações" da ficha da empresa (T-0140, README §2.2): só "Sistema do cliente → ERP", na largura toda: a ficha da chave, os
 * cadastros recebidos e "Envios do sistema do cliente ao ERP", com o "Atualizar" na barra do bloco. O lado do FDV vive só em
 * Integrações > Macuxi FDV (`painel-fdv.tsx`).
 */
export function AbaIntegracao({ empresaId, fuso, entrada = null, cargas = null, podeCopiar = false }: { empresaId: string; fuso: string; podeCopiar?: boolean; entrada?: PortalEntradaLeitura | null; cargas?: SituacaoCargasPlataforma | null }) {
  const router = useRouter();
  return (
    <div className="integracoes">
      <LigacaoEntrada empresaId={empresaId} dados={entrada} fuso={fuso} podeCopiar={podeCopiar} corpo={<AbaDados empresaId={empresaId} dados={cargas} fuso={fuso} entrada={entrada} />} />
      <EnviosRecentes lotes={entrada?.lotes ?? []} fuso={fuso} barra={<button type="button" className="mx-botao-secundario" onClick={() => router.refresh()}>Atualizar</button>} />
    </div>
  );
}
