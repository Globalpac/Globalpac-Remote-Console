import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RbacModule } from '../rbac/rbac.module';
import { UserGroup } from '../user-group/entities/user-group.entity';
import { User } from '../user/entities/user.entity';
import { PreviaAcessoService } from './previa-acesso.service';
import { PreviaStoreModule } from './previa-store.module';
import { PreviaController } from './previa.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, UserGroup]),
    RbacModule,
    PreviaStoreModule,
  ],
  controllers: [PreviaController],
  providers: [PreviaAcessoService],
})
export class PreviaModule {}
