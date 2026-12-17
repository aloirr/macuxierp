import { describe, expect, it, vi } from 'vitest';
import {
  CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA,
  CODIGOS_ERRO_EXCLUIR_EMPRESA,
  ErroApi,
  MENSAGENS_EXCLUIR_EMPRESA,
  permiteAcaoPlataforma,
} from '@macuxierp/platform-sdk';
import { erroDaPlataforma } from './erros';
import { pluginExcluirEmpresaPlataforma } from './excluir-empresa';

const EMPRESA_ID = '22222222-2222-4222-8222-222222222222';

describe('plataforma/excluir-empresa (migração 0160)', () => {
  it('declara rotas GET previa e POST excluir com confirmarSenha e permissões corretas', () => {
    const plugin = pluginExcluirEmpresaPlataforma();
    const previa = plugin.rotas.find((r) => r.caminho === CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA.previa);
    const excluir = plugin.rotas.find((r) => r.caminho === CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA.excluir);

    expect(previa).toMatchObject({ metodo: 'GET', acao: 'plataforma.empresa.ver' });
    expect(excluir).toMatchObject({
      metodo: 'POST',
      acao: 'plataforma.empresa.excluir',
      confirmarSenha: true,
    });
    expect(permiteAcaoPlataforma('superadmin', 'plataforma.empresa.excluir')).toBe(true);
    expect(permiteAcaoPlataforma('administrador', 'plataforma.empresa.excluir')).toBe(true);
    expect(permiteAcaoPlataforma('consulta_equipe', 'plataforma.empresa.excluir')).toBe(false);
  });

  it('GET previa consulta plataforma.empresa_excluir_previa e devolve no-store', async () => {
    const plugin = pluginExcluirEmpresaPlataforma();
    const rota = plugin.rotas.find((r) => r.caminho === CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA.previa)!;
    const consultar = vi.fn().mockResolvedValue([
      {
        r: {
          empresa_id: EMPRESA_ID,
          codigo: 'HOMOLOG01',
          pode_excluir: true,
          motivo_bloqueio: null,
          notas_producao: 0,
          notas_homologacao: 1,
          pedidos: 2,
          usuarios: 1,
        },
      },
    ]);

    const res = await rota.executar({ tx: { consultar }, request_id: 'req-prev' } as never, {
      params: { id: EMPRESA_ID },
      corpo: undefined,
      consulta: undefined,
      cabecalhos: {},
      arquivos: {},
    } as never);

    expect(consultar).toHaveBeenCalledWith('SELECT plataforma.empresa_excluir_previa($1::uuid) AS r', [EMPRESA_ID]);
    expect(res.status).toBe(200);
    expect(res.cabecalhos?.['cache-control']).toBe('no-store');
    expect(res.corpo).toMatchObject({ empresa_id: EMPRESA_ID, pode_excluir: true, motivo_bloqueio: null });
  });

  it('POST excluir chama plataforma.empresa_excluir com codigo_confirmacao e request_id e devolve no-store', async () => {
    const plugin = pluginExcluirEmpresaPlataforma();
    const rota = plugin.rotas.find((r) => r.caminho === CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA.excluir)!;
    const consultar = vi.fn().mockResolvedValue([
      {
        r: {
          empresa_id: EMPRESA_ID,
          codigo: 'HOMOLOG01',
          excluida: true,
          apagados: [{ tabela: 'plataforma.tenant', quantidade: 1 }],
        },
      },
    ]);

    const res = await rota.executar({ tx: { consultar }, request_id: 'req-exc-1' } as never, {
      params: { id: EMPRESA_ID },
      corpo: rota.corpo!.parse({ codigo_confirmacao: '  HOMOLOG01  ' }),
      consulta: undefined,
      cabecalhos: {},
      arquivos: {},
    } as never);

    expect(consultar).toHaveBeenCalledWith('SELECT plataforma.empresa_excluir($1::uuid, $2, $3) AS r', [
      EMPRESA_ID,
      'HOMOLOG01',
      'req-exc-1',
    ]);
    expect(res.status).toBe(200);
    expect(res.cabecalhos?.['cache-control']).toBe('no-store');
    expect(res.corpo).toMatchObject({ empresa_id: EMPRESA_ID, excluida: true });
  });

  it('recusa UUID inválido no parâmetro :id com 400', async () => {
    const plugin = pluginExcluirEmpresaPlataforma();
    const previa = plugin.rotas.find((r) => r.caminho === CAMINHOS_EXCLUIR_EMPRESA_PLATAFORMA.previa)!;
    await expect(
      previa.executar({ tx: { consultar: vi.fn() }, request_id: 'req-bad' } as never, {
        params: { id: 'nao-eh-uuid' },
        corpo: undefined,
        consulta: undefined,
        cabecalhos: {},
        arquivos: {},
      } as never),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('erroDaPlataforma traduz os 3 HINTs da 0160 sem vazar texto do banco', () => {
    const comHint = (hint: string) =>
      Object.assign(new Error('detalhe interno com CNPJ 12345678000195'), { code: '22023', hint });

    const prod = erroDaPlataforma(comHint(CODIGOS_ERRO_EXCLUIR_EMPRESA.producaoFiscal)) as ErroApi;
    expect(prod).toBeInstanceOf(ErroApi);
    expect(prod).toMatchObject({
      status: 422,
      codigo: CODIGOS_ERRO_EXCLUIR_EMPRESA.producaoFiscal,
      message: MENSAGENS_EXCLUIR_EMPRESA.producaoFiscal,
    });
    expect(prod.message).not.toContain('12345678000195');

    const sis = erroDaPlataforma(comHint(CODIGOS_ERRO_EXCLUIR_EMPRESA.empresaSistema)) as ErroApi;
    expect(sis).toMatchObject({
      status: 422,
      codigo: CODIGOS_ERRO_EXCLUIR_EMPRESA.empresaSistema,
      message: MENSAGENS_EXCLUIR_EMPRESA.empresaSistema,
    });

    const cod = erroDaPlataforma(comHint(CODIGOS_ERRO_EXCLUIR_EMPRESA.codigoConfirmacaoInvalido)) as ErroApi;
    expect(cod).toMatchObject({
      status: 400,
      codigo: CODIGOS_ERRO_EXCLUIR_EMPRESA.codigoConfirmacaoInvalido,
      message: MENSAGENS_EXCLUIR_EMPRESA.codigoConfirmacaoInvalido,
      campos: { codigo_confirmacao: MENSAGENS_EXCLUIR_EMPRESA.codigoConfirmacaoInvalido },
    });
  });
});
