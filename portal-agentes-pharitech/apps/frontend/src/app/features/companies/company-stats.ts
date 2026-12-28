import type { AgentInfo } from '../../core/catalog';

/** Indicadores de una empresa calculados sobre datos reales del catálogo (sin valores inventados). */
export function companyStats(code: string, agents: AgentInfo[], usuarios: number) {
  return {
    consumo: agents.filter((a) => a.companies.includes(code)).length,
    admin: agents.filter((a) => (a.adminCompanies ?? []).some((x) => x.code === code)).length,
    usuarios,
  };
}

/** La fuente aún no se validó: etiqueta legible, nunca el marcador técnico. */
export function pendingSource(source: string) {
  return !source || source.toUpperCase().includes('PENDIENTE');
}
