import { BadRequestException } from '@nestjs/common';
import { ARN_HARNESS } from '../desarrollo/dto/agentcore.dto';
import { arnsPermitidos } from '../desarrollo/agentcore.service';

export type TipoConexion = 'META_WHATSAPP' | 'AGENTCORE' | 'AWS';
export const TIPOS: TipoConexion[] = ['META_WHATSAPP', 'AGENTCORE', 'AWS'];

/** Versión de Graph API por defecto: la misma que usa Valeri (META_VERSION || 'v26.0'). */
export const META_VERSION_DEFECTO = 'v26.0';
export const AWS_REGION_DEFECTO = 'us-east-2';

/** Clave reservada dentro de `config` con los NOMBRES (nunca valores) de los secretos guardados. */
export const CLAVE_NOMBRES_SECRETOS = '_secretos';

/** Secretos admitidos por tipo (cualquier otro nombre se rechaza). */
export const SECRETOS_POR_TIPO: Record<TipoConexion, string[]> = {
  META_WHATSAPP: ['token', 'verifyToken', 'appSecret'],
  AGENTCORE: [],
  AWS: ['accessKeyId', 'secretAccessKey'],
};

const REGION = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/;
const DIGITOS = /^\d{5,30}$/;
const QUALIFIER = /^[A-Za-z0-9_-]{1,48}$/;
const VERSION_GRAPH = /^v\d{1,3}\.\d{1,2}$/;
const ACCESS_KEY = /^(AKIA|ASIA)[0-9A-Z]{16}$/;

const txt = (v: unknown) => (v === undefined || v === null ? '' : String(v)).trim();

function err(campo: string, msg: string): never {
  throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: [`${campo}: ${msg}`] });
}

function soloClaves(obj: Record<string, unknown>, permitidas: string[], que: string) {
  for (const k of Object.keys(obj)) if (!permitidas.includes(k)) err(que, `el campo «${k}» no se admite.`);
}

/**
 * Valida y normaliza la configuración NO secreta de una conexión según su tipo.
 * Devuelve solo los campos admitidos (con valores por defecto aplicados).
 */
export function normalizarConfig(tipo: TipoConexion, entrada: Record<string, unknown>): Record<string, unknown> {
  const c = { ...entrada };
  delete c[CLAVE_NOMBRES_SECRETOS];
  if (tipo === 'META_WHATSAPP') {
    soloClaves(c, ['nombreNumero', 'phoneNumberId', 'wabaId', 'appId', 'version', 'webhookPath'], 'config');
    // Ruta del webhook (Entrada del flujo). Opcional: si falta se deriva de la referencia (/webhook/meta/con-0001).
    const webhookPath = txt(c['webhookPath']);
    if (webhookPath && !/^\/[A-Za-z0-9/_-]{2,120}$/.test(webhookPath)) err('webhookPath', 'debe empezar por / y usar solo letras, números, -, _ y /.');
    const nombreNumero = txt(c['nombreNumero']);
    if (!nombreNumero || nombreNumero.length > 80) err('nombreNumero', 'obligatorio (hasta 80 caracteres).');
    const phoneNumberId = txt(c['phoneNumberId']);
    if (!DIGITOS.test(phoneNumberId)) err('phoneNumberId', 'solo dígitos (Phone Number ID de Meta).');
    const wabaId = txt(c['wabaId']);
    if (!DIGITOS.test(wabaId)) err('wabaId', 'solo dígitos (WhatsApp Business Account ID).');
    const appId = txt(c['appId']);
    if (appId && !DIGITOS.test(appId)) err('appId', 'solo dígitos.');
    const version = txt(c['version']) || META_VERSION_DEFECTO;
    if (!VERSION_GRAPH.test(version)) err('version', 'formato vNN.N (por ejemplo v26.0).');
    return { nombreNumero, phoneNumberId, wabaId, ...(appId ? { appId } : {}), version, ...(webhookPath ? { webhookPath } : {}) };
  }
  if (tipo === 'AGENTCORE') {
    soloClaves(c, ['harnessArn', 'qualifier', 'region', 'awsConnectionId'], 'config');
    const harnessArn = txt(c['harnessArn']);
    if (!ARN_HARNESS.test(harnessArn)) err('harnessArn', 'no tiene la forma arn:aws:bedrock-agentcore:región:cuenta:harness/nombre (o …:runtime/nombre).');
    const permitidos = arnsPermitidos();
    if (permitidos.length && !permitidos.some((p) => harnessArn.startsWith(p))) err('harnessArn', 'no está en AGENTCORE_ARN_PERMITIDOS del servidor.');
    const qualifier = txt(c['qualifier']);
    if (qualifier && !QUALIFIER.test(qualifier)) err('qualifier', 'solo letras, números, _ y - (vacío = DEFAULT).');
    const region = txt(c['region']) || harnessArn.split(':')[3] || AWS_REGION_DEFECTO;
    if (!REGION.test(region)) err('region', 'región de AWS no válida (por ejemplo us-east-2).');
    const awsConnectionId = txt(c['awsConnectionId']);
    if (awsConnectionId && !/^[0-9a-f-]{36}$/i.test(awsConnectionId)) err('awsConnectionId', 'debe ser el id de una conexión AWS.');
    return { harnessArn, qualifier, region, ...(awsConnectionId ? { awsConnectionId } : {}) };
  }
  // AWS
  soloClaves(c, ['region', 'modo'], 'config');
  const region = txt(c['region']) || AWS_REGION_DEFECTO;
  if (!REGION.test(region)) err('region', 'región de AWS no válida (por ejemplo us-east-2).');
  const modo = txt(c['modo']) || 'servidor';
  if (modo !== 'servidor' && modo !== 'claves') err('modo', "debe ser 'servidor' o 'claves'.");
  return { region, modo };
}

/** Valida el formato de los secretos que llegan (sin registrarlos). Los vacíos ya se descartaron. */
export function validarSecretos(tipo: TipoConexion, s: Record<string, string>, config: Record<string, unknown>) {
  const permitidos = SECRETOS_POR_TIPO[tipo];
  for (const k of Object.keys(s)) {
    if (!permitidos.includes(k)) err('secretos', `«${k}» no es un secreto de este tipo de conexión.`);
    if (s[k].length > 4096) err(k, 'demasiado largo.');
    if (/\s/.test(s[k])) err(k, 'no puede contener espacios.');
  }
  if (tipo === 'AWS') {
    if (config['modo'] !== 'claves' && Object.keys(s).length) err('secretos', "las claves solo se guardan con modo 'claves'.");
    if (s['accessKeyId'] && !ACCESS_KEY.test(s['accessKeyId'])) err('accessKeyId', 'no tiene la forma de un Access Key ID de AWS.');
  }
}
