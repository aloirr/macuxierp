import { describe, expect, it } from 'vitest';
import {
  CAMINHOS_ENTRADA,
  CodigoCest,
  CODIGO_EMPRESA_INATIVA_ENTRADA,
  CAMINHOS_ENTRADA_PLATAFORMA,
  ChaveEntrada,
  ConectorIdEntrada,
  CopiarCredencialEntrada,
  CriarCredencialEntrada,
  CredencialEntradaCriada,
  CredencialEntradaRenomeada,
  CredencialEntradaResumo,
  ConsultaConectorEntrada,
  EntidadeEntradaResumo,
  EntidadesEntradaPlataforma,
  EnvioLogEntrada,
  IdempotencyKeyEntrada,
  LIMITE_ENVIOS_LOG_ENTRADA,
  LIMITE_LOTES_PORTAL_ENTRADA,
  limparCodigoFiscal,
  LogEntradaPlataforma,
  LoteEntradaResumo,
  Ncm,
  PAYLOADS_ENTRADA,
  PortalEntradaLeitura,
  RenomearCredencialEntrada,
  PREFIXO_ENTRADA,
  PREFIXOS_ENTRADA,
  prefixoChaveEntrada,
  truncarIpEntrada,
} from './entrada';
import { PAYLOADS_HUB } from './hub-v1';
import { NomeIntegracao } from './portal-integracao';

const T = '2026-11-27T01:00:00.000Z';
const LOTE = '7c2e9a14-5d3b-4e86-9f01-3a8b64d2c7e5';
const CHAVE = 'a'.repeat(43);

describe('T-0057 (ADR 0014 §3, corte de 26/11): contrato da /v1/entrada', () => {
  it('rotas: os caminhos do Hub sob o prefixo próprio (o cliente HTTP do Conector só troca o prefixo), congelados', () => {
    expect(Object.values(CAMINHOS_ENTRADA).map((c) => `${PREFIXO_ENTRADA}${c}`)).toEqual(['/v1/entrada/lotes', '/v1/entrada/lotes/:id', '/v1/entrada/cursores/:entidade', '/v1/entrada/sinal']);
    expect(PREFIXOS_ENTRADA).toEqual(['/v1/entrada', '/entrada/v1']);
    expect(Object.isFrozen(CAMINHOS_ENTRADA)).toBe(true);
    expect(Object.isFrozen(CAMINHOS_ENTRADA_PLATAFORMA)).toBe(true);
  });

  it('ADR 0024 §1 (RN-CORE-42): copiar é POST sob a credencial e o corpo da rota não aceita a senha nem campo a mais', () => {
    expect(CAMINHOS_ENTRADA_PLATAFORMA.copiar).toBe(`${CAMINHOS_ENTRADA_PLATAFORMA.credencial}/copiar`);
    expect(CopiarCredencialEntrada.safeParse({ conector_id: 'erp-cliente' }).success).toBe(true);
    expect(CopiarCredencialEntrada.safeParse({ conector_id: 'erp-cliente', senha: 'x' }).success).toBe(false);
    expect(CopiarCredencialEntrada.safeParse({}).success).toBe(false);
  });

  it('conector_id e Idempotency-Key: formato fechado, sem espaço nem controle', () => {
    expect(ConectorIdEntrada.safeParse('thathyany-erp').success).toBe(true);
    expect(ConectorIdEntrada.safeParse('a'.repeat(100)).success).toBe(true);
    for (const x of ['', ' a', 'a b', 'a'.repeat(101), 'a\nb', '-a']) expect(ConectorIdEntrada.safeParse(x).success).toBe(false);
    expect(IdempotencyKeyEntrada.safeParse('lote:produto:2026-11-27T01:00:00Z').success).toBe(true);
    for (const x of ['', 'curta', 'a b', 'x'.repeat(129)]) expect(IdempotencyKeyEntrada.safeParse(x).success).toBe(false);
  });

  it('chave: 32 bytes em base64url (43 caracteres); o prefixo exibido tem 8', () => {
    expect(ChaveEntrada.safeParse(CHAVE).success).toBe(true);
    expect(ChaveEntrada.safeParse('a'.repeat(42)).success).toBe(false);
    expect(ChaveEntrada.safeParse(`${'a'.repeat(42)}=`).success).toBe(false);
    expect(prefixoChaveEntrada(`abcdefgh${'z'.repeat(35)}`)).toBe('abcdefgh');
  });

  it('portal: o corpo de criar a credencial é fechado', () => {
    expect(CriarCredencialEntrada.parse({ conector_id: 'thathyany-erp' })).toEqual({ conector_id: 'thathyany-erp' });
    expect(CriarCredencialEntrada.safeParse({ conector_id: 'x y' }).success).toBe(false);
    expect(CriarCredencialEntrada.safeParse({ conector_id: 'abc', extra: 1 }).success).toBe(false);
  });

  it('a chave aparece só na resposta da criação; o resumo nunca leva chave nem hash', () => {
    expect(CredencialEntradaCriada.parse({ conector_id: 'abc', chave: CHAVE, prefixo: 'aaaaaaaa', criada_em: T })).toMatchObject({ chave: CHAVE });
    const resumo = { conector_id: 'abc', prefixo: 'aaaaaaaa', criada_em: T, revogada_em: null };
    expect(CredencialEntradaResumo.parse(resumo)).toEqual(resumo);
    expect(CredencialEntradaResumo.safeParse({ ...resumo, chave: CHAVE }).success).toBe(false);
    expect(CredencialEntradaResumo.safeParse({ ...resumo, chave_hmac: 'x' }).success).toBe(false);
    // T-0166 (IN2): o ultimo_uso_em volta (o "Testar conexão" o mostra) e o nome é editável; nulos valem
    const novo = { ...resumo, nome: 'ERP do cliente', ultimo_uso_em: T };
    expect(CredencialEntradaResumo.parse(novo)).toEqual(novo);
    expect(CredencialEntradaResumo.parse({ ...resumo, nome: null, ultimo_uso_em: null })).toMatchObject({ nome: null, ultimo_uso_em: null });
    expect(CredencialEntradaResumo.safeParse({ ...resumo, ultimo_uso_em: 'ontem' }).success).toBe(false);
  });

  it('T-0166: nome da integração (1 a 80, sem espaço nas pontas nem caractere de controle), no criar e no renomear', () => {
    expect(NomeIntegracao.parse('  ERP Matriz  ')).toBe('ERP Matriz');
    expect(NomeIntegracao.parse('x'.repeat(80))).toHaveLength(80);
    for (const nome of ['', '   ', 'x'.repeat(81), 'a\nb', 'a\tb', 'a\u007fb']) expect(NomeIntegracao.safeParse(nome).success).toBe(false);
    expect(CriarCredencialEntrada.parse({ conector_id: 'abc' })).toEqual({ conector_id: 'abc' });
    expect(CriarCredencialEntrada.parse({ conector_id: 'abc', nome: ' Loja ' })).toEqual({ conector_id: 'abc', nome: 'Loja' });
    expect(RenomearCredencialEntrada.safeParse({ conector_id: 'abc' }).success).toBe(false);
    expect(RenomearCredencialEntrada.safeParse({ conector_id: 'abc', nome: 'Loja', outro: 1 }).success).toBe(false);
    expect(CredencialEntradaRenomeada.parse({ conector_id: 'abc', nome: 'Loja' })).toEqual({ conector_id: 'abc', nome: 'Loja' });
  });

  it('T-0166: janela Entidades e Visualizar log da entrada, só contagens e códigos', () => {
    const linha = { entidade: 'catalogo_no', ultima_carga_em: T, lotes: 2, registros: 10, aceitos: 8, com_erro: 2, recebendo: false, ultimo_lote: { id: LOTE, estado: 'concluido_com_erros', erro_codigo: null, em: T } };
    const janela = { lido_em: T, conector_id: 'abc', credencial_ativa: true, entidades: [linha, { ...linha, entidade: 'produto', ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0, com_erro: 0, ultimo_lote: null }] };
    expect(EntidadesEntradaPlataforma.parse(janela)).toEqual(janela);
    expect(EntidadeEntradaResumo.safeParse({ ...linha, aceitos: 11 }).success).toBe(false);
    expect(EntidadeEntradaResumo.safeParse({ ...linha, entidade: 'titulo' }).success).toBe(false);
    expect(EntidadeEntradaResumo.safeParse({ ...linha, ultimo_lote: { ...linha.ultimo_lote, erro_codigo: 'Mensagem livre' } }).success).toBe(false);
    expect(EntidadesEntradaPlataforma.safeParse({ ...janela, entidades: Array(12).fill(linha) }).success).toBe(false);
    const envio = { id: LOTE, em: T, estado: 'processando', registros: 5, aceitos: null, com_erro: 0, erro_codigo: null, concluido_em: null };
    expect(LogEntradaPlataforma.parse({ envios: [envio] })).toEqual({ envios: [envio] });
    expect(EnvioLogEntrada.safeParse({ ...envio, aceitos: 6 }).success).toBe(false);
    expect(EnvioLogEntrada.safeParse({ ...envio, external_id: 'x' }).success).toBe(false);
    expect(LogEntradaPlataforma.safeParse({ envios: Array(LIMITE_ENVIOS_LOG_ENTRADA + 1).fill(envio) }).success).toBe(false);
    expect(ConsultaConectorEntrada.safeParse({}).success).toBe(false);
    expect(CAMINHOS_ENTRADA_PLATAFORMA).toMatchObject({ nome: '/empresas/:id/entrada/credencial/nome', entidades: '/empresas/:id/entrada/entidades', log: '/empresas/:id/entrada/entidades/:entidade/log' });
  });

  it('leitura do portal: credenciais, último sinal e até 50 lotes recentes, só contagens', () => {
    const lote = { lote_id: LOTE, entidade: 'produto', modo: 'delta', status: 'concluido_com_erros', recebidos: 10, com_erro: 2, recebido_em: T, concluido_em: T };
    expect(LoteEntradaResumo.parse(lote)).toEqual(lote);
    expect(LoteEntradaResumo.parse({ ...lote, conector_id: 'loja-1' })).toMatchObject({ conector_id: 'loja-1' });
    expect(CredencialEntradaResumo.parse({ conector_id: 'loja-1', prefixo: 'aaaaaaaa', criada_em: T, revogada_em: null, ultimo_sinal_em: T, ultimo_lote_em: null })).toMatchObject({ ultimo_sinal_em: T, ultimo_lote_em: null });
    expect(LoteEntradaResumo.safeParse({ ...lote, com_erro: 11 }).success).toBe(false);
    expect(LoteEntradaResumo.safeParse({ ...lote, entidade: 'titulo' }).success).toBe(false);
    const leitura = { credenciais: [], ultimo_sinal: null, lotes: Array.from({ length: LIMITE_LOTES_PORTAL_ENTRADA }, () => lote) };
    expect(PortalEntradaLeitura.parse(leitura).lotes).toHaveLength(50);
    expect(PortalEntradaLeitura.safeParse({ ...leitura, lotes: [...leitura.lotes, lote] }).success).toBe(false);
    expect(PortalEntradaLeitura.parse({ ...leitura, ultimo_sinal: { em: T, versao_conector: '1.5.0', conector_id: 'abc' } }).ultimo_sinal).toMatchObject({ versao_conector: '1.5.0' });
  });

  it('IP de origem truncado (ADR 0014 §3): /24 no IPv4, /48 no IPv6; fora do formato = null', () => {
    expect(truncarIpEntrada('200.150.33.77')).toBe('200.150.33.0/24');
    expect(truncarIpEntrada('::ffff:10.1.2.3')).toBe('10.1.2.0/24');
    expect(truncarIpEntrada('2804:14C:65a1:4000::1')).toBe('2804:14c:65a1::/48');
    expect(truncarIpEntrada('2804::1')).toBe('2804:0:0::/48');
    expect(truncarIpEntrada('::1')).toBe('0:0:0::/48');
    for (const x of ['', 'abc', '300.1.1.1', '1.2.3', '2804:::1', '1:2:3:4:5:6:7:8:9', null, undefined]) expect(truncarIpEntrada(x)).toBeNull();
  });

  it('códigos de erro do envelope em MAIÚSCULAS (UPPER_SNAKE), como os do ErroApi', () => {
    expect(CODIGO_EMPRESA_INATIVA_ENTRADA).toMatch(/^[A-Z][A-Z0-9_]+$/);
  });

  it('decisão 40 B (D1/D2): filial com crt e produto com ncm opcionais, só na entrada; o Hub do FDV não muda', () => {
    const filial = { external_id: 'F1', ativo: true, codigo: '01', nome: 'Matriz' };
    const produto = { external_id: 'P1', ativo: true, sku: 'SKU-1', nome: 'Produto', unidade: 'UN' };
    expect(PAYLOADS_ENTRADA.filial.parse(filial)).toEqual(filial);
    expect(PAYLOADS_ENTRADA.filial.parse({ ...filial, crt: '3' })).toMatchObject({ crt: '3' });
    for (const crt of ['0', '5', 3, '']) expect(PAYLOADS_ENTRADA.filial.safeParse({ ...filial, crt }).success).toBe(false);
    expect(PAYLOADS_ENTRADA.produto.parse(produto)).toEqual(produto);
    expect(PAYLOADS_ENTRADA.produto.parse({ ...produto, ncm: '22030000' })).toMatchObject({ ncm: '22030000' });
    for (const ncm of ['2203', 22030000, '']) expect(PAYLOADS_ENTRADA.produto.safeParse({ ...produto, ncm }).success).toBe(false);
    expect(Object.keys(PAYLOADS_ENTRADA)).toEqual(Object.keys(PAYLOADS_HUB));
    expect(PAYLOADS_ENTRADA.vendedor).toBe(PAYLOADS_HUB.vendedor);
    expect(PAYLOADS_HUB.filial.parse({ ...filial, crt: '3' })).not.toHaveProperty('crt');
    expect(PAYLOADS_HUB.produto.parse({ ...produto, ncm: '22030000' })).not.toHaveProperty('ncm');
  });

  it('recebe regime de PIS/COFINS e CEST na entrada sem ampliar o contrato do Hub', () => {
    const filial = { external_id: 'F1', ativo: true, codigo: '01', nome: 'Matriz', crt: '3' };
    const produto = { external_id: 'P1', ativo: true, sku: 'SKU-1', nome: 'Produto', unidade: 'UN', ncm: '22030000' };
    for (const regime_pis_cofins of ['cumulativo', 'nao_cumulativo']) {
      expect(PAYLOADS_ENTRADA.filial.parse({ ...filial, regime_pis_cofins })).toMatchObject({ regime_pis_cofins });
    }
    expect(PAYLOADS_ENTRADA.filial.safeParse({ ...filial, regime_pis_cofins: 'outro' }).success).toBe(false);
    expect(PAYLOADS_ENTRADA.produto.parse({ ...produto, cest: '0302100' })).toMatchObject({ cest: '0302100' });
    for (const cest of ['030210', 302100]) {
      expect(PAYLOADS_ENTRADA.produto.safeParse({ ...produto, cest }).success).toBe(false);
    }
    expect(PAYLOADS_HUB.filial.parse({ ...filial, regime_pis_cofins: 'cumulativo' })).not.toHaveProperty('regime_pis_cofins');
    expect(PAYLOADS_HUB.produto.parse({ ...produto, cest: '0302100' })).not.toHaveProperty('cest');
  });

  it('RN-CAD-04 (T-0145b, decisão C2): NCM e CEST com ou sem máscara; grava só os dígitos, com a limpeza da carga', () => {
    const produto = { external_id: 'P1', ativo: true, sku: 'SKU-1', nome: 'Produto', unidade: 'UN' };
    for (const [ncm, esperado] of [['2106.90.30', '21069030'], ['2106-90-30', '21069030'], [' 2106 90 30 ', '21069030']]) {
      expect(PAYLOADS_ENTRADA.produto.parse({ ...produto, ncm })).toMatchObject({ ncm: esperado });
    }
    // CEST de 7 dígitos: o zero à esquerda fica (string)
    for (const [cest, esperado] of [['21.069.00', '2106900'], ['2106900', '2106900'], ['03.021.00', '0302100']]) {
      expect(PAYLOADS_ENTRADA.produto.parse({ ...produto, ncm: '2203.00.00', cest })).toMatchObject({ ncm: '22030000', cest: esperado });
    }
    // máscara inválida continua recusada: letra, outro separador, tamanho errado depois de limpar, só máscara
    for (const ncm of ['2106.90.3A', '2106/90/30', '2106.90.300', '2106.90', '..', ' ']) {
      expect(PAYLOADS_ENTRADA.produto.safeParse({ ...produto, ncm }).success).toBe(false);
    }
    for (const cest of ['21.069.0X', '21.069.000', '2.106.9', '21_069_00', '-']) {
      expect(PAYLOADS_ENTRADA.produto.safeParse({ ...produto, cest }).success).toBe(false);
    }
    // a limpeza do SDK tira só ponto, hífen e espaço, como a carga (modules/cadastros/domain/carga/mapear.ts)
    expect(limparCodigoFiscal(' 21.06-90 30 ')).toBe('21069030');
    expect(limparCodigoFiscal('21/06')).toBe('21/06');
    // Ncm e CodigoCest seguem estritos (a forma gravada)
    expect(Ncm.safeParse('2106.90.30').success).toBe(false);
    expect(CodigoCest.safeParse('21.069.00').success).toBe(false);
  });
});
