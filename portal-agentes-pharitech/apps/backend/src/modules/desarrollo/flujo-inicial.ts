/**
 * Flujo con el que nace todo agente (Catálogo o Desarrollo): solo el «Inicio de la conversación» (nodo Entrada
 * tipo webhook) ya configurado, para que la persona no tenga que saber qué es un webhook.
 * Debe coincidir con `flujoInicial` del frontend (features/desarrollo/flow-model.ts).
 */
export function flujoInicial(code: string) {
  const sufijo = code.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  return {
    nodes: [{
      id: 'entrada', type: 'webhook', x: 60, y: 200,
      data: { entradaTipo: 'webhook', path: `/webhook/${code}`, verifyTokenVar: `META_VERIFY_${sufijo}`, evento: 'Mensaje entrante', etiqueta: 'Inicio' },
    }],
    connections: [],
    view: { x: 40, y: 40, zoom: 1 },
  };
}
