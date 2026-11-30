import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig } from '@/lib/config/sessao';
import { FormularioEmpresa } from './formulario';

export const metadata: Metadata = { title: 'Criar empresa' };

export default async function NovaEmpresa() {
  const token = await exigirTokenConfig(); // guarda própria: o layout não é a única barreira (a API revalida)
  await exigirPermissaoConfig('plataforma.empresas', token);
  // A chave nasce no servidor, por visita: o reenvio do mesmo envio reusa a chave; a página nova gera outra.
  return (
    <>
      <h1>Criar empresa</h1>
      <FormularioEmpresa chaveInicial={randomUUID()} />
    </>
  );
}
