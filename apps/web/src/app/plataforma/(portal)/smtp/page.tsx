import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, lerStatusSmtp } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado, ConfigSemPermissao } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { TelaSmtpPlataforma } from './tela-smtp-plataforma';

export const metadata: Metadata = { title: 'E-mail (SMTP)' };

function Falha({ e }: { e: unknown }) {
  return (
    <>
      <h1>E-mail transacional (SMTP)</h1>
      <p className="erro" role="alert">
        Não foi possível carregar a configuração de E-mail (SMTP).
      </p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </>
  );
}

/**
 * Plataforma › E-mail (SMTP): exclusivo do Master (`superadmin`) ou permissão `plataforma.smtp.ver`.
 * Separado de `E-mail` (Macuxi Mail/Resend). Perfis sem permissão são redirecionados a Usuários (e a API devolve 403).
 */
export default async function SmtpPlataformaPagina() {
  const token = await exigirTokenConfig();
  let status: Awaited<ReturnType<typeof carregar>>;
  try {
    status = await carregar(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    if (e instanceof ConfigSemPermissao) redirect(ROTA_ACESSO);
    return <Falha e={e} />;
  }
  if (status === null) redirect(ROTA_ACESSO);
  return <TelaSmtpPlataforma statusInicial={status} />;
}

/** `null` = sem permissão de Master / `plataforma.smtp.ver`. */
async function carregar(token: string) {
  const eu = await euPlataforma(token);
  const permissoes: readonly string[] | undefined = eu.permissoes;
  const permitido = eu.superadmin.perfil === 'superadmin' || permissoes?.includes('plataforma.smtp.ver') === true;
  if (!permitido) return null;
  return lerStatusSmtp(token);
}
