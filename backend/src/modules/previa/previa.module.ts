import { Module } from '@nestjs/common';
import { RbacModule } from '../rbac/rbac.module';
import { RbacAuditService } from '../rbac/services/rbac-audit.service';
import { PreviaAcessoModule } from './previa-acesso.module';
import { PreviaAutoService } from './previa-auto.service';
import { PreviaStoreModule } from './previa-store.module';
import { PreviaController } from './previa.controller';

@Module({
  imports: [PreviaAcessoModule, RbacModule, PreviaStoreModule],
  controllers: [PreviaController],
  providers: [
    {
      provide: PreviaAutoService,
      useFactory: (audit: RbacAuditService) => new PreviaAutoService(audit),
      inject: [RbacAuditService],
    },
  ],
})
export class PreviaModule {}
