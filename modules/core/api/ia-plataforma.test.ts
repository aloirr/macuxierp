import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  CAMINHOS_IA_PLATAFORMA,
  type ContextoPlataforma,
  type ProvedorIa,
  type Transacao,
} from '@macuxierp/platform-sdk';
import {
  rotasPlataformaIa,
  testarProvedorIaHttp,
  type LinhaProvedorIaSql,
  type LinhaSegredoProvedorIaSql,
  type RepositorioIaPlataforma,
} from './ia-plataforma';

const CHAVE_MESTRA = randomBytes(32);
const AGORA = new Date('2026-12-06T12:00:00Z');
const IDS: Record<ProvedorIa, string> = {
  claude: '00000000-0000-4000-8000-000000000101',
  chatgpt: '00000000-0000-4000-8000-000000000102',
  gemini: '00000000-0000-4000-8000-000000000103',
};

interface RegistroMem {
  id: string;
  provedor: ProvedorIa;
  modelo_padrao: string;
  ativo: boolean;
  chave_cifrada: Buffer | null;
  chave_versao: number | null;
  chave_prefixo: string | null;
  testado_em: Date | null;
  ultimo_teste_ok: boolean | null;
  ultimo_teste_mensagem: string | null;
  updated_at: Date;
}

function paraResumo(r: RegistroMem): LinhaProvedorIaSql {
  return {
    id: r.id,
    provedor: r.provedor,
    modelo_padrao: r.modelo_padrao,
    ativo: r.ativo,
    tem_chave: r.chave_cifrada !== null,
    chave_prefixo: r.chave_prefixo,
    testado_em: r.testado_em,
    ultimo_teste_ok: r.ultimo_teste_ok,
    ultimo_teste_mensagem: r.ultimo_teste_mensagem,
    updated_at: r.updated_at,
  };
}

function criarRepoMemoria(): RepositorioIaPlataforma & { estado: Map<ProvedorIa, RegistroMem> } {
  const estado = new Map<ProvedorIa, RegistroMem>([
    ['claude', { id: IDS.claude, provedor: 'claude', modelo_padrao: 'claude-sonnet-4-5', ativo: false, chave_cifrada: null, chave_versao: null, chave_prefixo: null, testado_em: null, ultimo_teste_ok: null, ultimo_teste_mensagem: null, updated_at: AGORA }],
    ['chatgpt', { id: IDS.chatgpt, provedor: 'chatgpt', modelo_padrao: 'gpt-4o-mini', ativo: false, chave_cifrada: null, chave_versao: null, chave_prefixo: null, testado_em: null, ultimo_teste_ok: null, ultimo_teste_mensagem: null, updated_at: AGORA }],
    ['gemini', { id: IDS.gemini, provedor: 'gemini', modelo_padrao: 'gemini-2.5-flash', ativo: false, chave_cifrada: null, chave_versao: null, chave_prefixo: null, testado_em: null, ultimo_teste_ok: null, ultimo_teste_mensagem: null, updated_at: AGORA }],
  ]);

  return {
    estado,
    async listar(): Promise<LinhaProvedorIaSql[]> {
      return [...estado.values()].map(paraResumo);
    },
    async obterSegredo(_tx, provedor): Promise<LinhaSegredoProvedorIaSql | null> {
      const r = estado.get(provedor);
      if (!r) return null;
      return {
        id: r.id,
        provedor: r.provedor,
        modelo_padrao: r.modelo_padrao,
        ativo: r.ativo,
        chave_cifrada: r.chave_cifrada,
        chave_versao: r.chave_versao,
        chave_prefixo: r.chave_prefixo,
      };
    },
    async salvar(_tx, p): Promise<LinhaProvedorIaSql> {
      const r = estado.get(p.provedor)!;
      r.modelo_padrao = p.modelo_padrao;
      if (p.chave_cifrada) {
        r.chave_cifrada = p.chave_cifrada;
        r.chave_versao = (r.chave_versao ?? 0) + 1;
        r.chave_prefixo = p.chave_prefixo;
      }
      if (p.ativo !== null) {
        if (p.ativo) {
          for (const outro of estado.values()) {
            if (outro.provedor !== p.provedor) outro.ativo = false;
          }
        }
        r.ativo = p.ativo;
      }
      r.updated_at = new Date(AGORA.getTime() + 1000);
      return paraResumo(r);
    },
    async definirAtivo(_tx, p): Promise<LinhaProvedorIaSql> {
      const r = estado.get(p.provedor)!;
      if (p.ativo) {
        for (const outro of estado.values()) {
          if (outro.provedor !== p.provedor) outro.ativo = false;
        }
      }
      r.ativo = p.ativo;
      r.updated_at = new Date(AGORA.getTime() + 2000);
      return paraResumo(r);
    },
    async registrarTeste(_tx, p): Promise<LinhaProvedorIaSql> {
      const r = estado.get(p.provedor)!;
      r.testado_em = new Date(AGORA.getTime() + 3000);
      r.ultimo_teste_ok = p.ok;
      r.ultimo_teste_mensagem = p.mensagem;
      r.updated_at = r.testado_em;
      return paraResumo(r);
    },
    async revogar(_tx, p): Promise<LinhaProvedorIaSql> {
      const r = estado.get(p.provedor)!;
      r.ativo = false;
      r.chave_cifrada = null;
      r.chave_versao = null;
      r.chave_prefixo = null;
      r.ultimo_teste_ok = null;
      r.ultimo_teste_mensagem = null;
      r.updated_at = new Date(AGORA.getTime() + 4000);
      return paraResumo(r);
    },
  };
}

function contexto(chaveIa: Buffer | null = CHAVE_MESTRA): ContextoPlataforma {
  return {
    tx: {} as Transacao,
    sessao: { superadmin_id: '00000000-0000-4000-8000-000000000001', sessao_id: '00000000-0000-4000-8000-000000000002' },
    request_id: 'req-ia-teste',
    agora: AGORA,
    auditar: async () => {},
    chaveIa,
  };
}

function chamarRota(
  rotas: ReturnType<typeof rotasPlataformaIa>,
  metodo: string,
  caminho: string,
  opts: { params?: Record<string, string>; corpo?: unknown; chaveIa?: Buffer | null } = {},
) {
  const rota = rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
  if (!rota) throw new Error(`Rota não encontrada: ${metodo} ${caminho}`);
  const corpoValidado = rota.corpo ? rota.corpo.parse(opts.corpo) : undefined;
  return rota.executar(contexto(opts.chaveIa === undefined ? CHAVE_MESTRA : opts.chaveIa), {
    params: opts.params ?? {},
    consulta: undefined,
    corpo: corpoValidado,
  });
}

describe('rotasPlataformaIa (ADR 0090 / 0140)', () => {
  it('lista os 3 provedores com no-store e sinaliza disponibilidade do cofre', async () => {
    const repo = criarRepoMemoria();
    const rotas = rotasPlataformaIa({ repo });
    const res = await chamarRota(rotas, 'GET', CAMINHOS_IA_PLATAFORMA.provedores);
    expect(res.cabecalhos?.['cache-control']).toBe('no-store');
    expect(res.corpo).toMatchObject({ cofre_disponivel: true });
    expect((res.corpo as { provedores: unknown[] }).provedores).toHaveLength(3);

    const semCofre = await chamarRota(rotas, 'GET', CAMINHOS_IA_PLATAFORMA.provedores, { chaveIa: null });
    expect(semCofre.corpo).toMatchObject({ cofre_disponivel: false });
  });

  it('cifra a chave com HKDF+AES-256-GCM, mascara o prefixo e nunca devolve a chave em claro', async () => {
    const repo = criarRepoMemoria();
    const rotas = rotasPlataformaIa({ repo });
    const segredo = 'sk-ant-api03-super-secreto-9988776655';

    const res = await chamarRota(rotas, 'PUT', CAMINHOS_IA_PLATAFORMA.provedor, {
      params: { provedor: 'claude' },
      corpo: { modelo_padrao: 'claude-sonnet-4-5', chave_api: segredo, ativo: true },
    });

    expect(res.cabecalhos?.['cache-control']).toBe('no-store');
    const json = JSON.stringify(res.corpo);
    expect(json).not.toContain(segredo);
    expect(json).not.toContain('super-secreto');
    expect(res.corpo).toMatchObject({
      provedor: 'claude',
      ativo: true,
      tem_chave: true,
      chave_prefixo: 'sk-ant...6655',
    });

    const guardado = repo.estado.get('claude')!;
    expect(guardado.chave_cifrada).toBeInstanceOf(Buffer);
    expect(guardado.chave_cifrada!.toString('utf8')).not.toContain(segredo);
  });

  it('testa conexão decifrando a chave via adaptador injetável e registra resultado sem vazar segredo', async () => {
    const repo = criarRepoMemoria();
    const segredo = 'AIzaSyTestSecretKey1234567890abcd';
    const testarProvedor = vi.fn(async (p) => {
      expect(p.provedor).toBe('gemini');
      expect(p.chaveApi).toBe(segredo);
      return { ok: true, mensagem: 'Conexão confirmada com generativelanguage.googleapis.com.' };
    });
    const rotas = rotasPlataformaIa({ repo, testarProvedor });

    await chamarRota(rotas, 'PUT', CAMINHOS_IA_PLATAFORMA.provedor, {
      params: { provedor: 'gemini' },
      corpo: { modelo_padrao: 'gemini-2.5-flash', chave_api: segredo },
    });

    const res = await chamarRota(rotas, 'POST', CAMINHOS_IA_PLATAFORMA.testar, {
      params: { provedor: 'gemini' },
    });

    expect(testarProvedor).toHaveBeenCalledTimes(1);
    expect(res.cabecalhos?.['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.corpo)).not.toContain(segredo);
    expect(res.corpo).toMatchObject({
      ok: true,
      provedor: {
        provedor: 'gemini',
        ultimo_teste_ok: true,
        tem_chave: true,
      },
    });
  });

  it('retorna 503 COFRE_IA_INDISPONIVEL ao salvar chave ou testar sem MACUXIERP_CHAVE_IA', async () => {
    const repo = criarRepoMemoria();
    const rotas = rotasPlataformaIa({ repo });

    await expect(
      chamarRota(rotas, 'PUT', CAMINHOS_IA_PLATAFORMA.provedor, {
        params: { provedor: 'chatgpt' },
        corpo: { modelo_padrao: 'gpt-4o-mini', chave_api: 'sk-proj-abc1234567890' },
        chaveIa: null,
      }),
    ).rejects.toMatchObject({ status: 503, codigo: 'COFRE_IA_INDISPONIVEL' });

    await expect(
      chamarRota(rotas, 'POST', CAMINHOS_IA_PLATAFORMA.testar, {
        params: { provedor: 'chatgpt' },
        chaveIa: null,
      }),
    ).rejects.toMatchObject({ status: 503, codigo: 'COFRE_IA_INDISPONIVEL' });
  });

  it('ativa/desativa e revoga a chave limpando metadados', async () => {
    const repo = criarRepoMemoria();
    const rotas = rotasPlataformaIa({ repo });

    await chamarRota(rotas, 'PUT', CAMINHOS_IA_PLATAFORMA.provedor, {
      params: { provedor: 'chatgpt' },
      corpo: { modelo_padrao: 'gpt-4o', chave_api: 'sk-proj-chave-teste-1234' },
    });

    const ativado = await chamarRota(rotas, 'PATCH', CAMINHOS_IA_PLATAFORMA.ativo, {
      params: { provedor: 'chatgpt' },
      corpo: { ativo: true },
    });
    expect(ativado.corpo).toMatchObject({ provedor: 'chatgpt', ativo: true });

    const revogado = await chamarRota(rotas, 'POST', CAMINHOS_IA_PLATAFORMA.revogar, {
      params: { provedor: 'chatgpt' },
    });
    expect(revogado.corpo).toMatchObject({
      provedor: 'chatgpt',
      ativo: false,
      tem_chave: false,
      chave_prefixo: null,
    });
  });

  it('testarProvedorIaHttp usa allowlist oficial e envia chave do Gemini apenas no cabeçalho (nunca na URL)', async () => {
    const chamadas: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchFake = (async (url: string | URL | Request, init?: RequestInit) => {
      chamadas.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const r = await testarProvedorIaHttp(
      { provedor: 'gemini', modelo: 'gemini-2.5-flash', chaveApi: 'AIzaSecretHeaderOnly999' },
      fetchFake,
    );
    expect(r.ok).toBe(true);
    expect(chamadas[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1');
    expect(chamadas[0]?.url).not.toContain('AIzaSecretHeaderOnly999');
    expect(chamadas[0]?.headers['x-goog-api-key']).toBe('AIzaSecretHeaderOnly999');
    expect(r.mensagem).not.toContain('AIzaSecretHeaderOnly999');
  });
});
