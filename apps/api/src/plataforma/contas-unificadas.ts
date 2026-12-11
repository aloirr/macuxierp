/**
 * Plugin de plataforma `/v1/plataforma/contas` e `/v1/plataforma/empresas/:id/subdominio` (T-0238).
 *
 * Consolida todas as contas do Macuxi ERP, do Macuxi Mail e do Macuxi FDV (via Hub HMAC, nunca lendo
 * tabelas do FDV diretamente), permitindo gerenciar acessos e módulos dos 3 sistemas num único popup.
 */
import {
  AtualizarContaUnificadaEntrada,
  ContaUnificadaItem,
  DefinirSubdominioEmpresaEntrada,
  definirPluginPlataforma,
  definirRotaPlataforma,
  ErroApi,
  PainelContasUnificadasResposta,
  uuidDaRota,
  type EmpresaUnificadaResumo,
  type PluginPlataforma,
} from '@macuxierp/platform-sdk';
import { noContrato } from './equipe';
import { portaIdentidadesFdvVazia, type PortaIdentidadesFdv } from '../identidades-hub';

const NO_STORE = Object.freeze({ 'cache-control': 'no-store', pragma: 'no-cache' });
const noStore = <T>(corpo: T, status = 200) => ({ status, corpo, cabecalhos: NO_STORE });

/** Normaliza e valida o e-mail de uma conta (ignora null, vazio, `@sem-email.invalid` ou formato inválido). */
export function normalizarEmailConta(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const limpo = raw.trim().toLowerCase();
  if (!limpo || limpo.endsWith('@sem-email.invalid')) return null;
  return ContaUnificadaItem.shape.email.safeParse(limpo).success ? limpo : null;
}

interface ListaErpRaw {
  contas: Array<{
    usuario_id: string;
    nome: string;
    email: string | null;
    tenant_id: string;
    empresa_nome: string;
    slug_subdominio: string | null;
    erp_ativo: boolean;
    erp_perfil: string | null;
    erp_modulos: string[];
    email_corporativo_ativo: boolean;
    mail_conta_id: string | null;
    mail_totp_status: 'ativo' | 'pendente' | 'desligado';
    mail_cargo: string;
    mail_email_secundario: string | null;
    ativo: boolean;
  }>;
  empresas: Array<{
    id: string;
    nome: string;
    slug_subdominio: string | null;
    situacao: string;
    modulos_erp: string[];
  }>;
}

export function pluginContasUnificadasPlataforma(deps: {
  identidadesFdv?: PortaIdentidadesFdv;
} = {}): PluginPlataforma {
  const fdv = deps.identidadesFdv ?? portaIdentidadesFdvVazia;

  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'PATCH',
      caminho: '/empresas/:id/subdominio',
      acao: 'plataforma.empresa.subdominio',
      corpo: DefinirSubdominioEmpresaEntrada,
      async executar(c, e) {
        const id = uuidDaRota(e.params);
        const [r] = await c.tx.consultar<{ d: unknown }>(
          'SELECT plataforma.empresa_definir_subdominio($1::uuid, $2, $3) AS d',
          [id, e.corpo.slug_subdominio, c.request_id],
        );
        return noStore(r?.d);
      },
    }),

    definirRotaPlataforma({
      metodo: 'GET',
      caminho: '/contas',
      acao: 'plataforma.contas.ver',
      async executar(c) {
        const [erpRaw] = await c.tx.consultar<{ d: ListaErpRaw }>('SELECT plataforma.contas_unificadas_listar() AS d');
        const dadosErp: ListaErpRaw = erpRaw?.d ?? { contas: [], empresas: [] };
        const dadosFdv = await fdv.listarContas();

        const mapa = new Map<string, ContaUnificadaItem>();
        for (const u of dadosErp.contas ?? []) {
          const chave = normalizarEmailConta(u.email);
          if (!chave) continue;
          mapa.set(chave, {
            email: chave,
            nome: u.nome,
            empresa_nome: u.empresa_nome,
            slug_subdominio: u.slug_subdominio,
            erp_ativo: Boolean(u.erp_ativo),
            erp_perfil: u.erp_perfil,
            erp_modulos: Array.isArray(u.erp_modulos) ? u.erp_modulos : [],
            fdv_ativo: false,
            fdv_perfil: null,
            fdv_modulos: [],
            email_corporativo_ativo: Boolean(u.email_corporativo_ativo),
            mail_conta_id: u.mail_conta_id ?? null,
            mail_totp_status: u.mail_totp_status ?? 'desligado',
            mail_cargo: u.mail_cargo ?? '',
            mail_email_secundario: u.mail_email_secundario ?? null,
            ativa: Boolean(u.ativo || u.email_corporativo_ativo),
          });
        }

        for (const u of dadosFdv.contas ?? []) {
          const chave = normalizarEmailConta(u.email);
          if (!chave) continue;
          const existente = mapa.get(chave);
          if (existente) {
            existente.fdv_ativo = Boolean(u.fdv_ativo);
            existente.fdv_perfil = u.fdv_perfil;
            existente.fdv_modulos = Array.isArray(u.fdv_modulos) ? u.fdv_modulos : [];
            existente.ativa = existente.erp_ativo || existente.fdv_ativo || existente.email_corporativo_ativo;
          } else {
            mapa.set(chave, {
              email: chave,
              nome: u.nome,
              empresa_nome: u.empresa_nome,
              slug_subdominio: u.slug_subdominio,
              erp_ativo: false,
              erp_perfil: null,
              erp_modulos: [],
              fdv_ativo: Boolean(u.fdv_ativo),
              fdv_perfil: u.fdv_perfil,
              fdv_modulos: Array.isArray(u.fdv_modulos) ? u.fdv_modulos : [],
              email_corporativo_ativo: false,
              mail_conta_id: null,
              mail_totp_status: 'desligado',
              mail_cargo: '',
              mail_email_secundario: null,
              ativa: Boolean(u.fdv_ativo),
            });
          }
        }

        const empMapa = new Map<string, EmpresaUnificadaResumo>();
        for (const emp of dadosErp.empresas ?? []) {
          const chave = (emp.slug_subdominio ?? emp.nome).toLowerCase();
          empMapa.set(chave, {
            nome: emp.nome,
            slug_subdominio: emp.slug_subdominio,
            modulos_erp: Array.isArray(emp.modulos_erp) ? emp.modulos_erp : [],
            modulos_fdv: [],
          });
        }
        for (const emp of dadosFdv.empresas ?? []) {
          const chave = (emp.slug_subdominio ?? emp.nome).toLowerCase();
          const ex = empMapa.get(chave);
          if (ex) {
            ex.modulos_fdv = Array.isArray(emp.modulos_fdv) ? emp.modulos_fdv : [];
          } else {
            empMapa.set(chave, {
              nome: emp.nome,
              slug_subdominio: emp.slug_subdominio,
              modulos_erp: [],
              modulos_fdv: Array.isArray(emp.modulos_fdv) ? emp.modulos_fdv : [],
            });
          }
        }

        const contas = [...mapa.values()].sort((a, b) =>
          `${a.empresa_nome}\0${a.nome}`.localeCompare(`${b.empresa_nome}\0${b.nome}`, 'pt-BR'),
        );
        const empresas = [...empMapa.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

        return noStore(
          noContrato('GET /contas', PainelContasUnificadasResposta, { contas, empresas }),
        );
      },
    }),

    definirRotaPlataforma({
      metodo: 'PATCH',
      caminho: '/contas/:email',
      acao: 'plataforma.contas.editar',
      corpo: AtualizarContaUnificadaEntrada,
      async executar(c, e) {
        const email = decodeURIComponent(String(e.params.email ?? '')).trim().toLowerCase();
        if (!email || !email.includes('@')) {
          throw new ErroApi(400, 'EMAIL_INVALIDO', 'Informe um e-mail válido.');
        }

        // 1. Consulta identidade atual no ERP e no FDV (para liberar acesso aproveitando hash Argon2id quando necessário)
        const [identErpRow] = await c.tx.consultar<{ d: { encontrada: boolean; tenant_id?: string; slug_subdominio?: string; nome?: string; senha_hash_argon2id?: string; mail_conta_id?: string | null } }>(
          'SELECT plataforma.identidade_consultar_por_email($1) AS d',
          [email],
        );
        const identErp = identErpRow?.d ?? { encontrada: false };
        const identFdv = await fdv.consultarPorEmail(email);

        if (!identErp.encontrada && !identFdv.encontrada) {
          throw new ErroApi(404, 'CONTA_NAO_ENCONTRADA', 'Conta não encontrada no Macuxi ERP nem no Macuxi FDV.');
        }

        const senhaHash = identErp.senha_hash_argon2id ?? identFdv.senha_hash_argon2id;
        const nomeConta = identErp.nome ?? identFdv.nome ?? email.split('@')[0]!;
        const slugSub = identErp.slug_subdominio ?? identFdv.slug_subdominio ?? null;

        // 2. Atualiza ou libera acesso no ERP
        if (e.corpo.erp_ativo !== undefined || e.corpo.erp_perfil !== undefined || e.corpo.erp_modulos !== undefined) {
          if (identErp.encontrada) {
            await c.tx.consultar('SELECT plataforma.conta_erp_atualizar_acesso($1, $2, $3, $4, $5)', [
              email,
              e.corpo.erp_ativo ?? null,
              e.corpo.erp_perfil ?? null,
              e.corpo.erp_modulos ?? null,
              c.request_id,
            ]);
          } else if (e.corpo.erp_ativo === true && slugSub && senhaHash) {
            const [tRow] = await c.tx.consultar<{ id: string }>(
              `SELECT id FROM plataforma.tenant WHERE lower(slug_subdominio) = lower($1) AND deleted_at IS NULL LIMIT 1`,
              [slugSub],
            );
            if (!tRow) {
              throw new ErroApi(404, 'EMPRESA_ERP_NAO_ENCONTRADA', 'Empresa ainda não cadastrada no Macuxi ERP.');
            }
            await c.tx.consultar(
              'SELECT plataforma.identidade_liberar_acesso($1::uuid, $2, $3, $4, $5, $6::uuid[], $7)',
              [tRow.id, email, nomeConta, e.corpo.erp_perfil ?? 'operador', senhaHash, [], c.request_id],
            );
            if (e.corpo.erp_modulos) {
              await c.tx.consultar('SELECT plataforma.conta_erp_atualizar_acesso($1, $2, $3, $4, $5)', [
                email,
                true,
                e.corpo.erp_perfil ?? 'operador',
                e.corpo.erp_modulos,
                c.request_id,
              ]);
            }
          }
        }

        // 3. Atualiza ou libera acesso no FDV (respeitando RN-PRO-01: promotor nunca acumula vendedor)
        if (e.corpo.fdv_ativo !== undefined || e.corpo.fdv_perfil !== undefined || e.corpo.fdv_modulos !== undefined) {
          const modulosFdvAjustados =
            e.corpo.fdv_perfil === 'promotor' && Array.isArray(e.corpo.fdv_modulos)
              ? e.corpo.fdv_modulos.filter((m) => m !== 'vendedor')
              : e.corpo.fdv_modulos;

          if (identFdv.encontrada) {
            const rFdv = await fdv.atualizarAcesso({
              email,
              ...(e.corpo.fdv_ativo !== undefined ? { ativa: e.corpo.fdv_ativo } : {}),
              ...(e.corpo.fdv_perfil ? { perfil: e.corpo.fdv_perfil } : {}),
              ...(modulosFdvAjustados ? { modulos_tenant: modulosFdvAjustados } : {}),
            });
            if (!rFdv.ok && rFdv.erro) {
              throw new ErroApi(503, 'FDV_INDISPONIVEL', rFdv.erro);
            }
          } else if (e.corpo.fdv_ativo === true && slugSub && senhaHash) {
            const rLib = await fdv.liberarAcesso({
              email,
              slug_subdominio: slugSub,
              nome: nomeConta,
              perfil: e.corpo.fdv_perfil ?? 'vendedor',
              senha_hash_argon2id: senhaHash,
            });
            if (!rLib.ok && rLib.erro) {
              throw new ErroApi(503, 'FDV_INDISPONIVEL', rLib.erro);
            }
          }
        }

        // 4. Ativa ou inativa E-mail corporativo reaproveitando senha_hash Argon2id (deve_trocar_senha = false)
        if (e.corpo.email_corporativo_ativo === true) {
          if (!senhaHash) {
            throw new ErroApi(400, 'SENHA_INDISPONIVEL', 'Usuário sem hash de senha Argon2id disponível para ativar e-mail.');
          }
          const emailSec =
            typeof e.corpo.mail_email_secundario === 'string' && e.corpo.mail_email_secundario.trim() !== ''
              ? e.corpo.mail_email_secundario.trim().toLowerCase()
              : null;
          const assinatura = e.corpo.mail_cargo?.trim()
            ? `${nomeConta}\n${e.corpo.mail_cargo.trim()}`
            : nomeConta;
          await c.tx.consultar(
            'SELECT plataforma.mail_conta_ativar_com_hash($1, $2, $3, $4::uuid, $5, $6, $7, $8, $9)',
            [
              email,
              nomeConta,
              e.corpo.mail_cargo ?? '',
              identErp.tenant_id ?? null,
              senhaHash,
              assinatura,
              '',
              emailSec,
              c.request_id,
            ],
          );
        } else if (e.corpo.email_corporativo_ativo === false && identErp.mail_conta_id) {
          await c.tx.consultar('SELECT plataforma.mail_conta_atualizar($1::uuid, $2, $3, $4, $5, $6, $7, $8)', [
            identErp.mail_conta_id,
            null,
            null,
            null,
            false,
            c.request_id,
            null,
            false,
          ]);
        }

        return noStore({ ok: true, email });
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: '/contas/:email/inativar',
      acao: 'plataforma.contas.inativar',
      async executar(c, e) {
        const email = decodeURIComponent(String(e.params.email ?? '')).trim().toLowerCase();
        if (!email || !email.includes('@')) {
          throw new ErroApi(400, 'EMAIL_INVALIDO', 'Informe um e-mail válido.');
        }
        await c.tx.consultar('SELECT plataforma.identidade_sincronizar_local($1, $2, $3, $4)', [
          email,
          null,
          false,
          null,
        ]);
        await fdv.sincronizar({ email, ativa: false });
        return noStore({ ok: true, email, ativa: false });
      },
    }),
  ]);
}
