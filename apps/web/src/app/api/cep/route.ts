import { NextResponse } from 'next/server';
import { consultarCep } from '@/lib/cep';
import { tokenConfig } from '@/lib/config/sessao';
import { temSessaoBko } from '@/lib/sessao';

export const dynamic = 'force-dynamic';

const SEM_CACHE = { 'Cache-Control': 'no-store' } as const;

/** Consulta segura de CEP (ViaCEP com fallback BrasilAPI v2) exigindo sessão do BKO ou do /plataforma. */
export async function GET(req: Request): Promise<NextResponse> {
  const [bko, config] = await Promise.all([temSessaoBko(), tokenConfig()]);
  if (!bko && !config) {
    return NextResponse.json(
      { erro: 'Sessão necessária para consultar CEP.' },
      { status: 401, headers: SEM_CACHE },
    );
  }
  const cep = new URL(req.url).searchParams.get('cep') ?? '';
  const resultado = await consultarCep(cep);
  if (!resultado.ok) {
    return NextResponse.json(
      { erro: resultado.erro },
      { status: resultado.status, headers: SEM_CACHE },
    );
  }
  return NextResponse.json(resultado.endereco, { status: 200, headers: SEM_CACHE });
}
