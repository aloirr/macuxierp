import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AssinaturaErp } from '@macuxierp/ui/marca';
import { euPlataforma, iniciarCadastroTotp } from '@/lib/config/api';
import { ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirTokenConfig, ROTA_ENCERRAR, ROTA_SENHA } from '@/lib/config/sessao';
import { FormularioSegundoFator } from './formulario';

export const metadata: Metadata = { title: 'Verificação em duas etapas' };

/**
 * T-0090 (ADR 0012 §7-A): tela única fora da casca do portal.
 * - `cadastrar_totp` (sem TOTP ativo): gera o segredo no servidor e mostra chave Base32 + URI `otpauth://` (sem e-mail) + ativação + 10 códigos de recuperação.
 * - `segundo_fator` (com TOTP ativo): pede código de 6 dígitos ou código de recuperação.
 */
export default async function PaginaSegundoFator() {
  const token = await exigirTokenConfig();
  let eu;
  try {
    eu = await euPlataforma(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    throw e;
  }
  if (eu.deve_trocar_senha) redirect(ROTA_SENHA);
  if (eu.totp_ativo && !eu.segundo_fator_pendente && eu.proximo_passo === undefined) redirect('/plataforma');

  const modo = eu.totp_ativo ? 'verificar' : 'cadastrar';
  const cadastroInicial =
    modo === 'cadastrar' ? await iniciarCadastroTotp(token).catch(() => null) : null;

  return (
    <main className="cartao-central cartao-plataforma">
      <div className="marca-login">
        <AssinaturaErp variante="C" fundo="perola" altura={100} />
      </div>
      <h1>{modo === 'cadastrar' ? 'Cadastrar autenticador' : 'Código de verificação'}</h1>
      <FormularioSegundoFator modo={modo} cadastroInicial={cadastroInicial} />
    </main>
  );
}
