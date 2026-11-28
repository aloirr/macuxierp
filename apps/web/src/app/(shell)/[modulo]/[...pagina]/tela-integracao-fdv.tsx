import { StatusIntegracaoFdvTenant, pode, type Perfil } from '@macuxierp/platform-sdk';
import { getValidado } from '@/lib/api';
import { falhaDaTela } from '@/lib/falha-tela';
import { montarVistaStatus } from '@/lib/integracao-fdv';
import { VistaIntegracaoFdv } from '@/components/integracao-fdv/vista';

/** Carrega o status (`GET /v1/integracao-fdv/status`, ADR 0013) e mostra só leitura. Erro da API vira mensagem fixa. */
export async function TelaIntegracaoFdv({ acesso, fuso, perfil }: { acesso: string; fuso: string; perfil: Perfil }) {
  try {
    const s = await getValidado('/v1/integracao-fdv/status', StatusIntegracaoFdvTenant, acesso, 'status', true);
    return <VistaIntegracaoFdv vista={montarVistaStatus(s, fuso)} podeVerLog={pode(perfil, 'integracao-fdv.ver')} fuso={fuso} />;
  } catch (e) {
    return falhaDaTela(e);
  }
}
