/**
 * Plugin `/v1/entrada` (e o legado `/entrada/v1`; T-0057 E2 e E3, ADR 0014 §1 e §3): monta as rotas que o módulo dono declara (`RotaEntrada`), com
 * a autenticação de máquina antes de tudo e, já na transação com o `app.tenant_id` (RLS), a empresa `ativo` (senão 403
 * `EMPRESA_INATIVA`) e a licença do módulo (regra 6). O JWT do BKO não vale aqui: a sessão de usuário é ignorada.
 */
import {
  CODIGO_EMPRESA_INATIVA_ENTRADA,
  ErroApi,
  MENSAGEM_EMPRESA_INATIVA_ENTRADA,
  moduloLicenciado,
  MODULO_ENTRADA,
  PREFIXOS_ENTRADA,
  TAMANHO_MAXIMO_MULTIPART,
  erros,
  type Banco,
  type ContextoEntrada,
  type FilaDeTrabalhos,
  type FonteLicencas,
  type Relogio,
  type RotaEntrada,
  truncarIpEntrada,
} from '@macuxierp/platform-sdk';
import type { FastifyInstance } from 'fastify';
import { enfileirarDoModulo, entradaDaChamada, responder } from '../execucao-rota';
import { ipDoCliente } from '../plataforma/ip-cliente';
import type { RepositorioAuth } from '../auth/portas';
import type { AutenticadorEntrada } from './autenticacao';

/** Teto do corpo do `POST /lotes` (5.000 registros do Hub). */
export const LIMITE_BYTES_LOTE_ENTRADA = TAMANHO_MAXIMO_MULTIPART;

export interface DependenciasEntrada {
  rotas: readonly RotaEntrada[];
  autenticador: AutenticadorEntrada;
}

export function montarEntrada(
  app: FastifyInstance,
  e: DependenciasEntrada,
  d: {
    banco: Banco;
    licencas: FonteLicencas;
    trabalhos: FilaDeTrabalhos;
    relogio: Relogio;
    segredoBff: string | null;
    repoAuth: Pick<RepositorioAuth, 'tenantPorId'>;
  },
): void {
  for (const rota of e.rotas) for (const prefixo of PREFIXOS_ENTRADA) {
    app.route({
      method: rota.metodo,
      url: `${prefixo}${rota.caminho}`,
      bodyLimit: LIMITE_BYTES_LOTE_ENTRADA,
      config: { entrada: true },
      handler: async (req, reply) => {
        req.log = reply.log = req.log.child({ modulo: MODULO_ENTRADA, entrada: true });
        const agora = d.relogio.agora();
        const ip = ipDoCliente(req, d.segredoBff);
        const conector = await e.autenticador.autenticar(req.headers, ip, agora.getTime());
        req.log = reply.log = req.log.child({ tenant_id: conector.tenant_id, credencial_id: conector.credencial_id });
        const resposta = await d.banco.comTenant(conector.tenant_id, async (tx) => {
          if ((await d.repoAuth.tenantPorId(tx, conector.tenant_id))?.situacao !== 'ativo') {
            throw new ErroApi(403, CODIGO_EMPRESA_INATIVA_ENTRADA, MENSAGEM_EMPRESA_INATIVA_ENTRADA);
          }
          if (!moduloLicenciado(await d.licencas.ler(tx, conector.tenant_id), MODULO_ENTRADA, agora)) throw erros.moduloInativo(MODULO_ENTRADA);
          // T-0166 (IN2): a última chamada aceita do conector, para o "Testar conexão" da entrada
          await e.autenticador.registrarUso(tx, conector, agora);
          const ctx: ContextoEntrada = {
            conector,
            ip_origem: truncarIpEntrada(ip),
            tx,
            request_id: req.id,
            agora,
            enfileirar: enfileirarDoModulo(MODULO_ENTRADA, d.trabalhos, tx, conector.tenant_id),
          };
          return rota.executar(ctx, entradaDaChamada(req, rota));
        });
        return responder(reply, resposta, false);
      },
    });
  }
}
