'use client';
import { Chip, Dialogo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { LIMITES_NOTIFICACAO, NotificacaoTipo, type NotificacaoPublicacao } from '@macuxierp/core/contracts';
import { linhaPublicacao, TEXTOS_PUBLICACAO as T, type DestinoPublicacao } from '@macuxierp/core/web';
import { FUSO_PADRAO } from '@macuxierp/platform-sdk';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { publicarNotificacaoAcao, retirarNotificacaoAcao } from '@/lib/acoes-cliente';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { TOM_CHIP, ROTULO_TIPO } from '@/lib/notificacoes-pagina';
import { TOM_TIPO_NOTIFICACAO } from '@macuxierp/core/web';

export interface EmpresaOpcao { id: string; nome: string }

const VAZIO = { tipo: 'aviso' as NotificacaoTipo, titulo: '', texto: '', link: '', destino: 'todas' as DestinoPublicacao, empresa_id: '' };

/**
 * T-0153: publicação de comunicados do sino na Plataforma (RN-CORE-49). Um bloco só: lista das publicações (escolha uma para retirar) e o
 * formulário na grade de 12 colunas (campo curto em 2 colunas, texto em 8 e link em 4). Uma barra no rodapé do bloco: Publicar à esquerda e
 * Retirar (vermelho) à direita, com confirmação. O `publicacao_id` nasce na abertura e só muda depois de publicar (idempotência no reenvio).
 */
export function PainelPublicacao({ publicacoes, empresas, proximoCursor }: { publicacoes: NotificacaoPublicacao[]; empresas: EmpresaOpcao[]; proximoCursor: string | null }) {
  const roteador = useRouter();
  const [f, setF] = useState(VAZIO);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [id, setId] = useState('');
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [resultado, chave, mostrar] = useResultado();
  useEffect(() => { setId(crypto.randomUUID()); }, []);
  const mudar = (campo: keyof typeof VAZIO, valor: string) => setF((a) => ({ ...a, [campo]: valor }));

  const publicar = async () => {
    setOcupado(true);
    setErros({});
    try {
      const r = await publicarNotificacaoAcao(f, id);
      if (r.ok) {
        mostrar(resultadoSucesso(r.valor.repetida ? T.jaPublicado : T.sucesso(r.valor.empresas)));
        setF(VAZIO);
        setId(crypto.randomUUID());
        roteador.refresh();
      } else {
        setErros(r.campos);
        mostrar(resultadoErro(r.erro));
        if (r.chaveNova) setId(crypto.randomUUID());
      }
    } finally {
      setOcupado(false);
    }
  };
  const retirar = async () => {
    if (!escolhida) return;
    setConfirmando(false);
    setOcupado(true);
    try {
      const r = await retirarNotificacaoAcao(escolhida);
      mostrar(r.ok ? resultadoSucesso('Comunicado retirado.') : resultadoErro(r.erro));
      if (r.ok) {
        setEscolhida(null);
        roteador.refresh();
      }
    } finally {
      setOcupado(false);
    }
  };

  const linhas = publicacoes.map((p) => ({ p, l: linhaPublicacao(p, FUSO_PADRAO) }));
  const alvo = linhas.find((x) => x.p.publicacao_id === escolhida);
  const campo = (rotulo: string, cls: string, nome: string, filho: React.ReactNode, max?: number, valor?: string) => (
    <div className={`campo ${cls}`}>
      <label>
        <span>{rotulo}{max ? <span className="contador-campo" aria-hidden="true">{T.contador((valor ?? '').length, max)}</span> : null}</span>
        {filho}
      </label>
      {erros[nome] && <span className="erro-campo" role="alert">{erros[nome]}</span>}
    </div>
  );

  return (
    <section className="bloco" aria-label={T.titulo}>
      <h2 className="titulo-cartao">{T.subtitulo}</h2>
      {linhas.length === 0 ? (
        <p className="apoio">{T.vazio}</p>
      ) : (
        <div className="tabela-rolavel">
          <table className="tabela-notificacoes">
            <thead><tr><th scope="col"><span className="so-leitor">Escolher</span></th><th scope="col">Título</th><th scope="col">Tipo</th><th scope="col">Publicado em</th><th scope="col">Empresas</th><th scope="col">Situação</th></tr></thead>
            <tbody>
              {linhas.map(({ p, l }) => (
                <tr key={p.publicacao_id}>
                  <td><input type="radio" name="publicacao" aria-label={`Escolher ${l.titulo}`} checked={escolhida === p.publicacao_id} disabled={!l.pode_retirar} onChange={() => setEscolhida(p.publicacao_id)} /></td>
                  <td>{l.titulo}</td>
                  <td><Chip tom={TOM_CHIP[TOM_TIPO_NOTIFICACAO[p.tipo]]}>{l.tipo}</Chip></td>
                  <td className="num">{l.publicado_em}</td>
                  <td className="num">{l.empresas}</td>
                  <td>{l.situacao}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {proximoCursor && <p className="apoio"><a href={`/config/notificacoes?cursor=${encodeURIComponent(proximoCursor)}`}>Mais antigas</a></p>}
      <form className="formulario" onSubmit={(e) => { e.preventDefault(); void publicar(); }} aria-label="Nova publicação" id="form-publicacao">
        {campo('Tipo', 'campo-col-2 campo-inicio-linha', 'tipo', (
          <select value={f.tipo} onChange={(e) => mudar('tipo', e.target.value)}>
            {NotificacaoTipo.options.map((t) => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
          </select>
        ))}
        {campo('Título', 'campo-col-6', 'titulo', <input value={f.titulo} maxLength={LIMITES_NOTIFICACAO.titulo} onChange={(e) => mudar('titulo', e.target.value)} />, LIMITES_NOTIFICACAO.titulo, f.titulo)}
        {campo('Destino', f.destino === 'empresa' ? 'campo-col-2' : 'campo-col-4', 'destino', (
          <select value={f.destino} onChange={(e) => mudar('destino', e.target.value)}>
            <option value="todas">{T.destinoTodas}</option>
            <option value="empresa">Uma empresa</option>
          </select>
        ))}
        {f.destino === 'empresa' && campo('Empresa', 'campo-col-2', 'empresa', (
          <select value={f.empresa_id} onChange={(e) => mudar('empresa_id', e.target.value)}>
            <option value="">Escolha</option>
            {empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
          </select>
        ))}
        {campo('Texto', 'campo-8 campo-inicio-linha', 'texto', <textarea rows={3} value={f.texto} maxLength={LIMITES_NOTIFICACAO.texto} onChange={(e) => mudar('texto', e.target.value)} />, LIMITES_NOTIFICACAO.texto, f.texto)}
        {campo('Link (opcional)', 'campo-medio', 'link', <input value={f.link} maxLength={LIMITES_NOTIFICACAO.link} placeholder="/caminho ou https://" onChange={(e) => mudar('link', e.target.value)} />)}
      </form>
      <ResultadoAcao resultado={resultado} chave={chave} />
      <div className="barra-acoes barra-bloco">
        <button className="mx-botao" type="submit" form="form-publicacao" disabled={ocupado || id === ''}>{T.publicar}</button>
        <button className="mx-botao-secundario botao-perigo-contorno botao-direita" type="button" disabled={ocupado || !alvo} onClick={() => setConfirmando(true)}>{T.retirar}</button>
      </div>
      {confirmando && alvo && (
        <Dialogo
          titulo={T.confirmaRetirar}
          aviso={`"${alvo.l.titulo}" deixa de aparecer no sino de ${alvo.l.empresas} ${alvo.l.empresas === '1' ? 'empresa' : 'empresas'}.`}
          aoFechar={() => setConfirmando(false)}
          rodape={(
            <div className="barra-acoes">
              <button className="mx-botao" type="button" onClick={() => void retirar()}>{T.retirar}</button>
              <button className="mx-botao-secundario" type="button" onClick={() => setConfirmando(false)}>Cancelar</button>
            </div>
          )}
        >
          <></>
        </Dialogo>
      )}
    </section>
  );
}
