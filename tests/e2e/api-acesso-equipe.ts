/**
 * T-0140-B (testes): a API de produção (`subirApiE2e`, `tests/e2e/apoio-api.ts`) para o e2e do menu Acesso do /config
 * com a API REAL (`tests/e2e/acesso-equipe.mjs`). Registra as rotas atendidas (`registrarRotas`) para o roteiro conferir
 * que a tela chamou o contrato do SDK. Massa fictícia (exemplo.com), senhas só deste banco efêmero:
 * - Helena: única Administradora da plataforma (o superadmin do `subirApiE2e`);
 * - Luana e Marco: Consulta de equipe;
 * - a administradora da empresa (tenant), sem identidade de plataforma.
 * Uso: `bash tests/e2e/rodar-acesso-equipe.sh`.
 */
import { ARGON2_RAPIDO } from '../../apps/api/src/apoio-teste';
import { gerarHashSenha } from '../../apps/api/src/auth/senha';
import { SENHA_SA } from '../apoio/portal-pg';
import { subirApiE2e } from './apoio-api';

const HELENA = 'helena.acesso@exemplo.com';

await subirApiE2e({
  slug: 'am9140',
  nome: 'Distribuidora Acesso Fictícia Ltda',
  modulos: ['core', 'cadastros'],
  sa: { email: HELENA },
  adm: 'adm.empresa.acesso@exemplo.com',
  versao: 'api-acesso-equipe',
  porta: '3214',
  registrarRotas: true,
  extra: async ({ b }) => {
    await b.admin.query("UPDATE plataforma.superadmin SET nome = 'Helena Exemplo' WHERE email = $1", [HELENA]);
    const hash = await gerarHashSenha(SENHA_SA, ARGON2_RAPIDO);
    const consulta = async (email: string, nome: string) =>
      (
        await b.admin.query<{ id: string }>(
          "INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo, perfil) VALUES ($1, $2, $3, false, true, 'consulta_equipe') RETURNING id",
          [email, nome, hash],
        )
      ).rows[0]!.id;
    const luana = await consulta('luana.acesso@exemplo.com', 'Luana Exemplo');
    const marco = await consulta('marco.acesso@exemplo.com', 'Marco Exemplo');
    const helena = (await b.admin.query<{ id: string }>('SELECT id FROM plataforma.superadmin WHERE email = $1', [HELENA])).rows[0]!.id;
    return {
      equipe: {
        helena: { id: helena, email: HELENA, senha: SENHA_SA },
        luana: { id: luana, email: 'luana.acesso@exemplo.com', senha: SENHA_SA },
        marco: { id: marco, email: 'marco.acesso@exemplo.com', senha: SENHA_SA },
      },
    };
  },
});
