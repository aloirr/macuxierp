'use client';
import { Dialogo } from '@macuxierp/ui';
import { useId, useState, useTransition } from 'react';

export const LIMITE_NOME_INTEGRACAO = 80;
export const ERRO_NOME_VAZIO = 'Informe o nome da integração.';
export const ERRO_SALVAR_NOME = 'Não foi possível salvar o nome. Tente de novo.';

/** Valida o nome editável: sem espaços nas pontas, de 1 a 80 caracteres. */
export function validarNomeIntegracao(texto: string): { ok: true; valor: string } | { ok: false; erro: string } {
  const v = texto.trim();
  if (v === '') return { ok: false, erro: ERRO_NOME_VAZIO };
  if (v.length > LIMITE_NOME_INTEGRACAO) return { ok: false, erro: `Use até ${LIMITE_NOME_INTEGRACAO} caracteres.` };
  return { ok: true, valor: v };
}

/**
 * Janela "Editar integração" (T-0166): o Código só se lê (é o mostrado no bloco); o Nome é editável. Rodapé com Salvar e Cancelar
 * juntos. `salvar` é da tela: a API do nome (banco-dados → engenheiro-software) ainda não existe, então o botão "Editar" do bloco só
 * aparece quando a tela recebe o `salvar` e a API manda o nome.
 */
export function EditarIntegracao({ codigo, nome, salvar, aoFechar }: { codigo: string; nome: string; salvar: (nome: string) => Promise<{ ok: boolean; erro?: string }>; aoFechar: () => void }) {
  const id = useId();
  const [valor, setValor] = useState(nome);
  const [erro, setErro] = useState('');
  const [pendente, iniciar] = useTransition();
  const enviar = () => {
    const v = validarNomeIntegracao(valor);
    if (!v.ok) return setErro(v.erro);
    setErro('');
    iniciar(async () => {
      const r = await salvar(v.valor);
      if (r.ok) aoFechar();
      else setErro(r.erro || ERRO_SALVAR_NOME);
    });
  };
  return (
    <Dialogo
      titulo="Editar integração"
      tamanho="media"
      aoFechar={aoFechar}
      rodape={
        <div className="barra-acoes">
          <button type="submit" form={`${id}-form`} className="mx-botao" disabled={pendente}>Salvar</button>
          <button type="button" className="mx-botao-secundario" onClick={aoFechar}>Cancelar</button>
        </div>
      }
    >
      <form id={`${id}-form`} noValidate className="formulario" onSubmit={(ev) => { ev.preventDefault(); enviar(); }}>
        <div className="campo campo-curto">
          <span>Código</span>
          <p className="valor-leitura sem-quebra">{codigo}</p>
        </div>
        <label className="campo campo-largo">
          <span>Nome</span>
          <input name="nome" value={valor} maxLength={LIMITE_NOME_INTEGRACAO + 20} autoComplete="off" aria-invalid={erro ? true : undefined} aria-describedby={erro ? `${id}-erro` : undefined} onChange={(e) => setValor(e.target.value)} />
        </label>
        {erro && <p id={`${id}-erro`} className="erro-campo" role="alert">{erro}</p>}
      </form>
    </Dialogo>
  );
}
