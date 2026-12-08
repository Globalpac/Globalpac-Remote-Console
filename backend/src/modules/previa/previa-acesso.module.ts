import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RbacModule } from '../rbac/rbac.module';
import { UserGroup } from '../user-group/entities/user-group.entity';
import { User } from '../user/entities/user.entity';
import { PreviaAcessoService } from './previa-acesso.service';

/** Só a regra de quem é da TI. A agenda usa este módulo sem puxar o resto da prévia. */
@Module({
  imports: [TypeOrmModule.forFeature([User, UserGroup]), RbacModule],
  providers: [PreviaAcessoService],
  exports: [PreviaAcessoService],
})
export class PreviaAcessoModule {}
