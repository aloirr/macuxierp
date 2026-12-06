'use client';
import type { PortalEntradaLeitura, SituacaoCargasPlataforma } from '@macuxierp/platform-sdk';
import { BarraRodapeAtualizar } from '@/components/botao-atualizar';
import { AbaDados } from './aba-dados';
import { LigacaoEntrada } from './ligacao-entrada';

/**
 * Aba "Integrações" da ficha da empresa (T-0140, README §2.2): só "Sistema do cliente → ERP", no padrão da T-0145a (T-0161): o bloco
 * "Chave da API e status" e o bloco "Cadastros", uma coluna por campo e o histórico de cada cadastro no "Visualizar log" das Ações.
 * O lado do FDV vive só em Integrações > Macuxi FDV (`integracoes/bloco-saida.tsx`).
 */
export function AbaIntegracao({ empresaId, fuso, entrada = null, cargas = null }: { empresaId: string; fuso: string; entrada?: PortalEntradaLeitura | null; cargas?: SituacaoCargasPlataforma | null }) {
  return (
    <div className="integracoes">
      <LigacaoEntrada empresaId={empresaId} dados={entrada} fuso={fuso} />
      <AbaDados empresaId={empresaId} dados={cargas} fuso={fuso} entrada={entrada} />
      <BarraRodapeAtualizar />
    </div>
  );
}
