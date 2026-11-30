'use client';
import { useRouter } from 'next/navigation';

/** Seletor de empresa da tela do FDV (README §2.3): a troca vai pela URL (`?empresa=`), sem botão. */
export function SeletorEmpresa({ empresas, escolhida }: { empresas: readonly { id: string; nome: string }[]; escolhida: string }) {
  const router = useRouter();
  return (
    <label className="campo">
      <span>Empresa</span>
      <select value={escolhida} onChange={(e) => router.push(e.target.value ? `/plataforma/integracoes/fdv?empresa=${encodeURIComponent(e.target.value)}` : '/plataforma/integracoes/fdv')}>
        <option value="">Escolha a empresa</option>
        {empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
      </select>
    </label>
  );
}
