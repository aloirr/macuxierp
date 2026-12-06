import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { semEspacoDuro } from '@macuxierp/platform-sdk/testes';
import { LISTA_NOTAS } from '@/lib/telas/faturamento';
import { leituraDeclarada } from '@/lib/telas';
import { buscarPagina } from '@/lib/listas';
import { ListaNotasFiscais, dataRetroativaCivil, periodoAtivoNotas } from './lista-notas-fiscais';
import { TabelaNotasExpansivel } from './tabela-notas-expansivel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); } }));
vi.mock('@/app/(shell)/[modulo]/[...pagina]/acoes', () => ({ escrever: vi.fn(), ler: vi.fn() }));
vi.mock('@/lib/listas', () => ({ buscarPagina: vi.fn() }));
vi.mock('@/lib/descritor/opcoes-servidor', () => ({
  opcoesDaFonte: vi.fn(async () => [{ valor: '8a2b6c10-1d3e-4f5a-8b7c-9d0e1f2a3b4c', rotulo: 'Filial 01 · Manaus-AM' }]),
  completarComIds: vi.fn(async (_f: string, base: unknown[]) => ({ opcoes: base, falhou: false })),
}));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const F = '8a2b6c10-1d3e-4f5a-8b7c-9d0e1f2a3b4c';
const FUSO = 'America/Manaus';
const AGORA = new Date('2026-12-05T16:00:00.000Z');

describe('T-0222: ListaNotasFiscais com filtro 90 dias | 180 dias | Todas e expansão de nota_itens', () => {
  it('mantém filtro segmentado 90 dias | 180 dias | Todas (decisão explícita do Alexandre) e independência de marca ERP', async () => {
    vi.mocked(buscarPagina).mockResolvedValue({
      itens: [
        {
          id: ID,
          filial_id: F,
          cliente_id: F,
          pedido_id: F,
          ambiente: 'producao',
          serie: 1,
          numero: 4812,
          chave_acesso: '1'.repeat(44),
          status: 'autorizada',
          emitida_em: '2026-12-02T14:00:00.000Z',
          total_centavos: 462_000,
          protocolo: '113260000012345',
          c_stat: 100,
          x_motivo: 'Autorizado',
          cliente_razao_social: 'Auto Center Rio Negro Ltda',
          filial_nome: '01 · Manaus-AM',
          pedido_numero: 4690,
        },
      ],
      proximo_cursor: null,
    } as never);

    const de90 = dataRetroativaCivil(90, FUSO, AGORA);
    expect(periodoAtivoNotas(de90, undefined, FUSO, AGORA)).toBe('90');
    expect(periodoAtivoNotas(dataRetroativaCivil(180, FUSO, AGORA), undefined, FUSO, AGORA)).toBe('180');
    expect(periodoAtivoNotas(undefined, undefined, FUSO, AGORA)).toBe('todas');

    const h = semEspacoDuro(
      renderToStaticMarkup(
        await ListaNotasFiscais({
          tela: LISTA_NOTAS,
          rota: '/faturamento/notas',
          rotaDaPagina: '/faturamento/notas',
          busca: new URLSearchParams(`de=${de90}`),
          perfil: 'administrador',
          acesso: 'tok',
          fuso: FUSO,
          agora: AGORA,
        }),
      ),
    );

    expect(h).toContain('90 dias');
    expect(h).toContain('180 dias');
    expect(h).toContain('Todas');
    expect(h).toContain(`de=${de90}`);
    expect(h).toContain('aria-selected="true"');
    expect(h).toContain('4812');
    expect(h).not.toContain('Macuxi FDV');
    expect(h).not.toContain('Baixar app oficial');
  });

  it('TabelaNotasExpansivel exibe subtabela nota_itens ao expandir linha da NF-e', () => {
    const h = semEspacoDuro(
      renderToStaticMarkup(
        <TabelaNotasExpansivel
          colunas={[
            { id: 'numero', rotulo: 'NF-e' },
            { id: 'total', rotulo: 'Valor total', tipo: 'dinheiro' },
          ]}
          linhas={[
            {
              id: ID,
              numeroRotulo: 'NF-e 4812/1',
              destino: `/faturamento/notas/${ID}`,
              celulas: { numero: '4812/1', total: 'R$ 4.620,00' },
            },
          ]}
          vazio="Sem notas."
          expandidaInicial={ID}
          itensIniciais={{
            [ID]: [
              {
                sequencia: 1,
                codigo: 'PAST-4410',
                descricao: 'Pastilha Freio Diant. Cerâmica',
                unidade: 'JG',
                quantidade: 120_000,
                valor_centavos: 142_200,
                cfop: '5102',
                cst: '060',
              },
            ],
          }}
        />,
      ),
    );

    for (const t of ['Ações de NF-e 4812/1', 'Itens da NF-e 4812/1 (1)', 'PAST-4410', 'Pastilha Freio Diant. Cerâmica', '12', 'R$ 118,50', 'R$ 1.422,00', '5102 / 060']) {
      expect(h, t).toContain(t);
    }
  });

  it('leituras declaradas autorizam /v1/faturamento/notas/:id e /v1/cadastros/produtos/:id/similares', () => {
    expect(leituraDeclarada(`/v1/faturamento/notas/${ID}`)).toBeDefined();
    expect(leituraDeclarada(`/v1/cadastros/produtos/${ID}/similares?filial_id=${F}`)).toBeDefined();
  });
});
