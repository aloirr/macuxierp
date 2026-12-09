/**
 * 0148 — Suporte Técnico (`plataforma.suporte_chamado`) e garantia idempotente
 * da caixa compartilhada `suporte@macuxifdv.com.br` no schema `mail` (T-0239).
 */
import { describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import { consultar, criarBancoDeTeste, PG_DISPONIVEL, permitirSetRole, rodarComo } from './apoio.ts';

describe.skipIf(!PG_DISPONIVEL)('0148 suporte_chamado e caixa suporte@macuxifdv.com.br (banco)', () => {
  it('garante caixa compartilhada suporte@macuxifdv.com.br de forma idempotente e registra chamado sob papel macuxierp_app', async () => {
    const banco = await criarBancoDeTeste('sup0148');
    try {
      migrar(banco.conexao);
      permitirSetRole(banco.conexao);
      const r1 = rodarComo(
        banco.conexao,
        `SELECT plataforma.suporte_registrar_chamado('{"usuario_email":"ana@thathyany.macuxifdv.com.br","usuario_nome":"Ana Souza","empresa_nome":"Thathyany","perfil":"administrador","sistema":"ERP","categoria":"Dúvida operacional","urgencia":"alta","assunto":"Dúvida na emissão de NF-e","descricao":"Preciso de apoio para validar o CFOP interestadual na emissão.","status_envio":"enviado"}'::jsonb)::text;`,
        { papel: 'macuxierp_app' },
      );
      const parsed = JSON.parse(r1.trim().split('\n').pop()!) as {
        protocolo: string;
        email_destino: string;
        caixa_suporte_id: string;
        status_envio: string;
      };
      expect(parsed.protocolo).toMatch(/^SUP-\d{8}-[A-F0-9]{6}$/);
      expect(parsed.email_destino).toBe('suporte@macuxifdv.com.br');
      expect(parsed.caixa_suporte_id).toBeTruthy();

      // 2ª chamada é idempotente e reutiliza a mesma caixa compartilhada
      const caixa2 = rodarComo(
        banco.conexao,
        'SELECT plataforma.suporte_garantir_caixa_interna()::text;',
        { papel: 'macuxierp_config' },
      )
        .trim()
        .split('\n')
        .pop()!;
      expect(caixa2).toBe(parsed.caixa_suporte_id);

      const rows = consultar(
        banco.conexao,
        "SELECT count(*)::int AS n FROM mail.caixa_compartilhada WHERE lower(email) = 'suporte@macuxifdv.com.br' AND deleted_at IS NULL",
      ) as Array<{ n: number }>;
      expect(Number(rows[0]?.n)).toBe(1);
    } finally {
      await banco.remover();
    }
  }, 60_000);
});
