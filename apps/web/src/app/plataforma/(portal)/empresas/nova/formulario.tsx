'use client';
import { FUSOS_BRASIL } from '@macuxierp/core/web';
import { RegiaoErros } from '@macuxierp/ui';
import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { CriarEmpresaEntrada, type EmpresaPlataforma } from '@macuxierp/platform-sdk';
import { traduzirCriarEmpresa } from '@/lib/config/formularios';
import { criarEmpresaAcao } from '@/lib/acoes-cliente';

const FUSO_PADRAO = 'America/Manaus';

export interface PropsFormularioEmpresa {
  chaveInicial: string;
  emJanela?: boolean;
  idForm?: string;
  aoAlterar?: (alterado: boolean) => void;
  aoMudarPendente?: (pendente: boolean) => void;
  aoCriar?: (empresa: EmpresaPlataforma) => void;
  acaoCriar?: typeof criarEmpresaAcao;
}

export function FormularioEmpresa({
  chaveInicial,
  emJanela = false,
  idForm,
  aoAlterar,
  aoMudarPendente,
  aoCriar,
  acaoCriar = criarEmpresaAcao,
}: PropsFormularioEmpresa) {
  const [chave, setChave] = useState(chaveInicial);
  const [codigo, setCodigo] = useState('');
  const [nome, setNome] = useState('');
  const [fuso, setFuso] = useState(FUSO_PADRAO);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState('');
  const [pendente, iniciar] = useTransition();
  const enviandoRef = useRef(false);

  const alterado = codigo.trim() !== '' || nome.trim() !== '' || fuso !== FUSO_PADRAO;

  useEffect(() => {
    aoAlterar?.(alterado);
  }, [alterado, aoAlterar]);

  useEffect(() => {
    aoMudarPendente?.(pendente);
  }, [pendente, aoMudarPendente]);

  const enviar = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault(); // sem o reset do <form action>: o que a pessoa digitou fica ao errar
    if (enviandoRef.current) return;
    const f = new FormData(ev.currentTarget);
    const entrada = { codigo: String(f.get('codigo') ?? ''), nome: String(f.get('nome') ?? ''), fuso: String(f.get('fuso') ?? '') };
    const previa = CriarEmpresaEntrada.safeParse({ codigo: entrada.codigo.trim() || undefined, nome: entrada.nome, fuso: entrada.fuso.trim() || undefined });
    if (entrada.codigo.trim() === '' || !previa.success) {
      setCampos(traduzirCriarEmpresa(previa.success ? null : previa.error, entrada.codigo));
      setErro('');
      return;
    }
    setCampos({});
    setErro('');
    enviandoRef.current = true;
    iniciar(async () => {
      try {
        const r = await acaoCriar(entrada, chave);
        if (r.ok) {
          aoAlterar?.(false);
          aoCriar?.(r.valor);
          return;
        }
        setCampos(r.campos);
        setErro(r.erro);
        if (r.chaveNova) setChave(crypto.randomUUID());
      } finally {
        enviandoRef.current = false;
      }
    });
  };

  const camposConteudo = (
    <div className="formulario">
      <label className={`campo ${emJanela ? 'campo-col-4' : 'campo-col-3'}`}>
        <span>Código do FDV</span>
        <input
          name="codigo"
          value={codigo}
          onChange={(e) => {
            setCodigo(e.target.value);
            if (campos.codigo) setCampos((c) => ({ ...c, codigo: '' }));
          }}
          autoCapitalize="characters"
          autoComplete="off"
          maxLength={6}
          required
          aria-invalid={campos.codigo ? true : undefined}
          aria-describedby="ajuda-codigo erro-codigo"
        />
        <span id="ajuda-codigo" className="apoio">UF e 4 dígitos, como no FDV, por exemplo AM2808.</span>
        {campos.codigo && <span id="erro-codigo" className="erro-campo">{campos.codigo}</span>}
      </label>
      {emJanela ? (
        <>
          <label className="campo campo-col-8">
            <span>Fuso</span>
            <select
              name="fuso"
              value={fuso}
              onChange={(e) => {
                setFuso(e.target.value);
                if (campos.fuso) setCampos((c) => ({ ...c, fuso: '' }));
              }}
              aria-invalid={campos.fuso ? true : undefined}
              aria-describedby="erro-fuso"
            >
              {FUSOS_BRASIL.map((f) => (
                <option key={f.valor} value={f.valor}>{f.rotulo}</option>
              ))}
            </select>
            {campos.fuso && <span id="erro-fuso" className="erro-campo">{campos.fuso}</span>}
          </label>
          <label className="campo campo-col-12">
            <span>Nome</span>
            <input
              name="nome"
              value={nome}
              onChange={(e) => {
                setNome(e.target.value);
                if (campos.nome) setCampos((c) => ({ ...c, nome: '' }));
              }}
              required
              maxLength={120}
              autoComplete="off"
              aria-invalid={campos.nome ? true : undefined}
              aria-describedby="erro-nome"
            />
            {campos.nome && <span id="erro-nome" className="erro-campo">{campos.nome}</span>}
          </label>
        </>
      ) : (
        <>
          <label className="campo campo-col-6">
            <span>Nome</span>
            <input
              name="nome"
              value={nome}
              onChange={(e) => {
                setNome(e.target.value);
                if (campos.nome) setCampos((c) => ({ ...c, nome: '' }));
              }}
              required
              maxLength={120}
              autoComplete="off"
              aria-invalid={campos.nome ? true : undefined}
              aria-describedby="erro-nome"
            />
            {campos.nome && <span id="erro-nome" className="erro-campo">{campos.nome}</span>}
          </label>
          <label className="campo campo-col-3">
            <span>Fuso</span>
            <select
              name="fuso"
              value={fuso}
              onChange={(e) => {
                setFuso(e.target.value);
                if (campos.fuso) setCampos((c) => ({ ...c, fuso: '' }));
              }}
              aria-invalid={campos.fuso ? true : undefined}
              aria-describedby="erro-fuso"
            >
              {FUSOS_BRASIL.map((f) => (
                <option key={f.valor} value={f.valor}>{f.rotulo}</option>
              ))}
            </select>
            {campos.fuso && <span id="erro-fuso" className="erro-campo">{campos.fuso}</span>}
          </label>
        </>
      )}
    </div>
  );

  return (
    <form id={idForm} method="post" onSubmit={enviar} className={emJanela ? 'formulario-em-janela' : 'formulario'} noValidate aria-busy={pendente}>
      <RegiaoErros temErro={Object.values(campos).some(Boolean) || erro !== ''} />
      {erro && <p className="erro" role="alert">{erro}</p>}
      {emJanela ? camposConteudo : <section className="cartao-ficha">{camposConteudo}</section>}
      {!emJanela && (
        <div className="rodape-pagina rodape-acoes-fim">
          <button className="mx-botao" type="submit" disabled={pendente}>{pendente ? 'Criando…' : 'Criar'}</button>
          <a className="mx-botao-secundario" href="/plataforma">Cancelar</a>
        </div>
      )}
    </form>
  );
}
