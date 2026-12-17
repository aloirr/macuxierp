import { tratarPreviaExcluirEmpresa } from '@/lib/config/empresa-excluir-rotas';

/** Prévia da exclusão permanente de empresa de homologação (migração 0160): só equipe da plataforma (`mx_config`). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return tratarPreviaExcluirEmpresa(req, (await params).id);
}
