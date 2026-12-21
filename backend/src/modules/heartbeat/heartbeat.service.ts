import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HeartbeatDto } from './dto/heartbeat.dto';
import { Peer } from '../../common/entities';
import { DeviceTombstone } from '../device-group/entities/device-tombstone.entity';
import { ActiveConnection } from './entities/active-connection.entity';
import { DisconnectStoreService } from './services/disconnect-store.service';
import { HeartbeatCacheService } from './services/heartbeat-cache.service';
import { StrategyService } from '../strategy/strategy.service';
import { PreviaStoreService } from '../previa/previa-store.service';
import { PREVIA_HEARTBEAT_CAMPO } from '../previa/previa.constants';
import { ClientesService } from '../clientes/clientes.service';

@Injectable()
export class HeartbeatService {
  private readonly logger = new Logger(HeartbeatService.name);

  constructor(
    @InjectRepository(Peer)
    private peerRepository: Repository<Peer>,
    @InjectRepository(ActiveConnection)
    private activeConnectionRepository: Repository<ActiveConnection>,
    @InjectRepository(DeviceTombstone)
    private deviceTombstoneRepository: Repository<DeviceTombstone>,
    private disconnectStoreService: DisconnectStoreService,
    private strategyService: StrategyService,
    private heartbeatCacheService: HeartbeatCacheService,
    private previaStore: PreviaStoreService,
    private clientesService?: ClientesService,
  ) {}

  async handleHeartbeat(data: HeartbeatDto) {
    this.logger.debug(
      `Received heartbeat data: id=${data.id}, uuid=${data.uuid}`,
    );

    const existingPeer = await this.peerRepository.findOne({
      where: { uuid: data.uuid },
    });

    if (existingPeer) {
      this.heartbeatCacheService.bufferPeerUpdate(data.uuid, {
        id: data.id,
        ver: data.ver,
        modifiedAt: data.modified_at,
        lastHeartbeat: new Date(),
      });
      this.logger.debug(`Device ${data.uuid} heartbeat updated`);
    } else {
      // A deleted device must stay deleted: heartbeats no longer resurrect
      // tombstoned devices. Restoring the tombstone re-admits them.
      const tombstone = await this.deviceTombstoneRepository.findOne({
        where: { uuid: data.uuid },
      });
      if (tombstone) {
        this.logger.debug(`Ignored heartbeat from deleted device ${data.uuid}`);
        return;
      }
      const peer = this.peerRepository.create({
        id: data.id,
        uuid: data.uuid,
        ver: data.ver,
        modifiedAt: data.modified_at,
        lastHeartbeat: new Date(),
      });
      await this.peerRepository.save(peer);
      this.logger.log(`New device ${data.uuid} registered`);
    }

    // Acesso contínuo (#55): entra ou sai da agenda "Clientes" conforme o estado enviado.
    if (data['globalpac-clientes']) {
      await this.clientesService?.aplicarHeartbeat(
        data.uuid,
        data.id,
        data['globalpac-clientes'],
        data['globalpac-clientes-senha'],
      );
    }

    if (data.conns !== undefined) {
      this.heartbeatCacheService.bufferConns(data.uuid, data.conns);
      this.disconnectStoreService.removeDisconnected(data.uuid, data.conns);
    }

    const disconnect = this.disconnectStoreService.getPendingDisconnects(
      data.uuid,
    );

    const strategyResult = existingPeer
      ? await this.resolveStrategy(existingPeer, data.modified_at)
      : null;

    // Prévia da tela (#20): só máquina já cadastrada, e o pedido sai uma vez só.
    const previa = existingPeer
      ? this.previaStore.paraHeartbeat(data.uuid)
      : null;

    return {
      ...(disconnect.length > 0 ? { disconnect } : {}),
      ...(previa ? { [PREVIA_HEARTBEAT_CAMPO]: previa } : {}),
      ...(strategyResult
        ? {
            strategy: { config_options: strategyResult.config_options },
            modified_at: strategyResult.modified_at,
          }
        : {}),
    };
  }

  async getActiveConnectionIds(deviceUuid: string): Promise<number[]> {
    const buffered = this.heartbeatCacheService.getBufferedConns(deviceUuid);
    if (buffered !== undefined) {
      return buffered;
    }
    const connections = await this.activeConnectionRepository.find({
      where: { deviceUuid },
      select: ['connId'],
    });
    return connections.map((c) => c.connId);
  }

  private async resolveStrategy(
    peer: Peer,
    clientModifiedAt: number,
  ): Promise<{
    config_options: Record<string, string>;
    modified_at: number;
  } | null> {
    try {
      const strategy = await this.strategyService.findStrategyForPeer(peer);
      if (!strategy) {
        return null;
      }

      if (strategy.updatedAt.getTime() > clientModifiedAt) {
        const configOptions: Record<string, string> = JSON.parse(
          strategy.configOptions || '{}',
        ) as Record<string, string>;
        return {
          config_options: configOptions,
          modified_at: strategy.updatedAt.getTime(),
        };
      }

      return null;
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Device ${peer.uuid} strategy resolution failed: ${msg}`,
      );
      return null;
    }
  }
}
