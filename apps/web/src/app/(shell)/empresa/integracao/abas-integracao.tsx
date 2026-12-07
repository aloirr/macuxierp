'use client';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Abas } from '@macuxierp/ui';
import { ABAS_INTEGRACAO, ABA_PADRAO_INTEGRACAO, abaDaUrl, urlDaAba, type AbaIntegracao } from '@/lib/abas-integracao';

/**
 * Empresa › Integração unificada (T-0152 + Fase ERP-1D): API | Conector, com a aba na URL (`?aba=api|conector`).
 * - Para operador com `plataforma.integracoes`: aba `API` recebe o `PainelIntegracoesRest` completo (chaves REST v1, escopos, webhooks, DLQ, modal Endpoints e Guia PDF).
 * - Para usuário comum do BKO: aba `API` exibe orientação limpa e a aba `Conector` acompanha o status do Conector FDV.
 */
export function AbasIntegracao({
  rota,
  ativa,
  padrao,
  conector,
  api,
}: {
  rota: string;
  ativa: string | null | undefined;
  padrao?: AbaIntegracao;
  conector: ReactNode;
  api?: ReactNode;
}) {
  const router = useRouter();
  const selecionada = ativa ? abaDaUrl(ativa) : (padrao ?? ABA_PADRAO_INTEGRACAO);
  return (
    <Abas
      rotulo="Integração"
      ativa={selecionada}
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
