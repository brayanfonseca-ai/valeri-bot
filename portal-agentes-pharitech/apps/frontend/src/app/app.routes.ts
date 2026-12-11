import { Routes } from '@angular/router';
import { agentGuard, authGuard, conversationsGuard, permGuard, superadminGuard } from './core/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./features/login/login').then((m) => m.Login),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'inicio' },
      {
        path: 'inicio',
        loadComponent: () => import('./features/dashboard/dashboard').then((m) => m.Dashboard),
      },
      // Conversaciones: abre directo la bandeja del agente autorizado (con su selector y Plantillas)
      { path: 'conversaciones', canActivate: [conversationsGuard], children: [] },
      // Alias "Roles y permisos" -> pantalla existente
      { path: 'roles-permisos', pathMatch: 'full', redirectTo: 'configuracion/roles' },
      {
        path: 'empresas', canActivate: [permGuard], data: { perm: 'agents.read' },
        loadComponent: () => import('./features/companies/companies').then((m) => m.Companies),
      },
      {
        path: 'agentes', canActivate: [permGuard], data: { perm: 'agents.read' },
        children: [
          { path: '', loadComponent: () => import('./features/agents/agents-list').then((m) => m.AgentsList) },
          { path: 'valeri', canActivate: [agentGuard], data: { agent: 'valeri' }, loadComponent: () => import('./features/agents/valeri-live').then((m) => m.ValeriLive) },
          { path: 'paula', canActivate: [agentGuard], data: { agent: 'paula' }, loadComponent: () => import('./features/agents/paula-mock').then((m) => m.PaulaMock) },
          // Ficha del catálogo (Resumen · Habilidades · Disponibilidad por empresa) de cualquier agente
          { path: ':code/ficha', canActivate: [agentGuard], loadComponent: () => import('./features/agents/agent-detail').then((m) => m.AgentDetail) },
          { path: ':code', canActivate: [agentGuard], loadComponent: () => import('./features/agents/agent-detail').then((m) => m.AgentDetail) },
        ],
      },
      {
        path: 'habilidades', canActivate: [permGuard], data: { perm: ['skills.manage', 'agents.read'] },
        loadComponent: () => import('./features/skills/skills').then((m) => m.Skills),
      },
      {
        path: 'politicas', canActivate: [permGuard], data: { perm: ['policies.manage', 'audit.read'] },
        loadComponent: () => import('./features/policies/policies').then((m) => m.Policies),
      },
      {
        path: 'usuarios-autenticados', canActivate: [permGuard], data: { perm: 'users.read' },
        loadComponent: () => import('./features/whatsapp-users/whatsapp-users').then((m) => m.WhatsappUsers),
      },
      {
        path: 'configuracion',
        loadComponent: () => import('./features/config/config').then((m) => m.Config),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'usuarios' },
          { path: 'usuarios', canActivate: [permGuard], data: { perm: 'users.read' }, loadComponent: () => import('./features/config/users-tab').then((m) => m.UsersTab) },
          { path: 'roles', canActivate: [permGuard], data: { perm: 'roles.read' }, loadComponent: () => import('./features/config/roles-tab').then((m) => m.RolesTab) },
          { path: 'matriz', canActivate: [permGuard], data: { perm: 'roles.read' }, loadComponent: () => import('./features/config/matrix-tab').then((m) => m.MatrixTab) },
          { path: 'auditoria', canActivate: [permGuard], data: { perm: 'audit.read' }, loadComponent: () => import('./features/config/audit-tab').then((m) => m.AuditTab) },
        ],
      },
      {
        path: 'archivo', canActivate: [superadminGuard],
        loadComponent: () => import('./features/archive/archive').then((m) => m.Archive),
      },
      {
        path: 'preferencias',
        loadComponent: () => import('./features/preferences/preferences').then((m) => m.Preferences),
      },
      {
        path: 'ayuda',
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
