'use client';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Abas } from '@macuxierp/ui';
import { ABAS_INTEGRACAO, abaDaUrl, urlDaAba } from '@/lib/abas-integracao';

/**
 * Empresa > Integração (T-0152, SIM-MENU): API | Conector, com a aba na URL (`?aba=api|conector`, recarrega e compartilha).
 * Ponto de encaixe: o conteúdo de cada aba é da T-0145a (tela no padrão do monitor) e da T-0143 (chave da aba API). Até lá, o Conector
 * mostra o que a tela de integração do FDV mostra hoje e a API traz o aviso "em montagem", sem tela nova.
 */
export function AbasIntegracao({ rota, ativa, conector, api }: { rota: string; ativa: string | null | undefined; conector: ReactNode; api?: ReactNode }) {
  const router = useRouter();
  return (
    <Abas
      rotulo="Integração"
      ativa={abaDaUrl(ativa)}
      aoMudar={(id) => router.replace(urlDaAba(rota, id), { scroll: false })}
      abas={[
        { id: ABAS_INTEGRACAO[0].id, rotulo: ABAS_INTEGRACAO[0].rotulo, conteudo: api ?? <p className="faixa-aviso" role="status">Em montagem: o sistema do cliente falando com o ERP (chave e status por cadastro).</p> },
        { id: ABAS_INTEGRACAO[1].id, rotulo: ABAS_INTEGRACAO[1].rotulo, conteudo: conector },
      ]}
    />
  );
}
