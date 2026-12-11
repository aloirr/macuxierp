import { lerSituacaoEsqueci } from '@/lib/esqueci-api';
import { FormularioLogin } from './formulario';

/** Login único (T-0076), agora na raiz (v0.3.27): empresa e superadmin na mesma tela. O "Esqueci a senha" só existe se a API diz que o e-mail está configurado. */
export async function TelaLogin({ aviso }: { aviso?: string } = {}) {
  return (
    <main className="cartao-central cartao-login">
      <FormularioLogin esqueciDisponivel={await lerSituacaoEsqueci()} aviso={aviso} />
    </main>
  );
}
