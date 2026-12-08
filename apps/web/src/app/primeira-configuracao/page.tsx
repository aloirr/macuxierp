import { AssinaturaErp } from '@macuxierp/ui/marca';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { consultarEstadoSetup, lerTokenSetup } from '@/lib/setup/api';
import { AvisoManutencaoBanco, TelaPrimeiraConfiguracao } from './tela-primeira-configuracao';

export const metadata: Metadata = { title: 'Primeira configuração' };
export const dynamic = 'force-dynamic';

/**
 * Rota pública `/primeira-configuracao` — ativa apenas enquanto `GET /v1/setup/estado` devolver `modo === 'primeira_configuracao'`.
 * - `operacao`: redireciona imediatamente para `/` (login padrão) — nunca exibe o assistente.
 * - `manutencao_banco`: exibe aviso limpo de manutenção do banco sem reabrir o assistente.
 */
export default async function PrimeiraConfiguracaoPagina() {
  const token = await lerTokenSetup();
  let estado;
  try {
    estado = await consultarEstadoSetup(token);
  } catch {
    return (
      <div className="setup-pagina">
        <div className="setup-shell">
          <header className="setup-barra-marca">
            <div className="setup-marca-esq">
              <AssinaturaErp variante="A" altura={24} fundo="azul-noite" />
              <span className="setup-marca-sep" aria-hidden="true">·</span>
              <span className="setup-marca-titulo">Primeira configuração</span>
            </div>
          </header>
          <main className="setup-corpo">
            <h1>Servidor temporariamente indisponível</h1>
            <div className="setup-diag setup-diag--erro" role="alert">
              <strong>Não foi possível consultar o estado de instalação.</strong>
              <span>Aguarde alguns segundos e recarregue esta página.</span>
            </div>
          </main>
          <div className="rodape-pagina setup-barra-botoes" role="region" aria-label="Ações da página">
            <a className="mx-botao" href="/primeira-configuracao">
              Tentar novamente
            </a>
            <a className="mx-botao-secundario" href="/">
              Ir para o login
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (estado.modo === 'operacao') {
    redirect('/');
  }
  if (estado.modo === 'manutencao_banco') {
    return <AvisoManutencaoBanco />;
  }
  return <TelaPrimeiraConfiguracao estadoInicial={estado} />;
}
