import { NextResponse } from 'next/server';
import { gerarGuiaApiRestPdf } from '@/lib/config/guia-api-pdf';
import { tokenConfig } from '@/lib/config/sessao';
import { temSessaoBko } from '@/lib/sessao';

export const dynamic = 'force-dynamic';

/** Download do Guia oficial da API REST v1 do Macuxi ERP em PDF (exige sessão do portal ou do BKO). */
export async function GET(): Promise<NextResponse> {
  const [config, bko] = await Promise.all([tokenConfig(), temSessaoBko()]);
  if (!config && !bko) {
    return NextResponse.json(
      { erro: 'Sessão necessária para baixar o Guia da API.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const bytes = gerarGuiaApiRestPdf();
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="macuxi-erp-guia-api-v1.pdf"',
      'Cache-Control': 'private, max-age=300',
    },
  });
}
