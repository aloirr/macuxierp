/**
 * Contratos e regras puras de Suporte Técnico e atalho da Biblioteca de Conhecimento (T-0239).
 * Paridade 1:1 com Macuxi FDV (`T-0251`).
 */
import { z } from 'zod';

export const URL_BIBLIOTECA_OFICIAL = 'https://biblioteca.macuxifdv.com.br';
export const EMAIL_SUPORTE_TECNICO = 'suporte@macuxifdv.com.br';

export const CATEGORIAS_SUPORTE_TECNICO = [
  'Dúvida operacional',
  'Erro ou lentidão',
  'Acesso e senha',
  'Integração / API',
  'Fiscal e notas',
  'Outro',
] as const;

export const URGENCIAS_SUPORTE_TECNICO = ['baixa', 'normal', 'alta', 'critica'] as const;

export const SuporteChamadoEntrada = z
  .object({
    sistema: z.enum(['ERP', 'FDV', 'Biblioteca', 'E-mail']).default('ERP'),
    categoria: z.string().trim().min(2, 'Selecione a categoria do atendimento.').max(80),
    urgencia: z.enum(URGENCIAS_SUPORTE_TECNICO).default('normal'),
    assunto: z.string().trim().min(3, 'Informe o assunto (mínimo 3 caracteres).').max(160),
    descricao: z.string().trim().min(10, 'Descreva o ocorrido com pelo menos 10 caracteres.').max(4000),
    usuario_nome: z.string().trim().max(160).optional(),
    usuario_email: z.string().trim().email().max(200).optional(),
    empresa_nome: z.string().trim().max(160).optional(),
    perfil: z.string().trim().max(80).optional(),
  })
  .strict();
export type SuporteChamadoEntrada = z.infer<typeof SuporteChamadoEntrada>;

export const SuporteChamadoResposta = z.object({
  id: z.string().min(1),
  protocolo: z.string().min(8),
  email_destino: z.string().email(),
  caixa_suporte_id: z.string().optional(),
  status_envio: z.enum(['enviado', 'enfileirado', 'pendente_smtp']),
  created_at: z.string(),
});
export type SuporteChamadoResposta = z.infer<typeof SuporteChamadoResposta>;

/** Monta o e-mail interno destinado a `suporte@macuxifdv.com.br` com os dados cadastrais do solicitante e empresa. */
export function montarEmailSuporteTecnico(dados: {
  protocolo: string;
  usuario_nome: string;
  usuario_email: string;
  empresa_nome: string;
  perfil: string;
  sistema: string;
  categoria: string;
  urgencia: string;
  assunto: string;
  descricao: string;
}): { para: string; assunto: string; texto: string; html: string } {
  const assuntoEmail = `[Suporte ${dados.protocolo}] [${dados.sistema}] ${dados.assunto}`;
  const escapar = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const texto = [
    `Novo chamado de Suporte Técnico — Protocolo ${dados.protocolo}`,
    '',
    `Solicitante: ${dados.usuario_nome}`,
    `E-mail: ${dados.usuario_email}`,
    `Empresa: ${dados.empresa_nome || 'Plataforma Macuxi'}`,
    `Perfil: ${dados.perfil || 'Não informado'}`,
    `Sistema: ${dados.sistema}`,
    `Categoria: ${dados.categoria}`,
    `Urgência: ${dados.urgencia}`,
    '',
    `Assunto: ${dados.assunto}`,
    'Descrição:',
    dados.descricao,
  ].join('\n');

  const html = [
    `<h2>Chamado de Suporte Técnico — ${escapar(dados.protocolo)}</h2>`,
    '<ul>',
    `<li><strong>Solicitante:</strong> ${escapar(dados.usuario_nome)} (${escapar(dados.usuario_email)})</li>`,
    `<li><strong>Empresa:</strong> ${escapar(dados.empresa_nome || 'Plataforma Macuxi')}</li>`,
    `<li><strong>Perfil:</strong> ${escapar(dados.perfil || 'Não informado')}</li>`,
    `<li><strong>Sistema:</strong> ${escapar(dados.sistema)}</li>`,
    `<li><strong>Categoria:</strong> ${escapar(dados.categoria)}</li>`,
    `<li><strong>Urgência:</strong> ${escapar(dados.urgencia)}</li>`,
    '</ul>',
    `<p><strong>Assunto:</strong> ${escapar(dados.assunto)}</p>`,
    `<p style="white-space:pre-wrap">${escapar(dados.descricao)}</p>`,
  ].join('\n');

  return {
    para: EMAIL_SUPORTE_TECNICO,
    assunto: assuntoEmail,
    texto,
    html,
  };
}
