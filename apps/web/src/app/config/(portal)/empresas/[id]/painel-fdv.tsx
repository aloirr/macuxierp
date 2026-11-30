'use client';
import type { IntegracaoFdvPlataforma, MonitorConectorFdv, ResumoCadastrosFdv } from '@macuxierp/platform-sdk';
import { ResultadoAcao, useResultado } from '@macuxierp/ui';
import type { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { maisRecente, textoAtualizado } from '@/lib/config/operacao-fdv';
import { resultadoErro } from '@/lib/resultado-acao';
import { lerMonitorFdvAcao } from '@/lib/acoes-cliente';
import { SecaoEnvioFdv } from './envio-fdv';
import { LigacaoSaida } from './ligacao-saida';

const ERRO_ATUALIZAR = 'Não foi possível atualizar. Tente de novo.';

/**
 * Integrações > Macuxi FDV > Integração (T-0145a, RN-INF-14): dois blocos da empresa escolhida, "Chave da API e status" (a ficha e a
 * chave) e "Cadastros" (Registros por lote e uma tabela por cadastro), com o único "Atualizar" (relê o Monitor e os cadastros) na
 * barra do bloco Cadastros. O histórico de envios mora no "Visualizar log" de cada cadastro. O conteúdo do FDV mora só aqui; a aba
 * da empresa ficou só com "Sistema do cliente → ERP".
 */
export function PainelFdv({ empresaId, dados, fuso, monitor: monitorInicial = null, ligacoes = null, cadastros = null, podeCopiar = false }: { empresaId: string; dados: IntegracaoFdvPlataforma; fuso: string; monitor?: MonitorConectorFdv | null; ligacoes?: LigacoesResposta | null; /** Última carga, Situação e Linhas por cadastro (T-0145a); nulo = leitura indisponível. */ cadastros?: ResumoCadastrosFdv | null; /** T-0143: só a Administração vê "Copiar chave" (a API revalida o perfil). */ podeCopiar?: boolean }) {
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

  const lidoEm = monitor?.lido_em ?? cadastros?.lido_em ?? null;
  const botoes = (
    <>
      <button type="button" className="mx-botao-secundario" disabled={pendente} onClick={atualizar}>Atualizar</button>
      {lidoEm && <span className="apoio" data-testid="atualizado-as" aria-live="polite">{textoAtualizado(lidoEm, fuso)}</span>}
    </>
  );
  return (
    <div className="integracoes">
      <LigacaoSaida podeCopiar={podeCopiar} empresaId={empresaId} dados={dados} monitor={monitor} fuso={fuso} lida={ligacoes?.saida ?? null} />
      <SecaoEnvioFdv empresaId={empresaId} dados={dados} fuso={fuso} resumo={cadastros} botoes={botoes} retorno={<ResultadoAcao resultado={rAtualizar} chave={kAtualizar} />} />
    </div>
  );
}
