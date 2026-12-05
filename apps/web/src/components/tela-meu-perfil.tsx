'use client';
import { formatarDocumento } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import { ResultadoAcao, TabelaDensa, useResultado, type ColunaTabela } from '@macuxierp/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type ChangeEvent } from 'react';
import { salvarFotoPerfilBkoAcao, salvarFotoPerfilPlataformaAcao } from '@/lib/acoes-cliente';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';

export interface FilialPerfil {
  id: string;
  codigo?: string | null;
  nome: string;
  cnpj?: string | null;
  cidade?: string | null;
  uf?: string | null;
  matriz?: boolean;
}

export interface TelaMeuPerfilProps {
  modo: 'bko' | 'plataforma';
  nome: string;
  email?: string | null;
  perfil: string;
  empresa?: string | null;
  ultimoAcesso?: string | null;
  fuso?: string;
  fotoDataUrl?: string | null;
  filiais?: readonly FilialPerfil[];
  hrefSenha: string;
  hrefInicio: string;
}

const TIPOS_IMAGEM_ACEITOS = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_DATA_URL_CHARS = 400_000;
const TAMANHO_AVATAR_PX = 256;

const iniciaisDe = (nome: string): string =>
  nome
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('') || '?';

function lerArquivoComoDataUrl(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => (typeof leitor.result === 'string' ? resolve(leitor.result) : reject(new Error('Leitura inválida')));
    leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
    leitor.readAsDataURL(arquivo);
  });
}

/** Redimensiona a imagem no navegador para até 256×256 quando o canvas estiver disponível, mantendo o payload bem abaixo de 400 KB. */
async function prepararDataUrlFoto(arquivo: File): Promise<string> {
  const bruto = await lerArquivoComoDataUrl(arquivo);
  if (typeof document === 'undefined' || typeof Image === 'undefined') return bruto;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const lado = Math.min(img.width, img.height);
        const sx = Math.max(0, Math.floor((img.width - lado) / 2));
        const sy = Math.max(0, Math.floor((img.height - lado) / 2));
        const destino = Math.min(TAMANHO_AVATAR_PX, lado || TAMANHO_AVATAR_PX);
        const canvas = document.createElement('canvas');
        canvas.width = destino;
        canvas.height = destino;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(bruto);
        ctx.drawImage(img, sx, sy, lado || destino, lado || destino, 0, 0, destino, destino);
        const tipoSaida = arquivo.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const otimizado = canvas.toDataURL(tipoSaida, 0.85);
        if (otimizado.length <= MAX_DATA_URL_CHARS) return resolve(otimizado);
        const jpeg = canvas.toDataURL('image/jpeg', 0.78);
        resolve(jpeg.length <= MAX_DATA_URL_CHARS ? jpeg : bruto);
      } catch {
        resolve(bruto);
      }
    };
    img.onerror = () => resolve(bruto);
    img.src = bruto;
  });
}

function formatarCidadeUf(f: FilialPerfil): string {
  if (f.cidade && f.uf) return `${f.cidade} / ${f.uf}`;
  if (f.cidade) return f.cidade;
  if (f.uf) return f.uf;
  return '—';
}

/**
 * Tela "Meu perfil" compartilhada entre BKO e Plataforma (T-0171, simulação v2 aprovada pelo Alexandre):
 * - Cabeçalho com avatar 60 px (foto ou iniciais) + botão discreto de troca, nome e subtítulo (perfil · empresa),
 *   sem redundâncias ("Conta ativa", chip "Ativo" ou nome repetido).
 * - Grade horizontal larga para o e-mail de acesso não espremer (2.2fr 1.2fr 1fr no desktop).
 * - Cartão "Filiais vinculadas" com tabela responsiva abaixo (quando houver filiais).
 * - Barra única de ações embaixo (Alterar foto, Alterar senha, Voltar ao início à esquerda; Remover foto à direita).
 */
export function TelaMeuPerfil({
  modo,
  nome,
  email,
  perfil,
  empresa,
  ultimoAcesso,
  fuso = 'America/Manaus',
  fotoDataUrl = null,
  filiais,
  hrefSenha,
  hrefInicio,
}: TelaMeuPerfilProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [foto, setFoto] = useState<string | null>(fotoDataUrl ?? null);
  const [pendente, iniciar] = useTransition();
  const [resultado, chaveResultado, mostrar, limpar] = useResultado();

  const salvarFoto = (novaFoto: string | null) => {
    limpar();
    iniciar(async () => {
      const r =
        modo === 'bko'
          ? await salvarFotoPerfilBkoAcao(novaFoto)
          : await salvarFotoPerfilPlataformaAcao(novaFoto);
      if (!r.ok) {
        mostrar(resultadoErro(r.erro || 'Não foi possível atualizar a foto de perfil.'));
        return;
      }
      setFoto(r.fotoDataUrl);
      mostrar(resultadoSucesso(r.fotoDataUrl ? 'Foto de perfil atualizada.' : 'Foto de perfil removida.'));
      router.refresh();
    });
  };

  const aoEscolherArquivo = async (ev: ChangeEvent<HTMLInputElement>) => {
    const arquivo = ev.target.files?.[0];
    ev.target.value = '';
    if (!arquivo) return;
    if (!TIPOS_IMAGEM_ACEITOS.has(arquivo.type)) {
      mostrar(resultadoErro('Escolha uma imagem PNG, JPEG ou WebP.'));
      return;
    }
    try {
      const dataUrl = await prepararDataUrlFoto(arquivo);
      if (dataUrl.length > MAX_DATA_URL_CHARS) {
        mostrar(resultadoErro('A imagem escolhida é muito grande. Tente uma imagem menor (até 400 KB).'));
        return;
      }
      salvarFoto(dataUrl);
    } catch {
      mostrar(resultadoErro('Não foi possível ler a imagem selecionada.'));
    }
  };

  const colunasFiliais: ColunaTabela<FilialPerfil>[] = [
    {
      id: 'codigo',
      titulo: 'Código',
      largura: '1%',
      celula: (f) => <span className="sem-quebra">{f.codigo || '—'}</span>,
    },
    {
      id: 'filial',
      titulo: 'Filial',
      celula: (f) => (
        <span className="perfil-filial-nome">
          {f.nome}
          {f.matriz ? <span className="selo selo-ativo perfil-selo-matriz">Matriz</span> : null}
        </span>
      ),
    },
    {
      id: 'cnpj',
      titulo: 'CNPJ',
      largura: '1%',
      celula: (f) => <span className="sem-quebra">{f.cnpj ? formatarDocumento(f.cnpj) : '—'}</span>,
    },
    {
      id: 'cidade',
      titulo: 'Cidade / UF',
      largura: '1%',
      celula: (f) => <span className="sem-quebra">{formatarCidadeUf(f)}</span>,
    },
    {
      id: 'papel',
      titulo: 'Papel',
      largura: '1%',
      celula: () => <span className="sem-quebra">{perfil}</span>,
    },
  ];

  const subtitulo = [perfil, empresa].filter(Boolean).join(' · ');
  const ultimoAcessoTexto = ultimoAcesso ? formatarDataHora(ultimoAcesso, fuso) : '—';

  return (
    <div className="tela-perfil">
      <section className="bloco perfil-cartao" aria-label="Dados cadastrais">
        <div className="perfil-cabecalho">
          <div className="perfil-avatar-caixa">
            <span className="perfil-avatar" aria-hidden="true">
              {foto ? <img src={foto} alt="" className="avatar-foto" /> : iniciaisDe(nome)}
            </span>
            <button
              type="button"
              className="perfil-avatar-botao"
              disabled={pendente}
              aria-label="Alterar foto de perfil"
              title="Alterar foto de perfil"
              onClick={() => inputRef.current?.click()}
            >
              <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2.5 7.5A1.5 1.5 0 0 1 4 6h1.6l1.1-1.5A1.5 1.5 0 0 1 7.9 4h4.2a1.5 1.5 0 0 1 1.2.5L14.4 6H16a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5v-7Z" />
                <circle cx="10" cy="11" r="2.75" />
              </svg>
            </button>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="so-leitor"
              aria-label="Selecionar foto de perfil"
              onChange={(ev) => void aoEscolherArquivo(ev)}
            />
          </div>
          <div className="perfil-identidade">
            <h2 className="perfil-nome">{nome}</h2>
            {subtitulo && <p className="perfil-subtitulo">{subtitulo}</p>}
          </div>
        </div>

        <dl className="dados perfil-grade-dados">
          <div className="perfil-campo-email">
            <dt>E-mail de acesso</dt>
            <dd>{email || '—'}</dd>
          </div>
          <div>
            <dt>Perfil de acesso</dt>
            <dd>{perfil}</dd>
          </div>
          <div>
            <dt>Último acesso</dt>
            <dd className="num">{ultimoAcessoTexto}</dd>
          </div>
          {empresa && (
            <div className="dado-linha-inteira">
              <dt>Empresa ativa</dt>
              <dd>{empresa}</dd>
            </div>
          )}
        </dl>
      </section>

      {filiais !== undefined && (
        <section className="bloco perfil-filiais" aria-labelledby="h-filiais-vinculadas">
          <div className="cabecalho-bloco">
            <h2 id="h-filiais-vinculadas">
              Filiais vinculadas <span className="contagem">· {filiais.length}</span>
            </h2>
          </div>
          <div className="cartao-tabela">
            <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor">
              <TabelaDensa
                colunas={colunasFiliais}
                linhas={[...filiais]}
                chaveLinha={(f) => f.id}
                textoVazio="Nenhuma filial vinculada."
                legenda="Filiais vinculadas"
              />
            </div>
          </div>
        </section>
      )}

      <ResultadoAcao resultado={resultado} chave={chaveResultado} />

      <div className="barra-acoes barra-bloco perfil-barra-acoes">
        <button
          type="button"
          className="mx-botao"
          disabled={pendente}
          onClick={() => inputRef.current?.click()}
        >
          {pendente ? 'Salvando…' : 'Alterar foto'}
        </button>
        <Link className="mx-botao-secundario" href={hrefSenha}>
          Alterar senha
        </Link>
        <Link className="mx-botao-secundario" href={hrefInicio}>
          Voltar ao início
        </Link>
        {foto && (
          <button
            type="button"
            className="mx-botao-destrutivo botao-direita"
            disabled={pendente}
            onClick={() => salvarFoto(null)}
          >
            Remover foto
          </button>
        )}
      </div>
    </div>
  );
}
