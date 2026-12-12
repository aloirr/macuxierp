'use client';
import type { Empresa } from '@macuxierp/core/contracts';
import { formatarDocumento } from '@macuxierp/platform-sdk';
import { AsteriscoObrigatorio, Dialogo, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { salvarEmpresaBkoAcao } from '@/lib/acoes-cliente';
import { aposResposta, chaveParaEnvio, novoEstado, type EstadoChave } from '@/lib/descritor/idempotencia';
import { alternarIsentoNoFormulario, ehIeIsento } from '@/lib/ie-isento';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';

interface FormEmpresa {
  razao_social: string;
  nome_fantasia: string;
  ie: string;
}

const deEmpresa = (e: Empresa): FormEmpresa => ({
  razao_social: e.razao_social,
  nome_fantasia: e.nome_fantasia ?? '',
  ie: e.ie ?? '',
});

const gerarChave = () => crypto.randomUUID();

/** O registro fica na origem. Só a janela da empresa ativa mantém o rascunho. */
export function FormularioEmpresaBko({ empresa }: { empresa: Empresa }) {
  const router = useRouter();
  const idForm = useId();
  const [aberto, setAberto] = useState(false);
  const [salvo, setSalvo] = useState<FormEmpresa>(() => deEmpresa(empresa));
  const [form, setForm] = useState<FormEmpresa>(salvo);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();
  const chave = useRef<EstadoChave | null>(null);
  const ieAnteriorRef = useRef<string>(ehIeIsento(salvo.ie) ? '' : salvo.ie);

  const ieIsento = ehIeIsento(form.ie);
  const alterado =
    form.razao_social.trim() !== salvo.razao_social.trim() ||
    form.nome_fantasia.trim() !== salvo.nome_fantasia.trim() ||
    form.ie.trim() !== salvo.ie.trim();

  const mudar = (campo: keyof FormEmpresa, valor: string) => {
    if (campo === 'ie' && !ehIeIsento(valor)) ieAnteriorRef.current = valor;
    setForm((f) => ({ ...f, [campo]: valor }));
    if (erros[campo]) {
      setErros((e) => {
        const prox = { ...e };
        delete prox[campo];
        return prox;
      });
    }
    limpar();
  };

  const alternarIsento = (marcar: boolean) => {
    const { proximo, novaIeAnterior } = alternarIsentoNoFormulario({ ie: form.ie }, marcar, ieAnteriorRef.current, false);
    ieAnteriorRef.current = novaIeAnterior;
    mudar('ie', proximo.ie ?? '');
  };

  const abrir = () => {
    const atual = deEmpresa(empresa);
    setSalvo(atual);
    setForm(atual);
    setAberto(true);
    ieAnteriorRef.current = ehIeIsento(atual.ie) ? '' : atual.ie;
    setErros({});
    limpar();
  };

  const enviar = async () => {
    if (!alterado || salvando) return;
    const razao = form.razao_social.trim();
    if (razao.length < 2) {
      setErros({ razao_social: 'Informe a razão social (mínimo 2 caracteres).' });
      return;
    }
    setSalvando(true);
    setErros({});
    limpar();
    const corpo = {
      razao_social: razao,
      nome_fantasia: form.nome_fantasia.trim() || null,
      ie: form.ie.trim() || null,
      updated_at: empresa.updated_at,
    };
    const estado = chaveParaEnvio(chave.current ?? novoEstado(gerarChave), corpo, gerarChave);
    chave.current = estado;
    const r = await salvarEmpresaBkoAcao({ ...corpo, idempotencia: estado.chave });
    chave.current = aposResposta(estado, Boolean(r.definitivo));
    setSalvando(false);
    if (r.ok) {
      const novoSalvo = { razao_social: razao, nome_fantasia: corpo.nome_fantasia ?? '', ie: corpo.ie ?? '' };
      setSalvo(novoSalvo);
      setForm(novoSalvo);
      chave.current = null;
      setAberto(false);
      mostrar(resultadoSucesso('Dados da empresa salvos.'));
      router.refresh();
    } else {
      setErros(r.campos ?? {});
      mostrar(resultadoErro(r.mensagem));
    }
  };

  return (
    <>
      <div className="rodape-pagina barra-empresa">
        <button type="button" className="mx-botao" onClick={abrir}>Editar</button>
        {!aberto && <ResultadoAcao resultado={resultado} chave={chaveResultado} />}
      </div>
      {aberto && (
        <Dialogo
          titulo={'Editar empresa · ' + empresa.razao_social}
          tamanho="grande"
          alterado={alterado}
          aoFechar={() => {
            if (!salvando) {
              limpar();
              setAberto(false);
            }
          }}
          rodape={({ pedirFechar }) => (
            <>
              <button className="mx-botao" type="submit" form={idForm} disabled={!alterado || salvando} aria-busy={salvando}>
                {salvando ? 'Salvando…' : 'Salvar'}
              </button>
              <button className="mx-botao-secundario" type="button" onClick={pedirFechar} disabled={salvando}>Cancelar</button>
            </>
          )}
        >
          <form
            id={idForm}
            className="formulario"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void enviar();
            }}
          >
            <RegiaoErros temErro={Object.keys(erros).length > 0} />
            <label className="campo campo-col-7" htmlFor={`${idForm}-razao`}>
              <span>Razão social<AsteriscoObrigatorio /></span>
              <input
                id={`${idForm}-razao`}
                name="razao_social"
                required
                aria-required="true"
                value={form.razao_social}
                maxLength={120}
                disabled={salvando}
                aria-invalid={erros.razao_social ? true : undefined}
                onChange={(e) => mudar('razao_social', e.target.value)}
              />
              {erros.razao_social && <span className="erro-campo">{erros.razao_social}</span>}
            </label>
            <label className="campo campo-col-5" htmlFor={`${idForm}-fantasia`}>
              <span>Nome fantasia</span>
              <input
                id={`${idForm}-fantasia`}
                name="nome_fantasia"
                value={form.nome_fantasia}
                maxLength={120}
                disabled={salvando}
                onChange={(e) => mudar('nome_fantasia', e.target.value)}
              />
            </label>
            <div className="campo campo-col-6">
              <span className="rotulo-campo">CNPJ</span>
              <p className="valor-leitura-campo num">{formatarDocumento(empresa.cnpj)}</p>
            </div>
            <div className="campo campo-col-6">
              <label className="rotulo-campo-ie" htmlFor={`${idForm}-ie`}>IE</label>
              <div className="campo-ie-linha">
                <input
                  id={`${idForm}-ie`}
                  name="ie"
                  value={ieIsento ? '' : form.ie}
                  placeholder={ieIsento ? '—' : undefined}
                  maxLength={14}
                  disabled={salvando || ieIsento}
                  onChange={(e) => mudar('ie', e.target.value)}
                />
                <label className="checkbox-isento" htmlFor={`${idForm}-ie-isento`}>
                  <input
                    id={`${idForm}-ie-isento`}
                    className="mx-checkbox"
                    type="checkbox"
                    checked={ieIsento}
                    disabled={salvando}
                    onChange={(e) => alternarIsento(e.target.checked)}
                  />
                  <span>Isento</span>
                </label>
              </div>
              {erros.ie && <span className="erro-campo">{erros.ie}</span>}
            </div>
            <ResultadoAcao resultado={resultado} chave={chaveResultado} />
          </form>
        </Dialogo>
      )}
    </>
  );
}
