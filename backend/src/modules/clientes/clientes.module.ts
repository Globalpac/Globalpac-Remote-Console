import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Peer } from '../../common/entities';
import { AddressBook } from '../address-book/entities/address-book.entity';
import { AddressBookPeer } from '../address-book/entities/address-book-peer.entity';
import { AddressBookRule } from '../address-book/entities/address-book-rule.entity';
import { User } from '../user/entities/user.entity';
import { RbacModule } from '../rbac/rbac.module';
import { ClientesService } from './clientes.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AddressBook,
      AddressBookPeer,
      AddressBookRule,
      Peer,
      User,
    ]),
    RbacModule,
  ],
  providers: [ClientesService],
  exports: [ClientesService],
})
export class ClientesModule {}
