'use client';
import { FUSOS_BRASIL } from '@macuxierp/core/web';
import {
  DOMINIO_BASE_MACUXI,
  SENHA_MAXIMA,
  UFS,
  fusoSugeridoPorUf,
  regrasDescumpridas,
  valorAnual,
  valorMensal,
  type EmpresaPlataforma,
  type ModoInicioAssinatura,
  type Plano,
} from '@macuxierp/platform-sdk';
import { AsteriscoObrigatorio, RegiaoErros } from '@macuxierp/ui';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from 'react';
import {
  consultarCnpjPlataformaAcao,
  criarEmpresaAcao,
  criarEmpresaComPlanoAcao,
} from '@/lib/acoes-cliente';
import { buscarCepNoCliente, cepCompleto, textoSucessoCep } from '@/lib/cep';
import { alternarIsentoNoFormulario } from '@/lib/ie-isento';
import {
  ETAPAS_NOVA_EMPRESA_ERP,
  OPCOES_MODO_INICIO,
  OPCOES_REGIME_TRIBUTARIO,
  criarEstadoInicialNovaEmpresa,
  etapaDoCampoErro,
  formatarReaisCentavos,
  mascararCepInput,
  mascararCnpjInput,
  montarCorpoCriarEmpresaComPlano,
  normalizarEntradaSubdominio,
  normalizarIdentificadorUsuario,
  planosCatalogoVisiveis,
  resumoFinanceiroPlano,
  rotulosModulosDoPlano,
  sugerirSubdominio,
  validarEtapa1NovaEmpresa,
  validarEtapa2NovaEmpresa,
  validarEtapa3NovaEmpresa,
  type EstadoNovaEmpresaErp,
  type EtapaNovaEmpresaErp,
} from './nova-empresa-helpers';

export interface ControleRodapeNovaEmpresa {
  etapa: EtapaNovaEmpresaErp;
  pendente: boolean;
  avancar: () => void;
  voltar: () => void;
}

export interface PropsFormularioEmpresa {
  chaveInicial: string;
  planos?: readonly Plano[];
  podeUsarPiloto?: boolean;
  emJanela?: boolean;
  idForm?: string;
  estadoInicial?: Partial<EstadoNovaEmpresaErp>;
  aoAlterar?: (alterado: boolean) => void;
  aoMudarPendente?: (pendente: boolean) => void;
  aoAtualizarRodape?: (controle: ControleRodapeNovaEmpresa) => void;
  aoCriar?: (empresa: EmpresaPlataforma) => void;
  acaoCriarComPlano?: typeof criarEmpresaComPlanoAcao;
  acaoConsultarCnpj?: typeof consultarCnpjPlataformaAcao;
  /** Mantido apenas para retrocompatibilidade de testes que passam a ação legada sem catálogo de planos. */
  acaoCriar?: typeof criarEmpresaAcao;
}

function senhaAtendeRegraGlobal(senha: string): { tamanho: boolean; letra: boolean; especial: boolean } {
  const faltas = new Set(regrasDescumpridas(senha));
  return {
    tamanho: !faltas.has('caracteres'),
    letra: !faltas.has('letra'),
    especial: !faltas.has('especial'),
  };
}

export function FormularioEmpresa({
  chaveInicial,
  planos = [],
  podeUsarPiloto = false,
  emJanela = false,
  idForm,
  estadoInicial,
  aoAlterar,
  aoMudarPendente,
  aoAtualizarRodape,
  aoCriar,
  acaoCriarComPlano = criarEmpresaComPlanoAcao,
  acaoConsultarCnpj = consultarCnpjPlataformaAcao,
  acaoCriar,
}: PropsFormularioEmpresa) {
  const planosVisiveis = useMemo(() => planosCatalogoVisiveis(planos), [planos]);
  const [chave, setChave] = useState(chaveInicial);
  const [pedidoId, setPedidoId] = useState(() => crypto.randomUUID());
  const [s, setS] = useState<EstadoNovaEmpresaErp>(() => ({
    ...criarEstadoInicialNovaEmpresa(planosVisiveis),
    ...estadoInicial,
  }));
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState('');
  const [avisoReceita, setAvisoReceita] = useState('');
  const [erroReceita, setErroReceita] = useState('');
  const [buscandoReceita, setBuscandoReceita] = useState(false);
  const [avisoCep, setAvisoCep] = useState('');
  const [erroCep, setErroCep] = useState('');
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [pendente, iniciar] = useTransition();
  const enviandoRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const etapaAnteriorRef = useRef<EtapaNovaEmpresaErp>(s.etapa);

  useEffect(() => {
    if (etapaAnteriorRef.current === s.etapa) return;
    etapaAnteriorRef.current = s.etapa;
    const form = formRef.current;
    const corpo = form?.closest('[data-corpo-dialogo]') as HTMLElement | null;
    if (corpo) corpo.scrollTop = 0;
    const primeiro = form?.querySelector<HTMLElement>(
      'input:not([disabled]):not([type="hidden"]), select:not([disabled])',
    );
    primeiro?.focus?.({ preventScroll: true });
  }, [s.etapa]);

  useEffect(() => {
    if (!podeUsarPiloto && s.modo_inicio === 'piloto') {
      setS((atual) => ({ ...atual, modo_inicio: 'ativa' }));
    }
  }, [podeUsarPiloto, s.modo_inicio]);

  useEffect(() => {
    if (!s.plano_id && planosVisiveis.length > 0) {
      const padrao = planosVisiveis.find((p) => p.codigo === 'profissional') ?? planosVisiveis[0];
      if (padrao) setS((atual) => (atual.plano_id ? atual : { ...atual, plano_id: padrao.id }));
    }
  }, [planosVisiveis, s.plano_id]);

  const alterado = Boolean(
    s.cnpj.trim() ||
      s.razao_social.trim() ||
      s.nome_fantasia.trim() ||
      s.slug_subdominio.trim() ||
      s.cep.trim() ||
      s.logradouro.trim() ||
      s.admin_nome.trim() ||
      s.admin_usuario.trim() ||
      s.admin_senha,
  );

  useEffect(() => {
    aoAlterar?.(alterado);
  }, [alterado, aoAlterar]);

  useEffect(() => {
    aoMudarPendente?.(pendente);
  }, [pendente, aoMudarPendente]);

  const limparCampoErro = useCallback((...nomes: string[]) => {
    setCampos((atual) => {
      let mudou = false;
      const prox = { ...atual };
      for (const n of nomes) {
        if (prox[n]) {
          delete prox[n];
          mudou = true;
        }
      }
      return mudou ? prox : atual;
    });
  }, []);

  const consultarReceita = useCallback(async () => {
    const dig = s.cnpj.replace(/\D/g, '');
    if (dig.length !== 14) {
      setCampos((c) => ({ ...c, cnpj: 'Informe os 14 dígitos do CNPJ antes de consultar.' }));
      return;
    }
    setBuscandoReceita(true);
    setErroReceita('');
    setAvisoReceita('');
    limparCampoErro('cnpj');
    try {
      const r = await acaoConsultarCnpj(dig);
      if (!r.ok) {
        setErroReceita(r.erro || r.campos.cnpj || 'Não foi possível consultar o CNPJ na Receita.');
        return;
      }
      const d = r.valor;
      setS((atual) => {
        const razao = d.razao_social || atual.razao_social;
        const fantasia = d.nome_fantasia || atual.nome_fantasia;
        const uf = d.uf || atual.uf;
        const crt: '1' | '2' | '3' | '4' =
          d.regime_receita === 'mei' ? '4' : d.regime_receita === 'normal' ? '3' : '1';
        const subSugerido =
          !atual.subdominio_editado && !atual.slug_subdominio
            ? sugerirSubdominio(fantasia || razao)
            : atual.slug_subdominio;
        return {
          ...atual,
          razao_social: razao,
          nome_fantasia: fantasia,
          crt,
          regime_receita: d.regime_receita ?? atual.regime_receita,
          porte: d.porte ?? atual.porte,
          cnae_principal: d.cnae_principal ?? atual.cnae_principal,
          cnae_secundarios: d.cnae_secundarios ?? atual.cnae_secundarios,
          situacao_cadastral: d.situacao_cadastral ?? atual.situacao_cadastral,
          situacao_cadastral_data: d.data_situacao_cadastral ?? atual.situacao_cadastral_data,
          data_abertura: d.data_abertura ?? atual.data_abertura,
          natureza_juridica: d.natureza_juridica ?? atual.natureza_juridica,
          fonte_receita: d.fonte,
          consultado_em: d.consultado_em,
          email_fiscal: d.email ?? atual.email_fiscal,
          telefone: d.telefone ?? atual.telefone,
          cep: d.cep ? mascararCepInput(d.cep) : atual.cep,
          logradouro: d.logradouro ?? atual.logradouro,
          numero: d.numero ?? atual.numero,
          complemento: d.complemento ?? atual.complemento,
          bairro: d.bairro ?? atual.bairro,
          municipio: d.municipio ?? atual.municipio,
          municipio_ibge: d.municipio_ibge ?? atual.municipio_ibge,
          uf,
          fuso: d.fuso_sugerido || fusoSugeridoPorUf(uf),
          slug_subdominio: subSugerido,
        };
      });
      limparCampoErro('razao_social', 'uf', 'cep', 'municipio_ibge', 'slug_subdominio');
      if (d.numero?.trim()) limparCampoErro('numero');
      setAvisoReceita(
        d.situacao_cadastral
          ? `Dados preenchidos pela Receita (${d.situacao_cadastral}).`
          : 'Dados preenchidos pela Receita.',
      );
    } finally {
      setBuscandoReceita(false);
    }
  }, [acaoConsultarCnpj, limparCampoErro, s.cnpj]);

  const consultarCep = useCallback(
    async (cepTexto?: string) => {
      const alvo = cepTexto ?? s.cep;
      if (!cepCompleto(alvo)) {
        setErroCep('Informe um CEP com 8 dígitos.');
        return;
      }
      setBuscandoCep(true);
      setErroCep('');
      setAvisoCep('');
      limparCampoErro('cep');
      try {
        const r = await buscarCepNoCliente(alvo, { portal: true });
        if (!r.ok) {
          setErroCep(r.erro);
          return;
        }
        const e = r.endereco;
        setS((atual) => {
          const uf = e.uf || atual.uf;
          return {
            ...atual,
            cep: mascararCepInput(e.cep),
            logradouro: e.logradouro || atual.logradouro,
            bairro: e.bairro || atual.bairro,
            municipio: e.municipio || atual.municipio,
            municipio_ibge: e.municipio_ibge || atual.municipio_ibge,
            uf,
            fuso: fusoSugeridoPorUf(uf),
          };
        });
        limparCampoErro('municipio_ibge', 'uf');
        setAvisoCep(textoSucessoCep(e));
      } finally {
        setBuscandoCep(false);
      }
    },
    [limparCampoErro, s.cep],
  );

  const avancar = useCallback(() => {
    setErro('');
    if (s.etapa === 1) {
      const e1 = validarEtapa1NovaEmpresa(s);
      if (Object.keys(e1).length > 0) {
        setCampos(e1);
        setErro('Revise os campos destacados antes de continuar.');
        return;
      }
      setCampos({});
      setS((atual) => ({ ...atual, etapa: 2 }));
      return;
    }
    if (s.etapa === 2) {
      if (planosVisiveis.length > 0) {
        const e2 = validarEtapa2NovaEmpresa(s, planosVisiveis);
        if (Object.keys(e2).length > 0) {
          setCampos(e2);
          setErro('Selecione um plano válido antes de continuar.');
          return;
        }
      }
      setCampos({});
      setS((atual) => ({ ...atual, etapa: 3 }));
    }
  }, [planosVisiveis, s]);

  const voltar = useCallback(() => {
    setErro('');
    setCampos({});
    setS((atual) => ({
      ...atual,
      etapa: atual.etapa === 3 ? 2 : 1,
    }));
  }, []);

  useEffect(() => {
    aoAtualizarRodape?.({
      etapa: s.etapa,
      pendente,
      avancar,
      voltar,
    });
  }, [aoAtualizarRodape, avancar, pendente, s.etapa, voltar]);

  const planoAtual = useMemo(
    () => planosVisiveis.find((p) => p.id === s.plano_id) ?? null,
    [planosVisiveis, s.plano_id],
  );
  const resumoPlano = useMemo(() => resumoFinanceiroPlano(planoAtual, s), [planoAtual, s]);

  const enviar = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    if (s.etapa < 3) {
      avancar();
      return;
    }
    if (enviandoRef.current) return;
    const e1 = validarEtapa1NovaEmpresa(s);
    if (Object.keys(e1).length > 0) {
      setCampos(e1);
      setS((atual) => ({ ...atual, etapa: 1 }));
      setErro('Revise os dados cadastrais antes de criar a empresa.');
      return;
    }
    if (planosVisiveis.length > 0) {
      const e2 = validarEtapa2NovaEmpresa(s, planosVisiveis);
      if (Object.keys(e2).length > 0) {
        setCampos(e2);
        setS((atual) => ({ ...atual, etapa: 2 }));
        setErro('Selecione um plano válido antes de criar a empresa.');
        return;
      }
    }
    const e3 = validarEtapa3NovaEmpresa(s);
    if (Object.keys(e3).length > 0) {
      setCampos(e3);
      setErro('Revise os dados do administrador antes de criar a empresa.');
      return;
    }

    setCampos({});
    setErro('');
    enviandoRef.current = true;
    iniciar(async () => {
      try {
        if (planosVisiveis.length > 0 && s.plano_id) {
          const corpo = montarCorpoCriarEmpresaComPlano(s, planosVisiveis, pedidoId, { podeUsarPiloto });
          const r = await acaoCriarComPlano(corpo, chave);
          if (r.ok) {
            aoAlterar?.(false);
            aoCriar?.(r.valor.empresa);
            return;
          }
          setCampos(r.campos);
          const etapaErro = etapaDoCampoErro(r.campos);
          if (etapaErro) setS((atual) => ({ ...atual, etapa: etapaErro }));
          setErro(r.erro || 'Não foi possível criar a empresa.');
          if (r.chaveNova) {
            setChave(crypto.randomUUID());
            setPedidoId(crypto.randomUUID());
          }
          return;
        }
        if (acaoCriar) {
          const r = await acaoCriar(
            { codigo: s.slug_subdominio.trim() || '', nome: s.razao_social.trim(), fuso: s.fuso },
            chave,
          );
          if (r.ok) {
            aoAlterar?.(false);
            aoCriar?.(r.valor);
            return;
          }
          setCampos(r.campos);
          setErro(r.erro || 'Não foi possível criar a empresa.');
          if (r.chaveNova) setChave(crypto.randomUUID());
          return;
        }
        setErro('Planos indisponíveis no momento. Tente novamente em instantes.');
      } finally {
        enviandoRef.current = false;
      }
    });
  };

  const opcoesModo = podeUsarPiloto
    ? OPCOES_MODO_INICIO
    : OPCOES_MODO_INICIO.filter((o) => !o.apenasSuperadmin);

  const temUsuarioExtra = Boolean(planoAtual?.adicionais.some((a) => a.codigo === 'usuario_extra'));
  const temFilialExtra = Boolean(planoAtual?.adicionais.some((a) => a.codigo === 'filial_extra'));
  const temFdvAvulso = Boolean(planoAtual?.adicionais.some((a) => a.codigo === 'integracao_fdv'));
  const ehComboFdv = planoAtual?.modalidade === 'combo_fdv';
  const regrasSenha = senhaAtendeRegraGlobal(s.admin_senha);

  const listaErros = Object.values(campos).filter(Boolean);

  return (
    <form
      ref={formRef}
      id={idForm}
      method="post"
      onSubmit={enviar}
      noValidate
      className="nova-empresa-wizard"
      data-etapa={s.etapa}
    >
      {/* Indicador horizontal das 3 etapas ocupando 100% da largura útil */}
      <nav aria-label="Etapas do cadastro de empresa" className="wizard-etapas">
        {ETAPAS_NOVA_EMPRESA_ERP.map((etapaItem) => {
          const ativa = s.etapa === etapaItem.numero;
          const concluida = s.etapa > etapaItem.numero;
          const clicavel = concluida && !pendente;
          return (
            <button
              key={etapaItem.numero}
              type="button"
              className={`wizard-etapa${ativa ? ' is-ativa' : ''}${concluida ? ' is-concluida' : ''}`}
              aria-current={ativa ? 'step' : undefined}
              disabled={!clicavel}
              onClick={() => {
                if (clicavel) {
                  setErro('');
                  setCampos({});
                  setS((atual) => ({ ...atual, etapa: etapaItem.numero }));
                }
              }}
            >
              <span className="wizard-etapa-num" aria-hidden="true">
                {concluida ? '✓' : etapaItem.numero}
              </span>
              <span className="wizard-etapa-titulo">{etapaItem.titulo}</span>
            </button>
          );
        })}
      </nav>

      {/* ETAPA 1 — Dados e Endereço */}
      {s.etapa === 1 && (
        <div className="formulario" data-testid="nova-empresa-etapa-1">
          <div className="campo campo-col-5">
            <label htmlFor="ne-cnpj">
              CNPJ<AsteriscoObrigatorio />
            </label>
            <div className="campo-com-botao">
              <input
                id="ne-cnpj"
                name="cnpj"
                inputMode="numeric"
                required
                aria-required="true"
                placeholder="00.000.000/0000-00"
                maxLength={18}
                value={s.cnpj}
                onChange={(e) => {
                  setS((atual) => ({ ...atual, cnpj: mascararCnpjInput(e.target.value) }));
                  limparCampoErro('cnpj');
                  setErroReceita('');
                }}
                aria-invalid={campos.cnpj ? true : undefined}
                aria-describedby={campos.cnpj ? 'erro-ne-cnpj' : undefined}
              />
              <button
                type="button"
                className="mx-botao-secundario"
                disabled={buscandoReceita || pendente}
                onClick={() => void consultarReceita()}
              >
                {buscandoReceita ? 'Consultando…' : 'Consultar Receita'}
              </button>
            </div>
            {campos.cnpj && <span id="erro-ne-cnpj" className="erro-campo">{campos.cnpj}</span>}
            {!campos.cnpj && erroReceita && <span className="erro-campo">{erroReceita}</span>}
            {!campos.cnpj && !erroReceita && avisoReceita && <span className="apoio">{avisoReceita}</span>}
          </div>

          <label className="campo campo-col-4">
            <span>Razão social<AsteriscoObrigatorio /></span>
            <input
              name="razao_social"
              maxLength={150}
              required
              aria-required="true"
              value={s.razao_social}
              onChange={(e) => {
                const valor = e.target.value;
                setS((atual) => ({
                  ...atual,
                  razao_social: valor,
                  slug_subdominio:
                    !atual.subdominio_editado && !atual.nome_fantasia.trim()
                      ? sugerirSubdominio(valor)
                      : atual.slug_subdominio,
                }));
                limparCampoErro('razao_social');
              }}
              aria-invalid={campos.razao_social ? true : undefined}
              aria-describedby={campos.razao_social ? 'erro-ne-razao' : undefined}
            />
            {campos.razao_social && (
              <span id="erro-ne-razao" className="erro-campo">
                {campos.razao_social}
              </span>
            )}
          </label>

          <label className="campo campo-col-3">
            <span>Nome fantasia</span>
            <input
              name="nome_fantasia"
              maxLength={150}
              value={s.nome_fantasia}
              onChange={(e) => {
                const valor = e.target.value;
                setS((atual) => ({
                  ...atual,
                  nome_fantasia: valor,
                  slug_subdominio: !atual.subdominio_editado
                    ? sugerirSubdominio(valor || atual.razao_social)
                    : atual.slug_subdominio,
                }));
              }}
            />
          </label>

          <label className="campo campo-col-3">
            <span>Regime tributário<AsteriscoObrigatorio /></span>
            <select
              name="crt"
              required
              aria-required="true"
              value={s.crt}
              onChange={(e) => {
                const val = e.target.value as '1' | '2' | '3' | '4';
                const opc = OPCOES_REGIME_TRIBUTARIO.find((o) => o.valor === val);
                setS((atual) => ({
                  ...atual,
                  crt: val,
                  regime_receita: opc?.regimeReceita ?? atual.regime_receita,
                }));
              }}
            >
              {OPCOES_REGIME_TRIBUTARIO.map((o) => (
                <option key={o.valor} value={o.valor}>
                  {o.rotulo}
                </option>
              ))}
            </select>
          </label>

          <label className="campo campo-col-2">
            <span>Porte</span>
            <input
              name="porte"
              maxLength={60}
              placeholder="ME, EPP, Demais"
              value={s.porte}
              onChange={(e) => setS((atual) => ({ ...atual, porte: e.target.value }))}
            />
          </label>

          <label className="campo campo-col-2">
            <span>CNAE principal</span>
            <input
              name="cnae_principal"
              inputMode="numeric"
              maxLength={10}
              placeholder="4530701"
              value={s.cnae_principal}
              onChange={(e) => {
                setS((atual) => ({ ...atual, cnae_principal: e.target.value }));
                limparCampoErro('cnae_principal');
              }}
              aria-invalid={campos.cnae_principal ? true : undefined}
              aria-describedby={campos.cnae_principal ? 'erro-ne-cnae' : undefined}
            />
            {campos.cnae_principal && (
              <span id="erro-ne-cnae" className="erro-campo">
                {campos.cnae_principal}
              </span>
            )}
          </label>

          <div className="campo campo-col-3">
            <div className="rotulo-com-caixa">
              <label htmlFor="ne-ie">Inscrição estadual</label>
              <label className="caixa-inline">
                <input
                  type="checkbox"
                  className="mx-checkbox"
                  checked={s.ie_isento}
                  onChange={(e) => {
                    const res = alternarIsentoNoFormulario(
                      { ie: s.ie },
                      e.target.checked,
                      s.ie_anterior,
                      false,
                    );
                    setS((atual) => ({
                      ...atual,
                      ie_isento: e.target.checked,
                      ie: res.proximo.ie ?? '',
                      ie_anterior: res.novaIeAnterior,
                    }));
                    limparCampoErro('ie');
                  }}
                />
                <span>Isento</span>
              </label>
            </div>
            <input
              id="ne-ie"
              name="ie"
              maxLength={20}
              disabled={s.ie_isento}
              value={s.ie}
              onChange={(e) => {
                setS((atual) => ({ ...atual, ie: e.target.value }));
                limparCampoErro('ie');
              }}
              aria-invalid={campos.ie ? true : undefined}
              aria-describedby={campos.ie ? 'erro-ne-ie' : undefined}
            />
            {campos.ie && (
              <span id="erro-ne-ie" className="erro-campo">
                {campos.ie}
              </span>
            )}
          </div>

          <label className="campo campo-col-2">
            <span>Inscrição municipal</span>
            <input
              name="inscricao_municipal"
              maxLength={20}
              value={s.inscricao_municipal}
              onChange={(e) => setS((atual) => ({ ...atual, inscricao_municipal: e.target.value }))}
            />
          </label>

          <label className="campo campo-col-4">
            <span>E-mail fiscal / NF-e</span>
            <input
              name="email_fiscal"
              type="email"
              maxLength={254}
              placeholder="fiscal@empresa.com.br"
              value={s.email_fiscal}
              onChange={(e) => {
                setS((atual) => ({ ...atual, email_fiscal: e.target.value }));
                limparCampoErro('email_fiscal');
              }}
              aria-invalid={campos.email_fiscal ? true : undefined}
              aria-describedby={campos.email_fiscal ? 'erro-ne-email-fiscal' : undefined}
            />
            {campos.email_fiscal && (
              <span id="erro-ne-email-fiscal" className="erro-campo">
                {campos.email_fiscal}
              </span>
            )}
          </label>

          <label className="campo campo-col-3">
            <span>Telefone</span>
            <input
              name="telefone"
              inputMode="tel"
              maxLength={20}
              placeholder="(92) 99999-0000"
              value={s.telefone}
              onChange={(e) => {
                setS((atual) => ({ ...atual, telefone: e.target.value }));
                limparCampoErro('telefone');
              }}
              aria-invalid={campos.telefone ? true : undefined}
              aria-describedby={campos.telefone ? 'erro-ne-telefone' : undefined}
            />
            {campos.telefone && (
              <span id="erro-ne-telefone" className="erro-campo">
                {campos.telefone}
              </span>
            )}
          </label>

          <div className="campo campo-col-5">
            <label htmlFor="ne-subdominio">
              Subdomínio da empresa<AsteriscoObrigatorio />
            </label>
            <div className="campo-com-sufixo">
              <input
                id="ne-subdominio"
                name="slug_subdominio"
                maxLength={32}
                required
                aria-required="true"
                placeholder="minha-empresa"
                autoComplete="off"
                spellCheck={false}
                value={s.slug_subdominio}
                onChange={(e) => {
                  const limpo = normalizarEntradaSubdominio(e.target.value);
                  setS((atual) => ({
                    ...atual,
                    slug_subdominio: limpo,
                    subdominio_editado: limpo.length > 0,
                  }));
                  limparCampoErro('slug_subdominio');
                }}
                aria-invalid={campos.slug_subdominio ? true : undefined}
                aria-describedby={campos.slug_subdominio ? 'erro-ne-subdominio' : undefined}
              />
              <span className="campo-sufixo">.{DOMINIO_BASE_MACUXI}</span>
            </div>
            {campos.slug_subdominio && (
              <span id="erro-ne-subdominio" className="erro-campo">
                {campos.slug_subdominio}
              </span>
            )}
          </div>

          <div className="campo campo-col-3">
            <label htmlFor="ne-cep">CEP</label>
            <div className="campo-com-botao">
              <input
                id="ne-cep"
                name="cep"
                inputMode="numeric"
                maxLength={9}
                placeholder="00000-000"
                value={s.cep}
                onChange={(e) => {
                  const mascarado = mascararCepInput(e.target.value);
                  setS((atual) => ({ ...atual, cep: mascarado }));
                  limparCampoErro('cep');
                  setErroCep('');
                  if (mascarado.replace(/\D/g, '').length === 8) {
                    void consultarCep(mascarado);
                  }
                }}
                aria-invalid={campos.cep ? true : undefined}
                aria-describedby={campos.cep ? 'erro-ne-cep' : undefined}
              />
              <button
                type="button"
                className="mx-botao-secundario"
                disabled={buscandoCep || pendente}
                onClick={() => void consultarCep()}
              >
                {buscandoCep ? 'Buscando…' : 'Buscar CEP'}
              </button>
            </div>
            {campos.cep && (
              <span id="erro-ne-cep" className="erro-campo">
                {campos.cep}
              </span>
            )}
            {!campos.cep && erroCep && <span className="erro-campo">{erroCep}</span>}
            {!campos.cep && !erroCep && avisoCep && <span className="apoio">{avisoCep}</span>}
          </div>

          <label className="campo campo-col-5">
            <span>Logradouro</span>
            <input
              name="logradouro"
              maxLength={120}
              value={s.logradouro}
              onChange={(e) => setS((atual) => ({ ...atual, logradouro: e.target.value }))}
            />
          </label>

          <label className="campo campo-col-2">
            <span>
              Número
              <AsteriscoObrigatorio />
            </span>
            <input
              name="numero"
              maxLength={20}
              required
              aria-required="true"
              aria-invalid={campos.numero ? true : undefined}
              aria-describedby={campos.numero ? 'erro-ne-numero' : undefined}
              value={s.numero}
              onChange={(e) => {
                setS((atual) => ({ ...atual, numero: e.target.value }));
                limparCampoErro('numero');
              }}
            />
            {campos.numero && (
              <span id="erro-ne-numero" className="erro-campo">
                {campos.numero}
              </span>
            )}
          </label>

          <label className="campo campo-col-2">
            <span>Complemento</span>
            <input
              name="complemento"
              maxLength={120}
              value={s.complemento}
              onChange={(e) => setS((atual) => ({ ...atual, complemento: e.target.value }))}
            />
          </label>

          <label className="campo campo-col-3">
            <span>Bairro</span>
            <input
              name="bairro"
              maxLength={80}
              value={s.bairro}
              onChange={(e) => setS((atual) => ({ ...atual, bairro: e.target.value }))}
            />
          </label>

          <label className="campo campo-col-3">
            <span>Município</span>
            <input
              name="municipio"
              maxLength={100}
              value={s.municipio}
              onChange={(e) => setS((atual) => ({ ...atual, municipio: e.target.value }))}
            />
          </label>

          <label className="campo campo-col-1">
            <span>UF<AsteriscoObrigatorio /></span>
            <select
              name="uf"
              required
              aria-required="true"
              value={s.uf}
              onChange={(e) => {
                const novaUf = e.target.value;
                setS((atual) => ({
                  ...atual,
                  uf: novaUf,
                  fuso: fusoSugeridoPorUf(novaUf),
                }));
                limparCampoErro('uf');
              }}
              aria-invalid={campos.uf ? true : undefined}
              aria-describedby={campos.uf ? 'erro-ne-uf' : undefined}
            >
              {UFS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            {campos.uf && (
              <span id="erro-ne-uf" className="erro-campo">
                {campos.uf}
              </span>
            )}
          </label>

          <label className="campo campo-col-2">
            <span>Código IBGE</span>
            <input
              name="municipio_ibge"
              inputMode="numeric"
              maxLength={7}
              placeholder="1302603"
              value={s.municipio_ibge}
              onChange={(e) => {
                setS((atual) => ({
                  ...atual,
                  municipio_ibge: e.target.value.replace(/\D/g, '').slice(0, 7),
                }));
                limparCampoErro('municipio_ibge');
              }}
              aria-invalid={campos.municipio_ibge ? true : undefined}
              aria-describedby={campos.municipio_ibge ? 'erro-ne-ibge' : undefined}
            />
            {campos.municipio_ibge && (
              <span id="erro-ne-ibge" className="erro-campo">
                {campos.municipio_ibge}
              </span>
            )}
          </label>

          <label className="campo campo-col-3">
            <span>Fuso horário<AsteriscoObrigatorio /></span>
            <select
              name="fuso"
              required
              aria-required="true"
              value={s.fuso}
              onChange={(e) => setS((atual) => ({ ...atual, fuso: e.target.value }))}
            >
              {FUSOS_BRASIL.map((f) => (
                <option key={f.valor} value={f.valor}>
                  {f.rotulo}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {/* ETAPA 2 — Plano e Licenças */}
      {s.etapa === 2 && (
        <div className="wizard-bloco-plano" data-testid="nova-empresa-etapa-2">
          {planosVisiveis.length === 0 ? (
            <p className="apoio">
              Planos indisponíveis no momento. A empresa será criada com os módulos padrão.
            </p>
          ) : (
            <>
              <div
                role="radiogroup"
                aria-label="Plano da empresa"
                className="wizard-grade-planos"
              >
                {planosVisiveis.map((plano) => {
                  const selecionado = s.plano_id === plano.id;
                  const ehCombo = plano.modalidade === 'combo_fdv';
                  const precoCiclo =
                    s.ciclo === 'anual'
                      ? valorAnual(plano, {}, ehCombo ? s.vendedores_fdv : 0)
                      : valorMensal(plano, {}, ehCombo ? s.vendedores_fdv : 0);
                  return (
                    <label
                      key={plano.id}
                      className={`wizard-cartao-plano${selecionado ? ' is-selecionado' : ''}`}
                      data-plano-codigo={plano.codigo}
                    >
                      <div className="wizard-cartao-topo">
                        <span className="wizard-cartao-nome">{plano.nome}</span>
                        <input
                          type="radio"
                          className="mx-radio"
                          name="plano_id"
                          value={plano.id}
                          checked={selecionado}
                          onChange={() => {
                            setS((atual) => ({
                              ...atual,
                              plano_id: plano.id,
                              integracao_fdv_avulsa: false,
                            }));
                            limparCampoErro('plano_id');
                          }}
                        />
                      </div>
                      <div className="wizard-cartao-preco">
                        {ehCombo ? (
                          <>
                            <strong>{formatarReaisCentavos(plano.preco_por_vendedor_centavos)}</strong>
                            <span>/vendedor</span>
                          </>
                        ) : (
                          <>
                            <strong>{formatarReaisCentavos(precoCiclo)}</strong>
                            <span>{s.ciclo === 'anual' ? '/ano' : '/mês'}</span>
                          </>
                        )}
                      </div>
                      <p className="wizard-cartao-detalhe">
                        {ehCombo
                          ? `Mínimo ${formatarReaisCentavos(plano.minimo_mensal_centavos)}/mês · até ${plano.limite_usuarios} usuários`
                          : `${plano.limite_usuarios} usuários · ${plano.limite_filiais_emissoras} ${plano.limite_filiais_emissoras === 1 ? 'filial emissora' : 'filiais emissoras'}`}
                      </p>
                      <p className="wizard-cartao-modulos">{rotulosModulosDoPlano(plano)}</p>
                    </label>
                  );
                })}
              </div>
              {campos.plano_id && <span id="erro-ne-plano" className="erro-campo">{campos.plano_id}</span>}

              <div className="formulario">
                <div className="campo campo-col-6">
                  <span>Ciclo de cobrança</span>
                  <div className="wizard-segmentado" role="radiogroup" aria-label="Ciclo de cobrança">
                    <label className={`wizard-seg-item${s.ciclo === 'mensal' ? ' is-ativo' : ''}`}>
                      <input
                        type="radio"
                        name="ciclo"
                        value="mensal"
                        checked={s.ciclo === 'mensal'}
                        onChange={() => setS((atual) => ({ ...atual, ciclo: 'mensal' }))}
                      />
                      <span>Mensal</span>
                    </label>
                    <label className={`wizard-seg-item${s.ciclo === 'anual' ? ' is-ativo' : ''}`}>
                      <input
                        type="radio"
                        name="ciclo"
                        value="anual"
                        checked={s.ciclo === 'anual'}
                        onChange={() => setS((atual) => ({ ...atual, ciclo: 'anual' }))}
                      />
                      <span>Anual — 2 meses grátis (10×)</span>
                    </label>
                  </div>
                </div>

                <label className="campo campo-col-6">
                  <span>Modo de início<AsteriscoObrigatorio /></span>
                  <select
                    name="modo_inicio"
                    required
                    aria-required="true"
                    value={s.modo_inicio}
                    onChange={(e) =>
                      setS((atual) => ({
                        ...atual,
                        modo_inicio: e.target.value as ModoInicioAssinatura,
                      }))
                    }
                  >
                    {opcoesModo.map((o) => (
                      <option key={o.valor} value={o.valor}>
                        {o.rotulo}
                      </option>
                    ))}
                  </select>
                </label>

                {ehComboFdv ? (
                  <>
                    <label className={`campo ${temFilialExtra ? 'campo-col-6' : 'campo-col-12'}`}>
                      <span>Vendedores móveis (FDV)<AsteriscoObrigatorio /></span>
                      <input
                        type="number"
                        name="vendedores_fdv"
                        min={1}
                        max={10000}
                        required
                        aria-required="true"
                        value={s.vendedores_fdv}
                        onChange={(e) => {
                          setS((atual) => ({
                            ...atual,
                            vendedores_fdv: Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0),
                          }));
                          limparCampoErro('vendedores_fdv');
                        }}
                        aria-invalid={campos.vendedores_fdv ? true : undefined}
                        aria-describedby={campos.vendedores_fdv ? 'erro-ne-vendedores' : undefined}
                      />
                      {campos.vendedores_fdv && <span id="erro-ne-vendedores" className="erro-campo">{campos.vendedores_fdv}</span>}
                    </label>
                    {temFilialExtra && (
                      <label className="campo campo-col-6">
                        <span>Filiais emissoras extras</span>
                        <input
                          type="number"
                          name="filiais_extras"
                          min={0}
                          max={200}
                          value={s.filiais_extras}
                          onChange={(e) =>
                            setS((atual) => ({
                              ...atual,
                              filiais_extras: Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0),
                            }))
                          }
                        />
                      </label>
                    )}
                  </>
                ) : (
                  <>
                    {temUsuarioExtra && (
                      <label className={`campo ${temFdvAvulso ? 'campo-col-4' : temFilialExtra ? 'campo-col-6' : 'campo-col-12'}`}>
                        <span>Usuários extras</span>
                        <input
                          type="number"
                          name="usuarios_extras"
                          min={0}
                          max={500}
                          value={s.usuarios_extras}
                          onChange={(e) =>
                            setS((atual) => ({
                              ...atual,
                              usuarios_extras: Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0),
                            }))
                          }
                        />
                      </label>
                    )}
                    {temFilialExtra && (
                      <label className={`campo ${temFdvAvulso ? 'campo-col-4' : temUsuarioExtra ? 'campo-col-6' : 'campo-col-12'}`}>
                        <span>Filiais emissoras extras</span>
                        <input
                          type="number"
                          name="filiais_extras"
                          min={0}
                          max={200}
                          value={s.filiais_extras}
                          onChange={(e) =>
                            setS((atual) => ({
                              ...atual,
                              filiais_extras: Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0),
                            }))
                          }
                        />
                      </label>
                    )}
                    {temFdvAvulso && (
                      <div className="campo campo-col-4">
                        <span>Integração FDV</span>
                        <label className="caixa-cartao-opcao">
                          <input
                            type="checkbox"
                            className="mx-checkbox"
                            checked={s.integracao_fdv_avulsa}
                            onChange={(e) =>
                              setS((atual) => ({
                                ...atual,
                                integracao_fdv_avulsa: e.target.checked,
                              }))
                            }
                          />
                          <span>Incluir adicional</span>
                        </label>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="wizard-resumo-valor" data-testid="nova-empresa-resumo-valor">
                <div>
                  <span className="wizard-resumo-rotulo">Resumo da contratação</span>
                  <strong>
                    {planoAtual?.nome ?? '—'} · {s.ciclo === 'anual' ? 'Anual' : 'Mensal'}
                  </strong>
                  {resumoPlano.detalhe && <span className="apoio">{resumoPlano.detalhe}</span>}
                </div>
                <div className="wizard-resumo-total">{resumoPlano.textoPrincipal}</div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ETAPA 3 — Administrador */}
      {s.etapa === 3 && (
        <div className="formulario" data-testid="nova-empresa-etapa-3">
          <div className="campo campo-col-12">
            <label className="caixa-cartao-opcao">
              <input
                type="checkbox"
                className="mx-checkbox"
                checked={s.criar_admin}
                onChange={(e) => {
                  setS((atual) => ({ ...atual, criar_admin: e.target.checked }));
                  limparCampoErro('admin_nome', 'admin_usuario', 'admin_senha');
                }}
              />
              <span>Cadastrar o 1º administrador da empresa agora</span>
            </label>
          </div>

          {s.criar_admin ? (
            <>
              <label className="campo campo-col-5">
                <span>Nome completo<AsteriscoObrigatorio /></span>
                <input
                  name="admin_nome"
                  maxLength={120}
                  required
                  aria-required="true"
                  autoComplete="off"
                  value={s.admin_nome}
                  onChange={(e) => {
                    setS((atual) => ({ ...atual, admin_nome: e.target.value }));
                    limparCampoErro('admin_nome');
                  }}
                  aria-invalid={campos.admin_nome ? true : undefined}
                  aria-describedby={campos.admin_nome ? 'erro-ne-admin-nome' : undefined}
                />
                {campos.admin_nome && <span id="erro-ne-admin-nome" className="erro-campo">{campos.admin_nome}</span>}
              </label>

              <div className="campo campo-col-7">
                <label htmlFor="ne-admin-usuario">
                  Usuário (login e e-mail)<AsteriscoObrigatorio />
                </label>
                <div className="campo-com-sufixo">
                  <input
                    id="ne-admin-usuario"
                    name="admin_usuario"
                    maxLength={64}
                    required
                    aria-required="true"
                    placeholder="nome.sobrenome"
                    autoComplete="off"
                    spellCheck={false}
                    value={s.admin_usuario}
                    onChange={(e) => {
                      setS((atual) => ({
                        ...atual,
                        admin_usuario: normalizarIdentificadorUsuario(e.target.value),
                      }));
                      limparCampoErro('admin_usuario');
                    }}
                    aria-invalid={campos.admin_usuario ? true : undefined}
                    aria-describedby={campos.admin_usuario ? 'erro-ne-admin-usuario' : undefined}
                  />
                  <span className="campo-sufixo">
                    @{s.slug_subdominio || 'subdominio'}.{DOMINIO_BASE_MACUXI}
                  </span>
                </div>
                {campos.admin_usuario && <span id="erro-ne-admin-usuario" className="erro-campo">{campos.admin_usuario}</span>}
              </div>

              <div className="campo campo-col-6">
                <label htmlFor="ne-admin-senha">
                  Senha inicial<AsteriscoObrigatorio />
                </label>
                <div className="campo-com-botao">
                  <input
                    id="ne-admin-senha"
                    name="admin_senha"
                    type={mostrarSenha ? 'text' : 'password'}
                    maxLength={SENHA_MAXIMA}
                    required
                    aria-required="true"
                    autoComplete="new-password"
                    value={s.admin_senha}
                    onChange={(e) => {
                      setS((atual) => ({ ...atual, admin_senha: e.target.value }));
                      limparCampoErro('admin_senha');
                    }}
                    aria-invalid={campos.admin_senha ? true : undefined}
                    aria-describedby={campos.admin_senha ? 'erro-ne-admin-senha' : 'regras-ne-admin-senha'}
                  />
                  <button
                    type="button"
                    className="mx-botao-secundario"
                    onClick={() => setMostrarSenha((v) => !v)}
                  >
                    {mostrarSenha ? 'Ocultar' : 'Mostrar'}
                  </button>
                </div>
                {campos.admin_senha && <span id="erro-ne-admin-senha" className="erro-campo">{campos.admin_senha}</span>}
                <ul id="regras-ne-admin-senha" className="wizard-regras-senha" aria-label="Requisitos da senha">
                  <li className={regrasSenha.tamanho ? 'is-ok' : ''}>
                    <span aria-hidden="true">{regrasSenha.tamanho ? '✓' : '○'}</span> Mínimo de 8 caracteres
                  </li>
                  <li className={regrasSenha.letra ? 'is-ok' : ''}>
                    <span aria-hidden="true">{regrasSenha.letra ? '✓' : '○'}</span> Pelo menos uma letra
                  </li>
                  <li className={regrasSenha.especial ? 'is-ok' : ''}>
                    <span aria-hidden="true">{regrasSenha.especial ? '✓' : '○'}</span> Pelo menos um caractere especial
                  </li>
                </ul>
              </div>

              <div className="campo campo-col-6">
                <span>Opções de acesso</span>
                <div className="wizard-opcoes-admin">
                  <label className="caixa-cartao-opcao">
                    <input
                      type="checkbox"
                      className="mx-checkbox"
                      checked={s.admin_deve_trocar_senha}
                      onChange={(e) =>
                        setS((atual) => ({ ...atual, admin_deve_trocar_senha: e.target.checked }))
                      }
                    />
                    <span>Exigir troca de senha no primeiro acesso</span>
                  </label>
                  <label className="caixa-cartao-opcao">
                    <input
                      type="checkbox"
                      className="mx-checkbox"
                      checked={s.admin_ativar_email}
                      onChange={(e) =>
                        setS((atual) => ({ ...atual, admin_ativar_email: e.target.checked }))
                      }
                    />
                    <span>Ativar caixa postal em Plataforma › E-mail (mesma senha)</span>
                  </label>
                </div>
              </div>
            </>
          ) : (
            <div className="campo campo-col-12">
              <p className="apoio">
                O 1º administrador poderá ser cadastrado depois na aba Usuários da empresa.
              </p>
            </div>
          )}
        </div>
      )}

      <RegiaoErros temErro={Boolean(erro || listaErros.length > 0)} />
      {erro && (
        <div role="alert" className="wizard-alerta-erro">
          {erro}
        </div>
      )}

      {!emJanela && (
        <div className="wizard-rodape-inline">
          {s.etapa < 3 ? (
            <button type="button" className="mx-botao" onClick={avancar} disabled={pendente}>
              Continuar
            </button>
          ) : (
            <button type="submit" className="mx-botao" disabled={pendente}>
              {pendente ? 'Criando empresa…' : 'Criar empresa'}
            </button>
          )}
          <div className="wizard-rodape-direita">
            {s.etapa > 1 && (
              <button type="button" className="mx-botao-secundario" onClick={voltar} disabled={pendente}>
                Etapa anterior
              </button>
            )}
          </div>
        </div>
      )}
    </form>
  );
}
