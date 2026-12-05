'use client';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Abas } from '@macuxierp/ui';
import { ABAS_INTEGRACAO, abaDaUrl, urlDaAba } from '@/lib/abas-integracao';

/**
 * Empresa > Integração (T-0152 / Onda 1): API | Conector, com a aba na URL (`?aba=api|conector`).
 * Sem placeholder "Em montagem": a gestão de credenciais da API REST fica no portal da Plataforma; no BKO o cliente
 * acompanha o status do Conector FDV e recebe orientação limpa sobre a API da empresa.
 */
export function AbasIntegracao({ rota, ativa, conector, api }: { rota: string; ativa: string | null | undefined; conector: ReactNode; api?: ReactNode }) {
  const router = useRouter();
  return (
    <Abas
      rotulo="Integração"
      ativa={abaDaUrl(ativa)}
      aoMudar={(id) => router.replace(urlDaAba(rota, id), { scroll: false })}
      abas={[
        {
          id: ABAS_INTEGRACAO[0].id,
          rotulo: ABAS_INTEGRACAO[0].rotulo,
          conteudo: api ?? (
            <section className="bloco" aria-labelledby="h-api-empresa">
              <h2 id="h-api-empresa">API da empresa</h2>
              <p className="apoio">As chaves de acesso e os webhooks da API REST são gerenciados pelo time da Macuxi. Para solicitar, rotacionar ou revogar credenciais, fale com a Macuxi.</p>
            </section>
          ),
        },
        { id: ABAS_INTEGRACAO[1].id, rotulo: ABAS_INTEGRACAO[1].rotulo, conteudo: conector },
      ]}
    />
  );
}
