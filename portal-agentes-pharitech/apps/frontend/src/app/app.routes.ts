import { Routes } from '@angular/router';
import { agentGuard, authGuard, conversationsGuard, fichaGuard, permGuard, superadminGuard } from './core/auth.guard';

import { desarrolloGuard } from './features/desarrollo/desarrollo-access';
export const routes: Routes = [
  {
    path: 'login', title: 'Iniciar sesión',
    loadComponent: () => import('./features/login/login').then((m) => m.Login),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'inicio' },
      {
        path: 'inicio', title: 'Inicio',
        loadComponent: () => import('./features/dashboard/dashboard').then((m) => m.Dashboard),
      },
      // Conversaciones: abre directo la bandeja del agente autorizado (con su selector y Plantillas)
      { path: 'conversaciones', canActivate: [conversationsGuard], children: [] },
      // Alias "Roles y permisos" -> pantalla existente
      { path: 'roles-permisos', pathMatch: 'full', redirectTo: 'configuracion/roles' },
      {
        path: 'empresas', canActivate: [permGuard], data: { perm: 'agents.read' },
        children: [
          { path: '', title: 'Empresas', loadComponent: () => import('./features/companies/companies').then((m) => m.Companies) },
          { path: ':code', title: 'Ficha de la empresa', loadComponent: () => import('./features/companies/company-detail').then((m) => m.CompanyDetail) },
        ],
      },
      {
        path: 'agentes', canActivate: [permGuard], data: { perm: 'agents.read' },
        children: [
          { path: '', title: 'Catálogo de agentes', loadComponent: () => import('./features/agents/agents-list').then((m) => m.AgentsList) },
          { path: 'valeri', title: 'Valeri', canActivate: [agentGuard], data: { agent: 'valeri' }, loadComponent: () => import('./features/agents/valeri-live').then((m) => m.ValeriLive) },
          { path: 'paula', title: 'Paula', canActivate: [agentGuard], data: { agent: 'paula' }, loadComponent: () => import('./features/agents/paula-live').then((m) => m.PaulaLive) },
          // Ficha del agente (5 pestañas): entra quien lo consume o quien lo administra
          { path: ':code/ficha', title: 'Ficha del agente', canActivate: [fichaGuard], loadComponent: () => import('./features/agents/agent-detail').then((m) => m.AgentDetail) },
          { path: ':code', title: 'Ficha del agente', canActivate: [fichaGuard], loadComponent: () => import('./features/agents/agent-detail').then((m) => m.AgentDetail) },
        ],
      },
      {
        path: 'desarrollo', canActivate: [desarrolloGuard],
        children: [
          { path: '', title: 'Desarrollo', loadComponent: () => import('./features/desarrollo/desarrollo').then((m) => m.Desarrollo) },
          { path: ':agentId', title: 'Desarrollo - Editor', canDeactivate: [(c: { puedeSalir?: () => Promise<boolean> }) => c.puedeSalir?.() ?? true], loadComponent: () => import('./features/desarrollo/flow-editor').then((m) => m.FlowEditor) },
        ],
      },
      {
        // Mismo acceso que Desarrollo (DESARROLLO_EMAILS). Administrar: CONEXIONES_ADMIN_EMAILS (lo decide el backend).
        path: 'conexiones', canActivate: [desarrolloGuard], title: 'Conexiones',
        loadComponent: () => import('./features/conexiones/conexiones').then((m) => m.Conexiones),
      },
      {
        path: 'habilidades', title: 'Habilidades', canActivate: [permGuard], data: { perm: ['skills.manage', 'agents.read'] },
        loadComponent: () => import('./features/skills/skills').then((m) => m.Skills),
      },
      {
        path: 'politicas', title: 'Políticas de acceso', canActivate: [permGuard], data: { perm: ['policies.manage', 'audit.read'] },
        loadComponent: () => import('./features/policies/policies').then((m) => m.Policies),
      },
      {
        path: 'usuarios-autenticados', title: 'Usuarios de WhatsApp', canActivate: [permGuard], data: { perm: 'users.read' },
        loadComponent: () => import('./features/whatsapp-users/whatsapp-users').then((m) => m.WhatsappUsers),
      },
      {
        path: 'configuracion',
        loadComponent: () => import('./features/config/config').then((m) => m.Config),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'usuarios' },
          { path: 'usuarios', title: 'Usuarios del portal', canActivate: [permGuard], data: { perm: 'users.read' }, loadComponent: () => import('./features/config/users-tab').then((m) => m.UsersTab) },
          { path: 'roles', title: 'Roles', canActivate: [permGuard], data: { perm: 'roles.read' }, loadComponent: () => import('./features/config/roles-tab').then((m) => m.RolesTab) },
          { path: 'matriz', title: 'Matriz de permisos', canActivate: [permGuard], data: { perm: 'roles.read' }, loadComponent: () => import('./features/config/matrix-tab').then((m) => m.MatrixTab) },
          { path: 'auditoria', title: 'Auditoría', canActivate: [permGuard], data: { perm: 'audit.read' }, loadComponent: () => import('./features/config/audit-tab').then((m) => m.AuditTab) },
        ],
      },
      {
        path: 'archivo', title: 'Archivo', canActivate: [superadminGuard],
        loadComponent: () => import('./features/archive/archive').then((m) => m.Archive),
      },
      {
        path: 'preferencias', title: 'Preferencias',
        loadComponent: () => import('./features/preferences/preferences').then((m) => m.Preferences),
      },
      {
        path: 'ayuda', title: 'Ayuda',
        loadComponent: () => import('./features/help/help-content').then((m) => m.HelpContent),
      },
      {
        path: ':section',
        loadComponent: () => import('./features/placeholder/placeholder').then((m) => m.Placeholder),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
