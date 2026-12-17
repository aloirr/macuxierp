import { tratarExcluirEmpresa } from '@/lib/config/empresa-excluir-rotas';

/** Exclusão permanente de empresa de homologação (migração 0160): só equipe da plataforma (`mx_config`), com confirmação de código e senha. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return tratarExcluirEmpresa(req, (await params).id);
}
