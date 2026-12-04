/**
 * Rotas de Perfis de acesso editáveis por empresa (P2, P1P2-SIM aprovado 03/12/2026; prints 04..06, 08; RN-CORE-60).
 * Todas usam `core.usuario.gerir` (administrador da empresa), revalidam as regras no domínio e auditam na mesma transação.
 */
import { randomUUID } from 'node:crypto';
import { definirRota, erros, type RotaModulo } from '@macuxierp/platform-sdk';
import {
  Id,
  MatrizPerfisAcesso,
  PerfilAcessoCriar,
  PerfilAcessoEditar,
  PerfilAcessoSituacao,
  PerfisAcessoConsulta,
  type PerfilAcessoItem,
} from '../contracts';
import {
  avaliarEdicaoPerfilAcesso,
  avaliarExclusaoPerfilAcesso,
  avaliarSituacaoPerfilAcesso,
  ESCOPO_PADRAO_POR_BASE,
  gerarCodigoPerfil,
  normalizarMatrizPerfil,
  origemAposEdicaoPerfil,
} from '../domain';
import type { LinhaPerfilAcesso, RepositorioCore } from './portas';

function idDoParam(params: Record<string, string>): string {
  const r = Id.safeParse(params.id);
  if (!r.success) throw erros.validacao({ id: 'UUID inválido' });
  return r.data;
}

export function perfilAcessoDto(p: LinhaPerfilAcesso): PerfilAcessoItem {
  const matriz = MatrizPerfisAcesso.parse(p.permissoes);
  return {
    id: p.id,
    codigo: p.codigo,
    nome: p.nome,
    origem: p.origem,
    base_perfil: p.base_perfil,
    escopo: p.escopo,
    permissoes: matriz,
    ativo: p.ativo,
    usuarios: p.usuarios,
    updated_at: p.updated_at.toISOString(),
  };
}

export function rotasPerfisAcesso(repo: RepositorioCore, novoId: () => string = randomUUID): RotaModulo[] {
  return [
    definirRota({
      metodo: 'GET',
      caminho: '/perfis-acesso',
      acao: 'core.usuario.gerir',
      consulta: PerfisAcessoConsulta,
      async executar(c, { consulta }) {
        const linhas = await repo.listarPerfisAcesso(c.tx, {
          busca: consulta.busca,
          situacao: consulta.situacao,
        });
        return { corpo: { itens: linhas.map(perfilAcessoDto) } };
      },
    }),

    definirRota({
      metodo: 'POST',
      caminho: '/perfis-acesso',
      acao: 'core.usuario.gerir',
      corpo: PerfilAcessoCriar,
      async executar(c, { corpo }) {
        const permissoes = normalizarMatrizPerfil(corpo.permissoes);
        const id = novoId();
        const sufixo = id.replace(/-/g, '').slice(0, 6);
        const codigo = gerarCodigoPerfil(corpo.nome, sufixo);
        const escopo = corpo.escopo !== undefined && corpo.escopo !== ''
          ? corpo.escopo
          : ESCOPO_PADRAO_POR_BASE[corpo.base_perfil];
        const criado = await repo.criarPerfilAcesso(
          c.tx,
          { id, codigo, nome: corpo.nome, base_perfil: corpo.base_perfil, escopo, permissoes },
          c.agora,
        );
        const dto = perfilAcessoDto(criado);
        await c.auditar({
          acao: 'core.perfil_acesso.criado',
          entidade: 'perfil_acesso',
          entidade_id: dto.id,
          depois: {
            codigo: dto.codigo,
            nome: dto.nome,
            base_perfil: dto.base_perfil,
            origem: dto.origem,
            escopo: dto.escopo,
            permissoes: dto.permissoes,
          },
        });
        return { status: 201, corpo: dto };
      },
    }),

    definirRota({
      metodo: 'PUT',
      caminho: '/perfis-acesso/:id',
      acao: 'core.usuario.gerir',
      corpo: PerfilAcessoEditar,
      async executar(c, { params, corpo }) {
        const id = idDoParam(params);
        const atual = await repo.perfilAcessoPorId(c.tx, id);
        if (!atual) throw erros.naoEncontrado('Perfil de acesso');

        const permissoes = normalizarMatrizPerfil(corpo.permissoes);
        const decisao = avaliarEdicaoPerfilAcesso(atual, { base_perfil: corpo.base_perfil, permissoes });
        if (!decisao.ok) throw erros.regra('RN-CORE-60', decisao.mensagem);

        const origem = origemAposEdicaoPerfil(atual.codigo, corpo.nome, corpo.base_perfil, permissoes);
        const escopo = corpo.escopo !== undefined ? corpo.escopo : atual.escopo;
        const salvo = await repo.editarPerfilAcesso(
          c.tx,
          id,
          { nome: corpo.nome, origem, base_perfil: corpo.base_perfil, escopo, permissoes },
          c.agora,
        );
        if (!salvo) throw erros.naoEncontrado('Perfil de acesso');
        const dto = perfilAcessoDto(salvo);
        await c.auditar({
          acao: 'core.perfil_acesso.alterado',
          entidade: 'perfil_acesso',
          entidade_id: dto.id,
          antes: {
            nome: atual.nome,
            base_perfil: atual.base_perfil,
            origem: atual.origem,
            escopo: atual.escopo,
            permissoes: atual.permissoes,
          },
          depois: {
            nome: dto.nome,
            base_perfil: dto.base_perfil,
            origem: dto.origem,
            escopo: dto.escopo,
            permissoes: dto.permissoes,
          },
        });
        return { corpo: dto };
      },
    }),

    definirRota({
      metodo: 'PATCH',
      caminho: '/perfis-acesso/:id/situacao',
      acao: 'core.usuario.gerir',
      corpo: PerfilAcessoSituacao,
      async executar(c, { params, corpo }) {
        const id = idDoParam(params);
        const atual = await repo.perfilAcessoPorId(c.tx, id);
        if (!atual) throw erros.naoEncontrado('Perfil de acesso');

        const decisao = avaliarSituacaoPerfilAcesso(atual, corpo.ativo);
        if (!decisao.ok) throw erros.regra('RN-CORE-60', decisao.mensagem);

        const salvo = await repo.definirSituacaoPerfilAcesso(c.tx, id, corpo.ativo, c.agora);
        if (!salvo) throw erros.naoEncontrado('Perfil de acesso');
        const dto = perfilAcessoDto(salvo);
        await c.auditar({
          acao: 'core.perfil_acesso.situacao',
          entidade: 'perfil_acesso',
          entidade_id: dto.id,
          antes: { ativo: atual.ativo },
          depois: { ativo: dto.ativo },
        });
        return { corpo: dto };
      },
    }),

    definirRota({
      metodo: 'DELETE',
      caminho: '/perfis-acesso/:id',
      acao: 'core.usuario.gerir',
      async executar(c, { params }) {
        const id = idDoParam(params);
        const atual = await repo.perfilAcessoPorId(c.tx, id);
        if (!atual) throw erros.naoEncontrado('Perfil de acesso');

        const decisao = avaliarExclusaoPerfilAcesso(atual);
        if (!decisao.ok) {
          if (decisao.status === 409) throw erros.conflito(decisao.mensagem);
          throw erros.regra('RN-CORE-60', decisao.mensagem);
        }

        const excluido = await repo.excluirPerfilAcesso(c.tx, id, c.agora);
        if (!excluido) throw erros.naoEncontrado('Perfil de acesso');
        await c.auditar({
          acao: 'core.perfil_acesso.excluido',
          entidade: 'perfil_acesso',
          entidade_id: atual.id,
          antes: { codigo: atual.codigo, nome: atual.nome, origem: atual.origem },
        });
        return { corpo: { id: atual.id, excluido: true } };
      },
    }),
  ];
}
