// Uso pelo guardião no executor de nuvem. A chave e a chamada esperada devem vir
// do executor autenticado, fora dos argumentos que o agente controla.
import { verify } from 'node:crypto';

const REPOSITORIO = 'aloirr/macuxierp';
const SHA = /^[0-9a-f]{40}$/;
const identificador = (valor) => typeof valor === 'string' && valor.length > 0 && valor.trim() === valor;

/**
 * Verifica exclusivamente a origem de uma chamada de squash de PR comum.
 * Não lê credenciais, não classifica arquivos e não autoriza nem executa o merge.
 */
export function verificarProvaCodex({ prova, chamada, chaveDoEmissor, agora = Date.now() }) {
  try {
    if (chaveDoEmissor?.type !== 'public' || chaveDoEmissor.asymmetricKeyType !== 'ed25519') return false;
    if (typeof prova?.mensagem !== 'string' || Buffer.byteLength(prova.mensagem) > 8192 ||
        typeof prova.assinatura !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(prova.assinatura)) return false;
    if (!verify(null, Buffer.from(prova.mensagem, 'utf8'), chaveDoEmissor,
                Buffer.from(prova.assinatura, 'base64url'))) return false;

    const dados = JSON.parse(prova.mensagem);
    if (dados.tipo !== 'macuxi.codex.merge-comum.v1' || dados.papel !== 'alexandre' ||
        dados.sessao !== 'principal' || dados.conta !== 'aloirr' ||
        dados.repositorio !== REPOSITORIO || chamada.repositorio !== REPOSITORIO ||
        dados.base !== 'main' || chamada.base !== 'main' ||
        dados.metodo !== 'squash' || chamada.metodo !== 'squash') return false;
    if (!Number.isSafeInteger(dados.pr) || dados.pr < 1 || dados.pr !== chamada.pr ||
        typeof dados.sha !== 'string' || !SHA.test(dados.sha) || dados.sha !== chamada.sha) return false;

    for (const campo of ['session_id', 'turn_id', 'tool_use_id']) {
      if (!identificador(chamada[campo]) || dados[campo] !== chamada[campo]) return false;
    }
    return Number.isSafeInteger(agora) && Number.isSafeInteger(dados.emitidaEm) &&
      Number.isSafeInteger(dados.expiraEm) && dados.emitidaEm <= agora && agora < dados.expiraEm &&
      dados.expiraEm - dados.emitidaEm <= 120_000;
  } catch {
    return false;
  }
}
