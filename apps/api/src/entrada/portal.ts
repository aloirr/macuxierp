/**
 * Portal `/config` da `/entrada/v1` (T-0057 E3, ADR 0014 §4): ler, criar ou trocar e revogar a credencial do conector,
 * pelas `cadastros.portal_entrada_*` da 0071 (papel `macuxierp_config`; as funções conferem o superadmin, a empresa e a
 * licença e gravam a auditoria só com o `conector_id`).
 * - A chave (32 bytes aleatórios em base64url) nasce aqui e aparece só na resposta da criação e na do copiar; para
 *   autenticar, o banco tem só o HMAC-SHA256(pepper, chave) e o prefixo. Sem `Idempotency-Key`: a resposta guardada levaria a chave.
 * - Sem o pepper no servidor, criar ou trocar responde 503 (`INDISPONIVEL`); ler e revogar seguem.
 * - "Copiar chave" (ADR 0024, T-0143, RN-CORE-42, migração 0095): ao criar ou trocar, o banco recebe também a chave
 *   cifrada (AES-256-GCM, AAD = tenant em minúsculas) com a subchave `entrada.credencial.copia@v1` da `MACUXIERP_CHAVE_INTEGRACAO`;
 *   sem a chave mestra o cifrado vai nulo e a criação segue. O `POST .../copiar` declara `confirmarSenha` (senha no
 *   corpo, 401 → 403 → 400 → 429, `no-store`, ver `plataforma/confirmar-senha.ts`) e lê o cifrado só pela
 *   `cadastros.portal_entrada_credencial_copiar`, que confere superadmin, empresa e licença e audita sem o valor.
 * - T-0166 (simulação T66): nome editável (`portal_entrada_credencial_renomear`; criar com nome = definir e renomear na
 *   mesma transação), `nome` e `ultimo_uso_em` na leitura (IN2) e a janela Entidades e o Visualizar log por conector
 *   (`portal_entrada_entidades` e `portal_entrada_log`, 0114). O Ver erros do lote segue a rota da T-0161 do cadastros.
 * - Perfil (IN3): as leituras são `GET` (Entidades, Visualizar log, Atualizar e o Testar conexão, que relê a leitura);
 *   as escritas são `POST`/`PUT`/`DELETE`. A matriz por verbo da T-0165 libera ao Analista só os `GET`.
 */
import { randomBytes } from 'node:crypto';
import {
  aadDoTenant,
  abrirChaveCopiada,
  CAMINHOS_ENTRADA_PLATAFORMA as C,
  cifrarCampo,
  ConsultaConectorEntrada,
  CopiarCredencialEntrada,
  derivarSubchave,
  EntidadeEntrada,
  EntidadesEntradaPlataforma,
  FINALIDADE_COPIA_ENTRADA,
  CredencialEntradaCriada,
  CredencialEntradaRenomeada,
  CredencialEntradaRevogada,
  CriarCredencialEntrada,
  definirPluginPlataforma,
  definirRotaPlataforma,
  erros,
  LogEntradaPlataforma,
  PortalEntradaLeitura,
  prefixoChaveEntrada,
  RenomearCredencialEntrada,
  RevogarCredencialEntrada,
  type Transacao,
  uuidDaRota,
  type LinhaChaveCopiavel,
  type PluginPlataforma,
} from '@macuxierp/platform-sdk';
import { hmacChaveEntrada } from './autenticacao';

/** Versão da chave mestra gravada com o cifrado (`chave_mestra_versao` da 0095); hoje só a 1. */
const VERSAO_CHAVE_MESTRA = 1;

/** `23514` da `portal_entrada_credencial_definir` com o conector_id preso a outra empresa. */
const conectorEmUso = (e: unknown) => (e as { code?: unknown }).code === '23514' && (e as { detail?: unknown }).detail === 'conector_em_uso';

interface LinhaLeitura {
  credenciais: {
    conector_id: string;
    prefixo: string;
    nome: string | null;
    criada_em: string;
    revogada_em: string | null;
    ultimo_uso_em: string | null;
    ultimo_sinal_em?: string | null;
    ultimo_lote_em?: string | null;
  }[];
  ultimo_sinal: unknown;
  lotes: unknown[];
}

/** `portal_entrada_credencial_renomear` (0113): a mesma chamada no criar com nome e no `PUT .../nome`. */
async function renomear(tx: Transacao, p: { tenant: string; conector_id: string; nome: string; request_id: string }): Promise<CredencialEntradaRenomeada> {
  const [linha] = await tx.consultar<{ r: unknown }>('SELECT cadastros.portal_entrada_credencial_renomear($1::uuid, $2, $3, $4) AS r', [
    p.tenant,
    p.conector_id,
    p.nome,
    p.request_id,
  ]);
  return CredencialEntradaRenomeada.parse(linha!.r);
}

/**
 * `pepper`: o HMAC que autentica (sem ele, criar ou trocar = 503). `chaveIntegracao`: a `MACUXIERP_CHAVE_INTEGRACAO`,
 * só para a subchave da cópia (sem ela, o cifrado vai nulo e copiar = 503). Nenhuma das duas vai a log.
 */
export function criarPluginPlataformaEntrada(d: { pepper: Buffer | null; chaveIntegracao?: Buffer | null }): PluginPlataforma {
  const subchave = d.chaveIntegracao ? derivarSubchave(d.chaveIntegracao, FINALIDADE_COPIA_ENTRADA) : null;
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.ler,
      acao: 'plataforma.cadastros.entrada',
      async executar(c, { params }) {
        const [linha] = await c.tx.consultar<{ r: LinhaLeitura }>('SELECT cadastros.portal_entrada_ler($1::uuid) AS r', [uuidDaRota(params)]);
        const r = linha!.r;
        // campo a campo: o que a função devolver a mais não sai na resposta (o ultimo_uso_em volta na T-0166, IN2)
        return {
          corpo: PortalEntradaLeitura.parse({
            credenciais: r.credenciais.map((x) => ({
              conector_id: x.conector_id,
              prefixo: x.prefixo,
              nome: x.nome,
              criada_em: x.criada_em,
              revogada_em: x.revogada_em,
              ultimo_uso_em: x.ultimo_uso_em,
              ...(x.ultimo_sinal_em !== undefined ? { ultimo_sinal_em: x.ultimo_sinal_em } : {}),
              ...(x.ultimo_lote_em !== undefined ? { ultimo_lote_em: x.ultimo_lote_em } : {}),
            })),
            ultimo_sinal: r.ultimo_sinal,
            lotes: r.lotes,
          }),
        };
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.credencial,
      acao: 'plataforma.cadastros.entrada',
      corpo: CriarCredencialEntrada,
      async executar(c, { params, corpo }) {
        const tenant = uuidDaRota(params);
        if (!d.pepper) throw erros.indisponivel('Entrada de dados');
        const chave = randomBytes(32).toString('base64url');
        const hmac = Buffer.from(hmacChaveEntrada(d.pepper, chave), 'hex');
        // ADR 0024 §2.5: sem a chave mestra, a chave nasce sem cópia (copiar = 422 até a próxima troca com ela);
        // AAD com o tenant em minúsculas (`aadDoTenant`), o mesmo do `abrirChaveCopiada`
        const cifrado = subchave ? cifrarCampo({ chave: subchave, tenantId: aadDoTenant(tenant), claro: chave }) : null;
        try {
          const [linha] = await c.tx.consultar<{ r: { conector_id: string; prefixo: string; criada_em: string } }>(
            'SELECT cadastros.portal_entrada_credencial_definir($1::uuid, $2, $3::bytea, $4, $5::bytea, $6::integer, $7) AS r',
            [tenant, corpo.conector_id, hmac, prefixoChaveEntrada(chave), cifrado, VERSAO_CHAVE_MESTRA, c.request_id],
          );
          // criar já com nome (T-0166): mesma transação; sem nome, a troca herda o do conector (0113)
          if (corpo.nome !== undefined) await renomear(c.tx, { tenant, conector_id: corpo.conector_id, nome: corpo.nome, request_id: c.request_id });
          return { status: 201, corpo: CredencialEntradaCriada.parse({ ...linha!.r, chave }) };
        } catch (e) {
          if (conectorEmUso(e)) throw erros.conflito('Este código de conector já é usado por outra empresa.');
          throw e;
        }
      },
    }),
    definirRotaPlataforma({
      metodo: 'DELETE',
      caminho: C.credencial,
      acao: 'plataforma.cadastros.entrada',
      consulta: RevogarCredencialEntrada,
      async executar(c, { params, consulta }) {
        const [linha] = await c.tx.consultar<{ r: unknown }>('SELECT cadastros.portal_entrada_credencial_revogar($1::uuid, $2, $3) AS r', [
          uuidDaRota(params),
          consulta.conector_id,
          c.request_id,
        ]);
        return { corpo: CredencialEntradaRevogada.parse(linha!.r) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: C.nome,
      acao: 'plataforma.cadastros.entrada',
      corpo: RenomearCredencialEntrada,
      async executar(c, { params, corpo }) {
        // sem a ativa do conector na empresa: P0002 (404), sem dizer se o conector existe em outra
        return { corpo: await renomear(c.tx, { tenant: uuidDaRota(params), conector_id: corpo.conector_id, nome: corpo.nome, request_id: c.request_id }) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.entidades,
      acao: 'plataforma.cadastros.entrada',
      consulta: ConsultaConectorEntrada,
      async executar(c, { params, consulta }) {
        const [linha] = await c.tx.consultar<{ r: unknown }>('SELECT cadastros.portal_entrada_entidades($1::uuid, $2) AS r', [uuidDaRota(params), consulta.conector_id]);
        return { corpo: EntidadesEntradaPlataforma.parse(linha!.r) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: C.log,
      acao: 'plataforma.cadastros.entrada',
      consulta: ConsultaConectorEntrada,
      async executar(c, { params, consulta }) {
        const entidade = EntidadeEntrada.safeParse(params.entidade);
        if (!entidade.success) throw erros.validacao({ entidade: 'Entidade fora da entrada' });
        const [linha] = await c.tx.consultar<{ r: unknown }>('SELECT cadastros.portal_entrada_log($1::uuid, $2, $3) AS r', [
          uuidDaRota(params),
          consulta.conector_id,
          entidade.data,
        ]);
        return { corpo: LogEntradaPlataforma.parse(linha!.r) };
      },
    }),
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: C.copiar,
      acao: 'plataforma.cadastros.entrada',
      confirmarSenha: true,
      corpo: CopiarCredencialEntrada,
      async executar(c, { params, corpo }) {
        const tenant = uuidDaRota(params);
        if (!d.chaveIntegracao) throw erros.indisponivel('Copiar chave');
        // sem a ativa: P0002 (404); a função audita só quando devolve o cifrado (a transação desfaz em qualquer erro daqui)
        const [linha] = await c.tx.consultar<LinhaChaveCopiavel>(
          'SELECT chave_cifrada, chave_mestra_versao FROM cadastros.portal_entrada_credencial_copiar($1::uuid, $2, $3)',
          [tenant, corpo.conector_id, c.request_id],
        );
        // cifrado nulo, de outra versão ou ilegível (a chave do servidor mudou) = 422 RN-CORE-42 (só trocar resolve)
        return { corpo: abrirChaveCopiada({ chave: d.chaveIntegracao, finalidade: FINALIDADE_COPIA_ENTRADA, tenantId: tenant, linha, versao: VERSAO_CHAVE_MESTRA, ctx: c }) };
      },
    }),
  ]);
}
