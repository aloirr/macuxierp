'use client';
import type { IntegracaoFdvPlataforma, MonitorConectorFdv } from '@macuxierp/platform-sdk';
import { ResultadoAcao, useResultado } from '@macuxierp/ui';
import type { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { maisRecente, textoAtualizado } from '@/lib/config/operacao-fdv';
import { resultadoErro } from '@/lib/resultado-acao';
import { lerMonitorFdvAcao } from '@/lib/acoes-cliente';
import { SecaoEnvioFdv } from './envio-fdv';
import { EnviosSaida } from './envios-saida';
import { LigacaoSaida } from './ligacao-saida';

const ERRO_ATUALIZAR = 'Não foi possível atualizar. Tente de novo.';

/**
 * Integrações > Macuxi FDV > Integração (T-0140, README §2.3): a ligação "ERP → Macuxi FDV" da empresa escolhida (ficha,
 * cadastros enviados e a barra única) e "Envios ao Macuxi FDV", com o único "Atualizar" (relê o Monitor e a ficha). O conteúdo do
 * FDV mora só aqui; a aba da empresa ficou só com "Sistema do cliente → ERP".
 */
export function PainelFdv({ empresaId, dados, fuso, monitor: monitorInicial = null, ligacoes = null, podeCopiar = false }: { empresaId: string; podeCopiar?: boolean; dados: IntegracaoFdvPlataforma; fuso: string; monitor?: MonitorConectorFdv | null; ligacoes?: LigacoesResposta | null }) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [rAtualizar, kAtualizar, mostrarAtualizar, limparAtualizar] = useResultado();
  const [lido, setLido] = useState<MonitorConectorFdv | null>(null);
  const monitor = maisRecente(monitorInicial, lido);

  const atualizar = () =>
    iniciar(async () => {
      limparAtualizar();
      const r = await lerMonitorFdvAcao(empresaId);
      if (r.ok) setLido(r.valor);
      else mostrarAtualizar(resultadoErro(r.erro || ERRO_ATUALIZAR));
      router.refresh();
    });

  const barra = (
    <>
      <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={atualizar}>Atualizar</button>
      {monitor && <span className="apoio" data-testid="atualizado-as" aria-live="polite">{textoAtualizado(monitor.lido_em, fuso)}</span>}
    </>
  );
  return (
    <div className="integracoes">
      <LigacaoSaida podeCopiar={podeCopiar} empresaId={empresaId} dados={dados} monitor={monitor} fuso={fuso} lida={ligacoes?.saida ?? null} corpo={(b) => <SecaoEnvioFdv empresaId={empresaId} dados={dados} fuso={fuso} barra={b} />} />
      {ligacoes && <EnviosSaida saida={ligacoes.saida} fuso={fuso} barra={barra} retorno={<ResultadoAcao resultado={rAtualizar} chave={kAtualizar} />} />}
    </div>
  );
}
