/**
 * Rota `POST /v1/suporte/chamados` do Macuxi ERP (T-0239 — Paridade 1:1 com T-0251 no FDV).
 *
 * Aceita usuário autenticado no BKO (`Authorization: Bearer`) ou na Plataforma (cookie `COOKIE_CONFIG`),
 * garante a existência idempotente da caixa `suporte@macuxifdv.com.br` via `plataforma.suporte_registrar_chamado`,
 * grava o protocolo no banco e envia o e-mail interno para `suporte@macuxifdv.com.br` pela porta `EnvioEmail`.
 */
import {
  COOKIE_CONFIG,
  EMAIL_SUPORTE_TECNICO,
  SuporteChamadoEntrada,
  SuporteChamadoResposta,
  erros,
  montarEmailSuporteTecnico,
  type Banco,
} from '@macuxierp/platform-sdk';
import type { FastifyInstance } from 'fastify';
import type { EnvioEmail } from './email/porta';
import type { ServicoPlataforma } from './plataforma/servico';

export function registrarRotasSuporteErp(
  app: FastifyInstance,
  deps: {
    banco: Banco;
    envio: EnvioEmail | null;
    plataforma?: ServicoPlataforma;
  },
): void {
  app.post('/v1/suporte/chamados', async (req, reply) => {
    const entrada = SuporteChamadoEntrada.parse(req.body);

    let usuarioNome = entrada.usuario_nome ?? '';
    let usuarioEmail = entrada.usuario_email ?? '';
    let empresaNome = entrada.empresa_nome ?? '';
    let perfil = entrada.perfil ?? '';

    if (req.sessao) {
      perfil = req.sessao.perfil || perfil;
      // Busca nome, e-mail e empresa reais sob RLS do tenant quando possível
      try {
        const dados = await deps.banco.comTenant(req.sessao.tenant_id, async (q) => {
          const [r] = await q.consultar<{ nome: string; email: string; empresa_nome: string }>(
            `SELECT u.nome, u.email, t.nome AS empresa_nome
               FROM plataforma.usuario u
               JOIN plataforma.tenant t ON t.id = u.tenant_id
              WHERE u.id = $1::uuid AND u.deleted_at IS NULL
              LIMIT 1`,
            [req.sessao!.usuario_id],
          );
          return r ?? null;
        });
        if (dados) {
          usuarioNome = dados.nome || usuarioNome;
          usuarioEmail = dados.email || usuarioEmail;
          empresaNome = dados.empresa_nome || empresaNome;
        }
      } catch {
        // Fallback seguro para os dados recebidos da sessão web
      }
    } else if (deps.plataforma) {
      const tokenCookie = req.cookies?.[COOKIE_CONFIG];
      const authHeader = req.headers.authorization;
      const token = tokenCookie || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined);
      const sa = token ? await deps.plataforma.sessaoDoToken(token).catch(() => null) : null;
      if (!sa) throw erros.naoAutenticado();
      const dadosSa = await deps.plataforma.dadosDoSuperadminParaEu(sa).catch(() => null);
      usuarioNome = dadosSa?.nome || usuarioNome || 'Operador Plataforma';
      usuarioEmail = dadosSa?.email || usuarioEmail;
      empresaNome = empresaNome || 'Plataforma Macuxi';
      perfil = sa.perfil || 'superadmin';
    } else {
      throw erros.naoAutenticado();
    }

    if (!usuarioEmail) {
      throw erros.validacao({ usuario_email: 'Não foi possível identificar o e-mail do solicitante.' });
    }

    const statusInicial = deps.envio ? 'enviado' : 'pendente_smtp';
    const gravado = await deps.banco.semTenant(async (q) => {
      const [r] = await q.consultar<{ d: unknown }>('SELECT plataforma.suporte_registrar_chamado($1::jsonb) AS d', [
        JSON.stringify({
          usuario_email: usuarioEmail,
          usuario_nome: usuarioNome || usuarioEmail.split('@')[0]!,
          empresa_nome: empresaNome,
          perfil,
          sistema: entrada.sistema,
          categoria: entrada.categoria,
          urgencia: entrada.urgencia,
          assunto: entrada.assunto,
          descricao: entrada.descricao,
          status_envio: statusInicial,
        }),
      ]);
      return SuporteChamadoResposta.parse(r?.d);
    });

    if (deps.envio) {
      const msg = montarEmailSuporteTecnico({
        protocolo: gravado.protocolo,
        usuario_nome: usuarioNome || usuarioEmail.split('@')[0]!,
        usuario_email: usuarioEmail,
        empresa_nome: empresaNome,
        perfil,
        sistema: entrada.sistema,
        categoria: entrada.categoria,
        urgencia: entrada.urgencia,
        assunto: entrada.assunto,
        descricao: entrada.descricao,
      });
      await deps.envio.enviar({
        para: EMAIL_SUPORTE_TECNICO,
        assunto: msg.assunto,
        texto: msg.texto,
        html: msg.html,
      });
    }

    return reply.status(201).header('cache-control', 'no-store').send(gravado);
  });
}
