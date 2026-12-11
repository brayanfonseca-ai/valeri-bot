/**
 * CREDENCIALES DE PRUEBA (solo ambiente local de demostracion).
 * En produccion el portal NO tiene contrasenas propias: el login es OIDC corporativo.
 * Nunca reutilizar estas credenciales fuera de este entorno.
 */
export interface DemoAccount {
  email: string;
  password: string;
  kind: 'PORTAL' | 'BOT';
  hint: string;
}

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { email: 'admin@pharitech.co', password: 'Faro#Admin26', kind: 'PORTAL', hint: 'Superadmin · Transportes Vigía · ve todo' },
  { email: 'laura.m@pharitech.co', password: 'Faro#Delegada26', kind: 'PORTAL', hint: 'Admin delegado · Transportes Vigía · Valeri y Paula' },
  { email: 'andres.r@pharitech.co', password: 'Faro#Auditor26', kind: 'PORTAL', hint: 'Auditor · Vilogic · solo Valeri' },
  { email: 'camila.d@pharitech.co', password: 'Faro#Dev26', kind: 'PORTAL', hint: 'Desarrollador · Vigía Especial · Paula bloqueada' },
  { email: 'julian.t@pharitech.co', password: 'Faro#Consulta26', kind: 'PORTAL', hint: 'Consultor · Energik · sin acceso a Valeri' },
  { email: 'sergio.p@pharitech.co', password: 'Faro#Consulta26', kind: 'PORTAL', hint: 'Suspendido · Vilogic · denegado' },
  { email: 'diana.c@pharitech.co', password: 'Faro#Super26', kind: 'PORTAL', hint: 'Pendiente · Energik · denegado' },
  { email: 'empleado.bot@pharitech.co', password: 'Faro#Bot26', kind: 'BOT', hint: 'Identidad de bot · no entra al portal' },
];
