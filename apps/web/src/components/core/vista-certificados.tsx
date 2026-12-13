'use client';
import type { CertificadoResumo } from '@macuxierp/core/contracts';
import { avisoCertificado, seloOrigemCertificado } from '@macuxierp/core/web';
import { formatarDocumento } from '@macuxierp/platform-sdk';
import { AsteriscoObrigatorio, RegiaoErros, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { Selo } from '@/components/descritor/ui-cliente';
import { enviarCertificadoBkoAcao } from '@/lib/acoes-cliente';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';

export interface FilialOpcaoCertificado {
  id: string;
  nome: string;
}

export interface PropsVistaCertificados {
  certificadosIniciais: readonly CertificadoResumo[];
  filiais: readonly FilialOpcaoCertificado[];
  fuso: string;
  podeEnviar: boolean;
}

function formatarDataNoFuso(iso: string, fuso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: fuso,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Manaus',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(d);
  }
}

/**
 * Certificado A1 no BKO (T-0082 / RF-CORE-04 / T-0079):
 * - MENOS É MAIS: tabela de certificados instalados em largura total + formulário de envio em grade de 12 colunas.
 * - Botões sempre embaixo e juntos: barra única no rodapé (`Enviar certificado`, `Limpar`).
 * - Mostra selo "Certificado de teste: só homologação" (`seloOrigemCertificado`) quando `origem === 'teste'`.
 */
export function VistaCertificados({ certificadosIniciais, filiais, fuso, podeEnviar }: PropsVistaCertificados) {
  const router = useRouter();
  const idForm = useId();
  const inputArquivoRef = useRef<HTMLInputElement | null>(null);
  const [certificados, setCertificados] = useState<CertificadoResumo[]>([...certificadosIniciais]);
  const [filialId, setFilialId] = useState<string>(filiais[0]?.id ?? '');
  const [senha, setSenha] = useState('');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);
  const [resultado, chaveResultado, mostrar, limparResultado] = useResultado();

  const nomeDaFilial = (id: string) => filiais.find((f) => f.id === id)?.nome ?? id.slice(0, 8);

  const limparFormulario = () => {
    setSenha('');
    setArquivo(null);
    setErros({});
    limparResultado();
    if (inputArquivoRef.current) inputArquivoRef.current.value = '';
  };

  const enviar = async () => {
    if (!podeEnviar || enviando) return;
    const novosErros: Record<string, string> = {};
    if (!filialId) novosErros.filial_id = 'Escolha a filial.';
    if (!arquivo) novosErros.arquivo = 'Selecione o arquivo .pfx ou .p12.';
    if (!senha) novosErros.senha = 'Informe a senha do certificado.';
    if (Object.keys(novosErros).length > 0) {
      setErros(novosErros);
      return;
    }

    setEnviando(true);
    setErros({});
    limparResultado();

    const fd = new FormData();
    fd.set('filial_id', filialId);
    fd.set('senha', senha);
    fd.set('arquivo', arquivo!);

    const r = await enviarCertificadoBkoAcao(fd);
    setEnviando(false);

    if (r.ok) {
      setCertificados((prev) => [
        r.certificado,
        ...prev.map((c) => (c.filial_id === r.certificado.filial_id ? { ...c, ativo: false } : c)),
      ]);
      setSenha('');
      setArquivo(null);
      if (inputArquivoRef.current) inputArquivoRef.current.value = '';
      mostrar(resultadoSucesso('Certificado A1 instalado e ativado para a filial.'));
      router.refresh();
    } else {
      setErros(r.campos ?? {});
      mostrar(resultadoErro(r.mensagem));
    }
  };

  return (
    <div className="formulario">
      <section className="cartao-ficha bloco-leitura" aria-labelledby={`${idForm}-lista`}>
        <h2 id={`${idForm}-lista`} className="titulo-cartao">Certificados instalados</h2>
        {certificados.length === 0 ? (
          <p className="apoio">Nenhum certificado A1 cadastrado. Envie um arquivo .pfx ou .p12 abaixo para habilitar a emissão fiscal.</p>
        ) : (
          <div className="tabela-rolavel">
            <table>
              <thead>
                <tr>
                  <th scope="col">Filial</th>
                  <th scope="col">Titular</th>
                  <th scope="col">CNPJ</th>
                  <th scope="col">Validade</th>
                  <th scope="col">Situação</th>
                </tr>
              </thead>
              <tbody>
                {certificados.map((c) => {
                  const avisoVenc = avisoCertificado(c);
                  const seloTeste = seloOrigemCertificado(c);
                  return (
                    <tr key={c.id}>
                      <th scope="row">{nomeDaFilial(c.filial_id)}</th>
                      <td>{c.titular}</td>
                      <td className="num">{formatarDocumento(c.cnpj)}</td>
                      <td className="num">{formatarDataNoFuso(c.valido_ate, fuso)}</td>
                      <td>
                        {c.ativo ? (
                          <span className="situacao-ativa-texto">Ativo</span>
                        ) : (
                          <Selo selo={{ texto: 'Substituído', tom: 'neutro' }} />
                        )}
                        {seloTeste ? <> <Selo selo={{ texto: seloTeste, tom: 'aviso' }} /></> : null}
                        {avisoVenc ? <> <Selo selo={{ texto: avisoVenc, tom: c.dias_para_vencer < 0 ? 'erro' : 'aviso' }} /></> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {podeEnviar ? (
        <section className="cartao-ficha" aria-labelledby={`${idForm}-enviar`}>
          <h2 id={`${idForm}-enviar`} className="titulo-cartao">Enviar novo certificado A1</h2>
          <p className="apoio">
            Aceita arquivos <code>.pfx</code> ou <code>.p12</code> de até 50 KB. Em ambiente de produção, apenas certificados emitidos por cadeia ICP-Brasil são aceitos.
          </p>
          <form
            id={idForm}
            method="post"
            className="formulario"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void enviar();
            }}
            onReset={(e) => {
              e.preventDefault();
              limparFormulario();
            }}
          >
            <RegiaoErros temErro={Object.keys(erros).length > 0} />

            <label className="campo campo-col-4" htmlFor={`${idForm}-filial`}>
              <span>Filial<AsteriscoObrigatorio /></span>
              <select
                id={`${idForm}-filial`}
                name="filial_id"
                required
                aria-required="true"
                value={filialId}
                disabled={enviando || filiais.length === 0}
                aria-invalid={erros.filial_id ? true : undefined}
                onChange={(e) => {
                  setFilialId(e.target.value);
                  if (erros.filial_id) setErros((p) => { const n = { ...p }; delete n.filial_id; return n; });
                }}
              >
                {filiais.length === 0 ? <option value="">Nenhuma filial ativa</option> : null}
                {filiais.map((f) => (
                  <option key={f.id} value={f.id}>{f.nome}</option>
                ))}
              </select>
              {erros.filial_id && <span className="erro-campo">{erros.filial_id}</span>}
            </label>

            <label className="campo campo-col-4" htmlFor={`${idForm}-arquivo`}>
              <span>Arquivo .pfx ou .p12<AsteriscoObrigatorio /></span>
              <input
                ref={inputArquivoRef}
                id={`${idForm}-arquivo`}
                name="arquivo"
                type="file"
                required
                aria-required="true"
                accept=".pfx,.p12,application/x-pkcs12"
                disabled={enviando}
                aria-invalid={erros.arquivo ? true : undefined}
                onChange={(e) => {
                  setArquivo(e.target.files?.[0] ?? null);
                  if (erros.arquivo) setErros((p) => { const n = { ...p }; delete n.arquivo; return n; });
                }}
              />
              {erros.arquivo && <span className="erro-campo">{erros.arquivo}</span>}
            </label>

            <label className="campo campo-col-4" htmlFor={`${idForm}-senha`}>
              <span>Senha do certificado<AsteriscoObrigatorio /></span>
              <input
                id={`${idForm}-senha`}
                name="senha"
                type="password"
                required
                aria-required="true"
                autoComplete="new-password"
                value={senha}
                maxLength={200}
                disabled={enviando}
                aria-invalid={erros.senha ? true : undefined}
                onChange={(e) => {
                  setSenha(e.target.value);
                  if (erros.senha) setErros((p) => { const n = { ...p }; delete n.senha; return n; });
                }}
              />
              {erros.senha && <span className="erro-campo">{erros.senha}</span>}
            </label>

            <div className="rodape-pagina rodape-acoes-fim">
              <button className="mx-botao" type="submit" disabled={enviando || filiais.length === 0} aria-busy={enviando}>
                {enviando ? 'Enviando…' : 'Enviar certificado'}
              </button>
              <button className="mx-botao-secundario" type="reset" disabled={enviando}>
                Limpar
              </button>
              <ResultadoAcao resultado={resultado} chave={chaveResultado} />
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}
