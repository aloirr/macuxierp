'use client';
import { Chip, Dialogo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type ColunaTabela } from '@macuxierp/ui';
import { LIMITES_NOTIFICACAO, NotificacaoTipo, type NotificacaoPublicacao } from '@macuxierp/core/contracts';
import { linhaPublicacao, TEXTOS_PUBLICACAO as T, TOM_TIPO_NOTIFICACAO, type DestinoPublicacao } from '@macuxierp/core/web';
import { FUSO_PADRAO } from '@macuxierp/platform-sdk';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { publicarNotificacaoAcao, retirarNotificacaoAcao } from '@/lib/acoes-cliente';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { TOM_CHIP, ROTULO_TIPO } from '@/lib/notificacoes-pagina';

export interface EmpresaOpcao { id: string; nome: string }

const VAZIO = { tipo: 'aviso' as NotificacaoTipo, titulo: '', texto: '', link: '', destino: 'todas' as DestinoPublicacao, empresa_id: '' };

type LinhaTabela = { p: NotificacaoPublicacao; l: ReturnType<typeof linhaPublicacao> };

/**
 * T-0153 / Onda 1: publicação de comunicados do sino na Plataforma (RN-CORE-49), em paridade com `/config/comunicados` do FDV.
 * TabelaDensa com `MenuAcoes` (`Ações ▾` → `Retirar`) na última coluna, formulário na grade de 12 colunas e barra única no rodapé
 * do bloco (`Publicar` e `Mais antigas`).
 */
export function PainelPublicacao({ publicacoes, empresas, proximoCursor }: { publicacoes: NotificacaoPublicacao[]; empresas: EmpresaOpcao[]; proximoCursor: string | null }) {
  const roteador = useRouter();
  const [f, setF] = useState(VAZIO);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [id, setId] = useState('');
  const [alvo, setAlvo] = useState<LinhaTabela | null>(null);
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
    if (!alvo) return;
    const alvoAtual = alvo;
    setAlvo(null);
    setOcupado(true);
    try {
      const r = await retirarNotificacaoAcao(alvoAtual.p.publicacao_id);
      mostrar(r.ok ? resultadoSucesso('Comunicado retirado.') : resultadoErro(r.erro));
      if (r.ok) roteador.refresh();
    } finally {
      setOcupado(false);
    }
  };

  const linhas: LinhaTabela[] = publicacoes.map((p) => ({ p, l: linhaPublicacao(p, FUSO_PADRAO) }));
  const colunas: ColunaTabela<LinhaTabela>[] = [
    { id: 'titulo', titulo: 'Título', celula: ({ l }) => l.titulo },
    { id: 'tipo', titulo: 'Tipo', tipo: 'status', celula: ({ p, l }) => <Chip tom={TOM_CHIP[TOM_TIPO_NOTIFICACAO[p.tipo]]}>{l.tipo}</Chip> },
    { id: 'publicado_em', titulo: 'Publicado em', tipo: 'data', celula: ({ l }) => l.publicado_em },
    { id: 'empresas', titulo: 'Empresas', tipo: 'numero', celula: ({ l }) => l.empresas },
    { id: 'situacao', titulo: 'Situação', celula: ({ l }) => l.situacao },
    {
      id: 'acoes',
      titulo: 'Ações',
      largura: '1%',
      celula: (item) =>
        item.l.pode_retirar ? (
          <MenuAcoes
            rotuloLinha={item.l.titulo}
            acoes={[{ chave: 'retirar', rotulo: T.retirar, perigo: true, desabilitado: ocupado, aoAcionar: () => setAlvo(item) }]}
          />
        ) : (
          <span className="apoio">—</span>
        ),
    },
  ];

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
      {linhas.length === 0 ? (
        <p className="apoio">{T.vazio}</p>
      ) : (
        <div className="cartao-tabela">
          <div className="tabela-rolavel com-sinal-rolagem acoes-direita legenda-so-leitor">
            <TabelaDensa
              colunas={colunas}
              linhas={linhas}
              chaveLinha={({ p }) => p.publicacao_id}
              textoVazio={T.vazio}
              legenda={T.titulo}
            />
          </div>
        </div>
      )}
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
      <div className="rodape-pagina" role="region" aria-label="Ações da página">
        <button className="mx-botao" type="submit" form="form-publicacao" disabled={ocupado || id === ''}>{T.publicar}</button>
        <BotaoAtualizar desabilitado={ocupado} />
        {proximoCursor && (
          <a className="mx-botao-secundario" href={`/plataforma/notificacoes?cursor=${encodeURIComponent(proximoCursor)}`}>Mais antigas</a>
        )}
      </div>
      {alvo && (
        <Dialogo
          titulo={T.confirmaRetirar}
          aviso={`"${alvo.l.titulo}" deixa de aparecer no sino de ${alvo.l.empresas} ${alvo.l.empresas === '1' ? 'empresa' : 'empresas'}.`}
          aoFechar={() => setAlvo(null)}
          rodape={(
            <div className="barra-acoes">
              <button className="mx-botao-destrutivo" type="button" onClick={() => void retirar()}>{T.retirar}</button>
              <button className="mx-botao-secundario" type="button" onClick={() => setAlvo(null)}>Cancelar</button>
            </div>
          )}
        >
          <></>
        </Dialogo>
      )}
    </section>
  );
}
