'use server';
import { ROTA_LOGIN } from '@/lib/rota-login';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ROTA_ACESSO_INDISPONIVEL } from '@/lib/config/constantes';
import { COOKIE_CONFIG_WEB, opcoesConfig } from '@/lib/config/sessao';
import { entrarConfigPeloBko } from '@/lib/entrar-config';
import { rotaDoDestinoPlataforma } from '@/lib/plataforma-menu';
import { COOKIE_REFRESH } from '@/lib/sessao';
import { FALHA } from '@/lib/textos';
import { ROTA_SENHA } from '@/lib/troca-pendente';

export interface EstadoEntrarConfig { erro?: string }

/**
 * Plataforma no menu do BKO (C1, 45 A; T-0152): abre o portal `/plataforma` com a sessão do BKO; a API decide quem pode (o web só mostra o grupo).
 * O formulário manda só a chave do destino (`destino`), resolvida numa lista fechada (`DESTINOS_PLATAFORMA`): nada de URL vinda de parâmetro.
 */
export async function entrarConfigAction(_: EstadoEntrarConfig, dados?: FormData): Promise<EstadoEntrarConfig> {
  const destino = rotaDoDestinoPlataforma(dados?.get('destino'));
  const jar = await cookies();
  const r = await entrarConfigPeloBko(jar.get(COOKIE_REFRESH)?.value ?? '');
  if (r.tipo === 'ok') {
    jar.set(COOKIE_CONFIG_WEB, r.token, opcoesConfig(r.expira_em));
    redirect(destino);
  }
  if (r.tipo === 'sessao') redirect(ROTA_LOGIN);
  if (r.tipo === 'trocar_senha') redirect(ROTA_SENHA);
  if (r.tipo === 'sem_acesso') redirect(ROTA_ACESSO_INDISPONIVEL); // 403 SEM_ACESSO_CONFIG: a página "Acesso indisponível" da simulação
  return { erro: FALHA };
}
