import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { RequestIdMiddleware } from './common/request-id.middleware';
import { PrismaService } from './infrastructure/prisma.service';
import { RefSequenceService } from './infrastructure/ref-sequence.service';
import { PasswordService } from './infrastructure/password.service';
import { AuditService } from './infrastructure/audit.service';
import { HealthController } from './modules/health/health.controller';
import { AgentsController } from './modules/agents/agents.controller';
import { AgentsAdminController } from './modules/agents/agents-admin.controller';
import { AgentsService } from './modules/agents/agents.service';
import { CompaniesController } from './modules/companies/companies.controller';
import { CompaniesService } from './modules/companies/companies.service';
import { RolesController } from './modules/roles/roles.controller';
import { RolesService } from './modules/roles/roles.service';
import { PermissionsController } from './modules/permissions/permissions.controller';
import { UsersController } from './modules/users/users.controller';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './modules/auth/auth.controller';
import { AuthService } from './modules/auth/auth.service';
import { AuthGuard } from './modules/auth/auth.guard';
import { UsersService } from './modules/users/users.service';
import { SkillsController } from './modules/skills/skills.controller';
import { SkillsService } from './modules/skills/skills.service';
import { AccessPoliciesController } from './modules/access-policies/access-policies.controller';
import { AccessPoliciesService } from './modules/access-policies/access-policies.service';
import { AuthorizationController } from './modules/authorization/authorization.controller';
import { AuthorizationEngine } from './modules/authorization/authorization.engine';
import { WhatsappUsersController } from './modules/whatsapp-users/whatsapp-users.controller';
import { ValeriConversationsController } from './modules/valeri/valeri-conversations.controller';
import { ValeriSource } from './modules/valeri/valeri-source';
import { ValeriService } from './modules/valeri/valeri.service';
import { ConversationsController } from './modules/conversations/conversations.controller';
import { AgentConversationsController, RuntimeConversationsController } from './modules/conversations/agent-ingest.controller';
import { AgentIngestService } from './modules/conversations/agent-ingest.service';
import { AgentStoreSource } from './modules/conversations/agent-store.source';
import { ArchiveController, ArchiveService } from './modules/archive/archive.controller';
import { RuntimeSkillsController } from './modules/runtime/runtime-skills.controller';
import { TemplatesController } from './modules/templates/templates.controller';
import { TemplatesService } from './modules/templates/templates.service';
import { MetaWhatsappClient } from './modules/templates/meta-whatsapp.client';
import { AgentCoversController } from './modules/agents/agent-covers.controller';
import { CompanyLogosController } from './modules/companies/company-logos.controller';
import { DashboardController } from './modules/dashboard/dashboard.controller';
import { PaulaController } from './modules/paula/paula.controller';
import { PaulaService } from './modules/paula/paula.service';
import { PaulaSource } from './modules/paula/paula-source';
import { DesarrolloController } from './modules/desarrollo/desarrollo.controller';
import { AgentcoreService } from './modules/desarrollo/agentcore.service';
import { DesarrolloService } from './modules/desarrollo/desarrollo.service';
import { DesarrolloAccess, DesarrolloGuard } from './modules/desarrollo/desarrollo.guard';
import { ConexionesController } from './modules/conexiones/conexiones.controller';
import { ConexionesService } from './modules/conexiones/conexiones.service';
import { ConexionesAccess, ConexionesAdminGuard } from './modules/conexiones/conexiones.access';
import { CanalWhatsappController } from './modules/canal-whatsapp/canal-whatsapp.controller';
import { CanalWhatsappService } from './modules/canal-whatsapp/canal-whatsapp.service';
import { APP_FILTER } from '@nestjs/core';
import { NotificationsService } from './infrastructure/notifications.service';
import { RefNamesService } from './infrastructure/ref-names.service';
import { ForbiddenAuditFilter } from './common/forbidden-audit.filter';
import { AuditController, AuditReadService } from './modules/audit/audit.controller';
import { NotificationsController } from './modules/notifications/notifications.controller';
import { ReportesController } from './modules/reportes/reportes.controller';
import { AgentAdminAccess } from './modules/agents/agent-admin.access';

@Module({
  controllers: [
    HealthController,
    AgentsController,
    AgentsAdminController,
    CompaniesController,
    RolesController,
    PermissionsController,
    UsersController,
    AuthController,
    SkillsController,
    AccessPoliciesController,
    AuthorizationController,
    WhatsappUsersController,
    ValeriConversationsController,
    ConversationsController,
    RuntimeConversationsController,
    AgentConversationsController,
    ArchiveController,
    RuntimeSkillsController,
    TemplatesController,
    AgentCoversController,
    CompanyLogosController,
    DashboardController,
    PaulaController,
    DesarrolloController,
    ConexionesController,
    CanalWhatsappController,
    AuditController,
    NotificationsController,
    ReportesController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ForbiddenAuditFilter },
    RefNamesService,
    NotificationsService,
    AgentAdminAccess,
    AuditReadService,
    AuthService,
    PrismaService,
    RefSequenceService,
    PasswordService,
    AuditService,
    AgentsService,
    CompaniesService,
    RolesService,
    UsersService,
    SkillsService,
    AccessPoliciesService,
    AuthorizationEngine,
    ValeriSource,
    ValeriService,
    PaulaSource,
    PaulaService,
    AgentStoreSource,
    AgentIngestService,
    ArchiveService,
    TemplatesService,
    MetaWhatsappClient,
    DesarrolloAccess,
    DesarrolloGuard,
    DesarrolloService,
    AgentcoreService,
    ConexionesAccess,
    ConexionesAdminGuard,
    ConexionesService,
    CanalWhatsappService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
