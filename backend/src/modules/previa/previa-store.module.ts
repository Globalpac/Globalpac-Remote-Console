import { Module } from '@nestjs/common';
import { PreviaStoreService } from './previa-store.service';

/** Só a memória dos pedidos. O heartbeat usa este módulo sem puxar o resto. */
@Module({
  providers: [
    { provide: PreviaStoreService, useFactory: () => new PreviaStoreService() },
  ],
  exports: [PreviaStoreService],
})
export class PreviaStoreModule {}
