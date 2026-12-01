/** Dublê da porta das contas do BKO (T-0165) para os testes do módulo: registra o que sairia por e-mail, sem senha em claro. */
import { createHash } from 'node:crypto';
import type { ContasBko, DependenciasCore } from './portas';

export interface ContasDeTeste {
  /** `deps.contas` e `deps.verificarSenha` prontos para o `criarPluginCore`. */
  deps: Pick<DependenciasCore, 'contas' | 'verificarSenha'>;
  /** O que a porta agendou (e-mail), na ordem: `modelo:para` e `aviso:para`. */
  envios: string[];
  /** Hashes devolvidos como temporária (nunca a senha em claro). */
  hashes: string[];
}

/** Senha que o `verificarSenha` do dublê aceita (o hash gravado no usuário de teste nunca confere). */
export const SENHA_DE_TESTE = 'Senha-do-ator-1';

/** HMAC fictício (hex de 32 caracteres, sem o e-mail dentro), como o real. */
export const hmacDeTeste = (email: string): string => createHash('sha256').update(`teste:${email.toLowerCase()}`).digest('hex').slice(0, 32);

export function contasDeTeste(): ContasDeTeste {
  const envios: string[] = [];
  const hashes: string[] = [];
  const porta: ContasBko = {
    async senhaTemporaria(p) {
      envios.push(`${p.modelo}:${p.para}`);
      const hash = `$argon2id$temporaria$${hashes.length + 1}`;
      hashes.push(hash);
      return { hash };
    },
    async hashDescartado() {
      return '$argon2id$descartado';
    },
    hmacEmail: (email) => hmacDeTeste(email),
    avisarEmailAlterado(para) {
      envios.push(`aviso:${para}`);
    },
  };
  return { deps: { contas: () => porta, verificarSenha: async (_hash, senha) => senha === SENHA_DE_TESTE }, envios, hashes };
}
