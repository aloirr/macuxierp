import { describe, expect, it } from 'vitest';
import { normalizarEmailConta, pluginContasUnificadasPlataforma } from './contas-unificadas';
import type { PortaIdentidadesFdv } from '../identidades-hub';

describe('normalizarEmailConta e GET /contas (defesa contra e-mail nulo/inválido)', () => {
  it('rejeita null, vazio, placeholder @sem-email.invalid e e-mails malformados, normalizando válidos', () => {
    expect(normalizarEmailConta(null)).toBeNull();
    expect(normalizarEmailConta(undefined)).toBeNull();
    expect(normalizarEmailConta('')).toBeNull();
    expect(normalizarEmailConta('   ')).toBeNull();
    expect(normalizarEmailConta('vend-01@sem-email.invalid')).toBeNull();
    expect(normalizarEmailConta('sem-arroba')).toBeNull();
    expect(normalizarEmailConta('usuario@localhost')).toBeNull();
    expect(normalizarEmailConta('  Admin@Empresa.MacuxiFdv.com.br  ')).toBe('admin@empresa.macuxifdv.com.br');
  });

  it('GET /contas ignora vendedores sem acesso (email null) vindos do ERP ou FDV sem lançar HTTP 500', async () => {
    const fdvStub: PortaIdentidadesFdv = {
      async consultarPorEmail() {
        return { encontrada: false };
      },
      async liberarAcesso() {
        return { ok: true };
      },
      async sincronizar() {
        return { ok: true };
      },
      async atualizarAcesso() {
        return { ok: true };
      },
      async listarContas() {
        return {
          contas: [
            {
              usuario_id: '00000000-0000-4000-8000-000000000010',
              nome: 'Vendedor FDV Sem Email',
              email: null as unknown as string,
              tenant_id: '00000000-0000-4000-8000-000000000001',
              empresa_nome: 'Empresa Teste',
              slug_subdominio: 'teste',
              fdv_ativo: true,
              fdv_perfil: 'vendedor',
              fdv_modulos: ['vendedor'],
              ativo: true,
            },
            {
              usuario_id: '00000000-0000-4000-8000-000000000011',
              nome: 'Admin Unificado',
              email: 'ADMIN@teste.macuxifdv.com.br',
              tenant_id: '00000000-0000-4000-8000-000000000001',
              empresa_nome: 'Empresa Teste',
              slug_subdominio: 'teste',
              fdv_ativo: true,
              fdv_perfil: 'admin_cliente',
              fdv_modulos: ['vendedor', 'promotor'],
              ativo: true,
            },
          ],
          empresas: [
            {
              id: '00000000-0000-4000-8000-000000000001',
              nome: 'Empresa Teste',
              slug_subdominio: 'teste',
              status: 'ativo',
              modulos_fdv: ['vendedor', 'promotor'],
            },
          ],
        };
      },
    };

    const plugin = pluginContasUnificadasPlataforma({ identidadesFdv: fdvStub });
    const rotaGet = plugin.rotas.find((r) => r.metodo === 'GET' && r.caminho === '/contas');
    expect(rotaGet).toBeTruthy();

    const resposta = await rotaGet!.executar(
      {
        request_id: 'req-teste-contas',
        tx: {
          async consultar() {
            return [
              {
                d: {
                  contas: [
                    {
                      usuario_id: '00000000-0000-4000-8000-000000000002',
                      nome: 'Vendedor Sem Acesso',
                      email: null,
                      tenant_id: '00000000-0000-4000-8000-000000000001',
                      empresa_nome: 'Empresa Teste',
                      slug_subdominio: 'teste',
                      erp_ativo: true,
                      erp_perfil: 'vendedor',
                      erp_modulos: ['core'],
                      email_corporativo_ativo: false,
                      mail_conta_id: null,
                      mail_totp_status: 'desligado',
                      mail_cargo: '',
                      mail_email_secundario: null,
                      ativo: true,
                    },
                    {
                      usuario_id: '00000000-0000-4000-8000-000000000003',
                      nome: 'Placeholder Invalido',
                      email: 'vend-001@sem-email.invalid',
                      tenant_id: '00000000-0000-4000-8000-000000000001',
                      empresa_nome: 'Empresa Teste',
                      slug_subdominio: 'teste',
                      erp_ativo: true,
                      erp_perfil: 'vendedor',
                      erp_modulos: ['core'],
                      email_corporativo_ativo: false,
                      mail_conta_id: null,
                      mail_totp_status: 'desligado',
                      mail_cargo: '',
                      mail_email_secundario: null,
                      ativo: true,
                    },
                    {
                      usuario_id: '00000000-0000-4000-8000-000000000004',
                      nome: 'Admin Unificado',
                      email: 'admin@teste.macuxifdv.com.br',
                      tenant_id: '00000000-0000-4000-8000-000000000001',
                      empresa_nome: 'Empresa Teste',
                      slug_subdominio: 'teste',
                      erp_ativo: true,
                      erp_perfil: 'administrador',
                      erp_modulos: ['core', 'pedido'],
                      email_corporativo_ativo: true,
                      mail_conta_id: null,
                      mail_totp_status: 'ativo',
                      mail_cargo: 'Diretor',
                      mail_email_secundario: null,
                      ativo: true,
                    },
                  ],
                  empresas: [
                    {
                      id: '00000000-0000-4000-8000-000000000001',
                      nome: 'Empresa Teste',
                      slug_subdominio: 'teste',
                      situacao: 'ativa',
                      modulos_erp: ['core', 'pedido'],
                    },
                  ],
                },
              },
            ];
          },
        },
      } as never,
      { params: {}, query: {}, corpo: undefined } as never,
    );

    expect(resposta.status).toBe(200);
    const corpo = resposta.corpo as { contas: Array<{ email: string; erp_ativo: boolean; fdv_ativo: boolean }> };
    expect(corpo.contas).toHaveLength(1);
    expect(corpo.contas[0]).toMatchObject({
      email: 'admin@teste.macuxifdv.com.br',
      erp_ativo: true,
      fdv_ativo: true,
    });
  });
});
