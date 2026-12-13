'use client';
import { ROTULO_VERBO_PLATAFORMA, VERBOS_PLATAFORMA, type MatrizPermissoesPlataforma, type PerfilPlataformaMatriz } from '@macuxierp/platform-sdk';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useJanela } from '@/components/descritor/janela-cadastro';
import { editarPerfilAcao } from '@/lib/acoes-cliente';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { ROTA_PERFIS } from '@/lib/config/menu-config';
import { assuntoComFixo, diferencaMatriz, LINHAS_MATRIZ, parFixo, rotuloPerfilMatriz, verboSeAplica } from '@/lib/config/perfis';

/**
 * Editar perfil (T-0165, RN-CORE-55; simulação "T65 aprovado"): a matriz assunto × verbo de um perfil, só para o Master. "—" onde o verbo não se
 * aplica; pares travados (D3) e "Perfis" ficam desabilitados, com o ✓ visível em azul-noite e os selos "Fixo" e "Só o Master". Salvar manda só o
 * que mudou (`PUT /perfis`, Idempotency-Key); Cancelar fecha. Uma barra só, no rodapé da janela.
 */
export function JanelaPerfil({ perfil }: { perfil: PerfilPlataformaMatriz }) {
  const router = useRouter();
  const janela = useJanela();
  const idForm = useId();
  const [matriz, setMatriz] = useState<MatrizPermissoesPlataforma>(() => structuredClone(perfil.permissoes));
  const [erro, setErro] = useState('');
  const [pendente, iniciar] = useTransition();
  const chaves = useRef(new ChavesIdempotencia());
  const alvo = useRef<HTMLParagraphElement>(null);
  const rotulo = rotuloPerfilMatriz(perfil);
  const alterado = diferencaMatriz(perfil, matriz) !== null;
  const marcarAlterado = janela?.marcarAlterado;

  useEffect(() => {
    marcarAlterado?.(alterado);
    return () => marcarAlterado?.(false);
  }, [alterado, marcarAlterado]);

  const salvar = () =>
    iniciar(async () => {
      setErro('');
      const diff = diferencaMatriz(perfil, matriz);
      if (diff === null) return setErro('Nada foi alterado.');
      const r = await editarPerfilAcao(diff, chaves.current.de(`perfil-${perfil.perfil}`));
      chaves.current.aposResposta(`perfil-${perfil.perfil}`, r);
      if (!r.ok) {
        setErro(r.erro || 'Não foi possível concluir. Tente de novo.');
        requestAnimationFrame(() => alvo.current?.focus());
        return;
      }
      marcarAlterado?.(false);
      router.push(`${ROTA_PERFIS}?aviso=salvo`);
    });

  const barra = (
    <>
      <button className="mx-botao" type="submit" form={idForm} disabled={pendente}>{pendente ? 'Salvando…' : 'Salvar'}</button>
      {janela
        ? <a className="mx-botao-secundario" href={janela.urlDaLista} onClick={(e) => { e.preventDefault(); janela.pedirFechar(); }}>Cancelar</a>
        : <Link className="mx-botao-secundario" href={ROTA_PERFIS}>Cancelar</Link>}
    </>
  );

  return (
    <>
      <form id={idForm} noValidate onSubmit={(e) => { e.preventDefault(); salvar(); }}>
        <p ref={alvo} className="erro erro-pagina" role="alert" tabIndex={-1} hidden={!erro}>{erro}</p>
        <div className="tabela-rolavel">
          <table className="matriz-plataforma">
            <caption className="sr-only">Permissões do perfil {rotulo}</caption>
            <thead>
              <tr>
                <th scope="col">Assunto</th>
                {VERBOS_PLATAFORMA.map((v) => <th key={v} scope="col">{ROTULO_VERBO_PLATAFORMA[v]}</th>)}
              </tr>
            </thead>
            <tbody>
              {LINHAS_MATRIZ.map((l) => (
                <tr key={l.rotulo}>
                  <th scope="row">
                    {l.rotulo}
                    {l.tipo === 'perfis' && <span className="selo-matriz">Só o Master</span>}
                    {l.tipo === 'assunto' && assuntoComFixo(perfil, l.assunto) && <span className="selo-matriz">Fixo</span>}
                  </th>
                  {l.tipo === 'perfis' ? (
                    <td colSpan={VERBOS_PLATAFORMA.length}>
                      <span className="apoio">Exclusivo do perfil Master</span>
                    </td>
                  ) : (
                    VERBOS_PLATAFORMA.map((v) => {
                      if (!verboSeAplica(l.assunto, v)) return <td key={v}><span className="nao-se-aplica" aria-label="Não se aplica">—</span></td>;
                      const fixo = parFixo(perfil, l.assunto, v);
                      return (
                        <td key={v}>
                          <input
                            type="checkbox"
                            className="mx-checkbox"
                            checked={matriz[l.assunto][v]}
                            disabled={fixo}
                            aria-label={`${l.rotulo}: ${ROTULO_VERBO_PLATAFORMA[v]}${fixo ? ', fixo' : ''}`}
                            onChange={(e) => setMatriz({ ...matriz, [l.assunto]: { ...matriz[l.assunto], [v]: e.target.checked } })}
                          />
                        </td>
                      );
                    })
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {janela ? janela.rodape && createPortal(barra, janela.rodape) : <div className="rodape-pagina">{barra}</div>}
      </form>
    </>
  );
}
