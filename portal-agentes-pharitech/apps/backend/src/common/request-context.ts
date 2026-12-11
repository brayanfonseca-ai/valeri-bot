import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Contexto por peticion HTTP (AsyncLocalStorage). Permite que cualquier servicio lea el
 * X-Request-Id de la peticion en curso sin pasarlo por parametro, para correlacionar
 * auditoria y logs con la respuesta que recibio el cliente.
 */
export interface RequestContext {
  requestId: string;
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

export function currentRequestId(): string {
  return requestContext.getStore()?.requestId ?? 'sin-peticion';
}
