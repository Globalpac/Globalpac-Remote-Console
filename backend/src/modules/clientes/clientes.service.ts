import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { Peer } from '../../common/entities';
import { AddressBook } from '../address-book/entities/address-book.entity';
import { AddressBookPeer } from '../address-book/entities/address-book-peer.entity';
import {
  AddressBookRule,
  ShareRule,
} from '../address-book/entities/address-book-rule.entity';
import { findAddressBooksByName } from '../address-book/address-book-name';
import { User } from '../user/entities/user.entity';
import { RbacAuditService } from '../rbac/services/rbac-audit.service';
import { CLIENTES_AB_NOME, CLIENTES_TARGET_TYPE } from './clientes.constants';

/**
 * Acesso contínuo do Suporte instalado (#55).
 *
 * O Suporte instalado manda em cada heartbeat `globalpac-clientes`: "on" (com a senha fixa
 * em `globalpac-clientes-senha`) ou "off". "on" põe a máquina na agenda "Clientes";
 * "off" tira. Como vem em todo heartbeat, uma falha se corrige no envio seguinte.
 * A agenda é só leitura para qualquer usuário logado (regra "everyone").
 * A senha nunca vai para log nem para a auditoria.
 */
@Injectable()
export class ClientesService {
  private readonly logger = new Logger(ClientesService.name);

  constructor(
    @InjectRepository(AddressBook)
    private readonly addressBookRepository: Repository<AddressBook>,
    @InjectRepository(AddressBookPeer)
    private readonly peerRepository: Repository<AddressBookPeer>,
    @InjectRepository(AddressBookRule)
    private readonly ruleRepository: Repository<AddressBookRule>,
    @InjectRepository(Peer)
    private readonly deviceRepository: Repository<Peer>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly audit: RbacAuditService,
  ) {}

  async aplicarHeartbeat(
    uuid: string,
    id: string,
    estado?: string,
    senha?: string,
  ): Promise<void> {
    if (estado !== 'on' && estado !== 'off') return;
    try {
      const device = await this.deviceRepository.findOne({ where: { uuid } });
      // Só máquina já cadastrada e com o mesmo ID do cadastro.
      if (!device || device.id !== id) return;

      if (estado === 'on') {
        if (!senha) return;
        await this.ativar(uuid, id, senha);
      } else {
        await this.revogar(uuid, id);
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Acesso contínuo não aplicado para ${id}: ${message}`);
    }
  }

  private async ativar(uuid: string, id: string, senha: string): Promise<void> {
    const ab = await this.agendaClientes();
    if (!ab) return;
    const existente = await this.peerRepository.findOne({
      where: { deviceId: uuid, addressBookGuid: ab.guid },
    });
    if (existente) {
      if (existente.password !== senha) {
        existente.password = senha;
        await this.peerRepository.save(existente);
        await this.auditar(uuid, id, 'clientes_senha_alterada');
      }
      return;
    }
    await this.peerRepository.save(
      this.peerRepository.create({
        guid: uuidv4(),
        addressBookGuid: ab.guid,
        deviceId: uuid,
        alias: id,
        password: senha,
        note: 'Acesso contínuo liberado pelo cliente',
      }),
    );
    await this.auditar(uuid, id, 'clientes_ativado');
    this.logger.log(`Máquina ${id} entrou na agenda ${CLIENTES_AB_NOME}`);
  }

  private async revogar(uuid: string, id: string): Promise<void> {
    const [ab] = await findAddressBooksByName(
      this.addressBookRepository,
      CLIENTES_AB_NOME,
    );
    if (!ab || ab.isPersonal) return;
    const existente = await this.peerRepository.findOne({
      where: { deviceId: uuid, addressBookGuid: ab.guid },
    });
    if (!existente) return;
    await this.peerRepository.delete({ guid: existente.guid });
    await this.auditar(uuid, id, 'clientes_revogado');
    this.logger.log(`Máquina ${id} saiu da agenda ${CLIENTES_AB_NOME}`);
  }

  /** Acha a agenda "Clientes" ou cria, com leitura para qualquer usuário logado. */
  private async agendaClientes(): Promise<AddressBook | undefined> {
    const [existente] = (
      await findAddressBooksByName(this.addressBookRepository, CLIENTES_AB_NOME)
    ).filter((ab) => !ab.isPersonal);
    let ab = existente;
    if (!ab) {
      const admin = await this.userRepository.findOne({
        where: { isAdmin: true },
      });
      if (!admin) {
        this.logger.warn('Sem administrador para criar a agenda Clientes');
        return undefined;
      }
      ab = await this.addressBookRepository.save(
        this.addressBookRepository.create({
          guid: uuidv4(),
          owner: admin.guid,
          name: CLIENTES_AB_NOME,
          isPersonal: false,
          isShared: true,
          note: 'Clientes recorrentes com acesso contínuo liberado (#55)',
        }),
      );
    }
    const regra = await this.ruleRepository.findOne({
      where: {
        addressBookGuid: ab.guid,
        targetUserId: IsNull(),
        targetGroupId: IsNull(),
      },
    });
    if (!regra) {
      await this.ruleRepository.save(
        this.ruleRepository.create({
          guid: uuidv4(),
          addressBookGuid: ab.guid,
          rule: ShareRule.READ,
          targetUserId: null,
          targetGroupId: null,
        }),
      );
    }
    return ab;
  }

  private async auditar(uuid: string, id: string, action: string) {
    await this.audit.record({
      targetType: CLIENTES_TARGET_TYPE,
      targetGuid: uuid,
      action,
      result: 'allowed',
      afterState: { id },
    });
  }
}
