// MISMAS reglas que el editor: flow-model.ts es copia exacta del frontend (scripts/sync-flow-core.mjs --check).
import { FlowDef, Issue, normalizeFlow, validate as validarComoEditor } from './flow-model';

/** Validación completa del flujo con las reglas del editor. Nunca lanza: devuelve los hallazgos. */
export function validarFlujo(def: Record<string, unknown>): { errores: Issue[]; avisos: Issue[]; total: number } {
  try {
    const d = normalizeFlow({
      nodes: Array.isArray(def['nodes']) ? (def['nodes'] as FlowDef['nodes']) : [],
      connections: Array.isArray(def['connections']) ? (def['connections'] as FlowDef['connections']) : [],
      view: (def['view'] as FlowDef['view']) ?? { x: 0, y: 0, zoom: 1 },
    });
    const issues = validarComoEditor(d);
    return { errores: issues.filter((i) => i.level === 'error'), avisos: issues.filter((i) => i.level !== 'error'), total: issues.length };
  } catch (e) {
    return { errores: [{ level: 'error', text: `El flujo no se pudo validar: ${(e as Error).message}` }], avisos: [], total: 1 };
  }
}
