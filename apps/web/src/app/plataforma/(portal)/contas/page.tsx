import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { lerPainelContasUnificadas } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado, ConfigSemPermissao } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { TelaContasUnificadas } from './tela-contas';

export const metadata: Metadata = { title: 'Contas' };

function Falha({ e }: { e: unknown }) {
  return (
    <>
      <h1>Contas</h1>
      <p className="erro" role="alert">
        Não foi possível carregar o painel unificado de contas.
      </p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/**
 * Plataforma › Contas (T-0238 — Paridade 1:1 ERP ↔ FDV):
 * Consolida contas de Macuxi ERP, Macuxi FDV e E-mail corporativo por empresa sem código da empresa.
 */
export default async function ContasPlataformaPagina() {
  const token = await exigirTokenConfig();
  let painel: Awaited<ReturnType<typeof lerPainelContasUnificadas>>;
  try {
    painel = await lerPainelContasUnificadas(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    if (e instanceof ConfigSemPermissao) redirect(ROTA_ACESSO);
    return <Falha e={e} />;
  }
  return <TelaContasUnificadas painelInicial={painel} />;
}
