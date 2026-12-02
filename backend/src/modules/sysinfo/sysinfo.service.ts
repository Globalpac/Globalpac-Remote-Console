import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { Sysinfo, Peer } from '../../common/entities';
import { SysinfoDto } from './dto/sysinfo.dto';
import {
  AddressBook,
  AddressBookPeer,
  AddressBookTag,
  AddressBookPeerTag,
} from '../address-book/entities';
import { findAddressBooksByName } from '../address-book/address-book-name';
import { DeviceGroup } from '../device-group/entities/device-group.entity';
import { ConsoleAudit } from '../rbac/entities/console-audit.entity';
import { RbacAuditService } from '../rbac/services/rbac-audit.service';

/**
 * System info service
 * Handles submission and management of device system information
 *
 * Features:
 * - Receive and store device system information
 * - Handle preset address book configuration
 * - Handle preset device group configuration
 * - Automatically add devices to the preset address book and device group
 */
@Injectable()
export class SysinfoService {
  private readonly logger = new Logger(SysinfoService.name);

  constructor(
    @InjectRepository(Sysinfo)
    private sysinfoRepository: Repository<Sysinfo>,
    @InjectRepository(AddressBook)
    private addressBookRepository: Repository<AddressBook>,
    @InjectRepository(AddressBookPeer)
    private addressBookPeerRepository: Repository<AddressBookPeer>,
    @InjectRepository(AddressBookTag)
    private addressBookTagRepository: Repository<AddressBookTag>,
    @InjectRepository(DeviceGroup)
    private deviceGroupRepository: Repository<DeviceGroup>,
    @InjectRepository(Peer)
    private peerRepository: Repository<Peer>,
    @InjectRepository(ConsoleAudit)
    private consoleAuditRepository: Repository<ConsoleAudit>,
    private readonly auditService: RbacAuditService,
  ) {}

  /**
   * Create or update system info
   * Receives system info reported by devices and stores or updates it in the database
   * Only devices registered in the peers table are processed; unregistered devices return ID_NOT_FOUND
   *
   * @param sysinfoDto system info data
   * @returns update result; found being false means the device does not exist in the peers table
   */
  async createSysinfo(
    sysinfoDto: SysinfoDto,
  ): Promise<{ found: boolean; sysinfo?: Sysinfo }> {
    // First check whether the device is registered in the peers table
    const peer = await this.peerRepository.findOne({
      where: { uuid: sysinfoDto.uuid },
    });

    if (!peer) {
      this.logger.debug(
        `Device ${sysinfoDto.uuid} does not exist in the peers table, returning ID_NOT_FOUND`,
      );
      return { found: false };
    }

    // Look up the sysinfos table by uuid to see whether a record already exists
    const existingSysinfo = await this.sysinfoRepository.findOne({
      where: { uuid: sysinfoDto.uuid },
    });

    let sysinfo: Sysinfo;

    if (existingSysinfo) {
      // Exists, update the record
      this.logger.debug(
        `Device ${sysinfoDto.uuid} already exists, updating system info`,
      );

      // Update fields (only fields with values)
      if (sysinfoDto.hostname !== undefined)
        existingSysinfo.hostname = sysinfoDto.hostname;
      if (sysinfoDto.username !== undefined)
        existingSysinfo.username = sysinfoDto.username;
      if (sysinfoDto.os !== undefined) existingSysinfo.os = sysinfoDto.os;
      if (sysinfoDto.cpu !== undefined) existingSysinfo.cpu = sysinfoDto.cpu;
      if (sysinfoDto.memory !== undefined)
        existingSysinfo.memory = sysinfoDto.memory;

      // Update preset fields (if new values are provided)
      if (sysinfoDto['preset-username']) {
        existingSysinfo.presetUsername = sysinfoDto['preset-username'];
      }
      if (sysinfoDto['preset-strategy-name']) {
        existingSysinfo.presetStrategyName = sysinfoDto['preset-strategy-name'];
      }
      if (sysinfoDto['preset-device-group-name']) {
        existingSysinfo.presetDeviceGroupName =
          sysinfoDto['preset-device-group-name'];
      }

      sysinfo = existingSysinfo;
    } else {
      // Does not exist, create a new record
      this.logger.debug(
        `Device ${sysinfoDto.uuid} does not exist, creating new system info`,
      );
      sysinfo = this.sysinfoRepository.create({
        uuid: sysinfoDto.uuid,
        hostname: sysinfoDto.hostname,
        username: sysinfoDto.username,
        os: sysinfoDto.os,
        cpu: sysinfoDto.cpu,
        memory: sysinfoDto.memory,
        presetUsername: sysinfoDto['preset-username'],
        presetStrategyName: sysinfoDto['preset-strategy-name'],
        presetDeviceGroupName: sysinfoDto['preset-device-group-name'],
      });
    }

    const savedSysinfo = await this.sysinfoRepository.save(sysinfo);

    // Handle preset features
    await this.processPresetSettings(savedSysinfo, sysinfoDto);

    return { found: true, sysinfo: savedSysinfo };
  }

  /**
   * Handle preset settings
   * Automatically adds the device to the address book and device group according to the preset configuration
   *
   * @param sysinfo system info object
   * @param dto system info DTO
   * @private
   */
  private async processPresetSettings(
    sysinfo: Sysinfo,
    dto: SysinfoDto,
  ): Promise<void> {
    try {
      // Handle the preset address book
      if (dto['preset-address-book-name']) {
        await this.addToAddressBook(
          sysinfo.uuid,
          sysinfo.hostname,
          dto['preset-address-book-name'],
          dto['preset-address-book-tag'],
          dto['preset-address-book-alias'],
          dto['preset-address-book-password'],
          dto['preset-address-book-note'],
        );
      }

      // Handle the preset device group
      if (sysinfo.presetDeviceGroupName) {
        await this.addToDeviceGroup(sysinfo);
      }

      // Handle the preset note (written directly to Peer.note)
      if (dto['preset-note']) {
        await this.setPresetNote(sysinfo.uuid, dto['preset-note']);
      }
    } catch (error: unknown) {
      const err = error as { message?: string; stack?: string };
      this.logger.error(
        `Failed to process preset settings: ${err.message ?? String(error)}`,
        err.stack,
      );
    }
  }

  /**
   * Add the device to the preset address book
   * Automatically adds the device to the specified address book according to the preset configuration
   *
   * @param deviceId Device ID
   * @param hostname hostname
   * @param addressBookName address book name
   * @param tag tag (optional)
   * @param alias alias (optional)
   * @param password password (optional)
   * @param note note (optional)
   * @private
   */
  private async addToAddressBook(
    deviceId: string,
    hostname: string,
    addressBookName: string,
    tag?: string,
    alias?: string,
    password?: string,
    note?: string,
  ): Promise<void> {
    const addressBook = await this.findPresetAddressBook(
      deviceId,
      addressBookName,
    );
    if (!addressBook) return;

    const tags = await this.resolvePresetTags(deviceId, addressBook, tag);
    const existingPeer = await this.addressBookPeerRepository.findOne({
      where: { deviceId, addressBookGuid: addressBook.guid },
    });

    if (existingPeer) {
      const changed = this.applyPresetFields(
        existingPeer,
        addressBook.isPersonal,
        alias,
        password,
        note,
      );
      const linked = await this.savePeerTags(existingPeer, changed, tags);
      if (!changed && linked === 0) {
        this.logger.debug(
          `Device ${deviceId} already up to date in address book ${addressBook.name}`,
        );
        return;
      }
      this.logger.log(
        `Device ${deviceId} updated in address book ${addressBook.name}`,
      );
      return;
    }

    const peerGuid = uuidv4();
    const peer = this.addressBookPeerRepository.create({
      guid: peerGuid,
      addressBookGuid: addressBook.guid,
      deviceId,
      alias: alias || hostname,
      note,
      ...(password
        ? addressBook.isPersonal
          ? { hash: password }
          : { password }
        : {}),
    });
    await this.savePeerTags(peer, true, tags);
    this.logger.log(
      `Device ${deviceId} added to address book ${addressBook.name}${tags.length > 0 ? `, bound tags: ${tags.map((item) => item.name).join(', ')}` : ''}`,
    );
  }

  /**
   * Look up the preset address book by trimmed, case-insensitive name.
   * A missing book is recorded for the console audit page and does not
   * change the sysinfo HTTP response.
   */
  private async findPresetAddressBook(
    deviceId: string,
    addressBookName: string,
  ): Promise<AddressBook | undefined> {
    const normalizedName = addressBookName.trim();
    if (!normalizedName) {
      await this.recordPresetFailure(
        deviceId,
        'preset_address_book_missing',
        'Preset address book name is blank',
      );
      return undefined;
    }

    const [addressBook] = await findAddressBooksByName(
      this.addressBookRepository,
      normalizedName,
    );
    if (addressBook) return addressBook;

    this.logger.warn(
      `Preset address book "${normalizedName}" does not exist, skipping device addition`,
    );
    await this.recordPresetFailure(
      deviceId,
      'preset_address_book_missing',
      `Preset address book "${normalizedName}" does not exist`,
      { addressBookName: normalizedName },
    );
    return undefined;
  }

  /**
   * Resolve preset tags that already exist. Missing tags are reported
   * and skipped; tags are never created from the device report.
   */
  private async resolvePresetTags(
    deviceId: string,
    addressBook: AddressBook,
    tag?: string,
  ): Promise<AddressBookTag[]> {
    if (!tag) return [];
    const tagNames = [
      ...new Set(
        tag
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item),
      ),
    ];
    const tags: AddressBookTag[] = [];
    const missing: string[] = [];
    for (const tagName of tagNames) {
      const existingTag = await this.addressBookTagRepository.findOne({
        where: { name: tagName, addressBookGuid: addressBook.guid },
      });
      if (existingTag) tags.push(existingTag);
      else missing.push(tagName);
    }
    if (missing.length > 0) {
      const listed = missing.join(', ');
      this.logger.warn(
        `Tag "${listed}" does not exist in address book ${addressBook.name}, skipping`,
      );
      await this.recordPresetFailure(
        deviceId,
        'preset_address_book_tag_missing',
        `Preset tag does not exist in address book "${addressBook.name}": ${listed}`,
        { addressBookName: addressBook.name, missingTags: missing },
      );
    }
    return tags;
  }

  /**
   * Write alias, note and the credential the RustDesk client reads.
   * Shared and custom books use password. Personal books use hash.
   * Omitted fields are left unchanged.
   */
  private applyPresetFields(
    peer: AddressBookPeer,
    isPersonal: boolean,
    alias?: string,
    password?: string,
    note?: string,
  ): boolean {
    let changed = false;
    if (alias && alias !== peer.alias) {
      peer.alias = alias;
      changed = true;
    }
    if (note && note !== peer.note) {
      peer.note = note;
      changed = true;
    }
    if (password) {
      const current = isPersonal ? peer.hash : peer.password;
      if (password !== current) {
        if (isPersonal) peer.hash = password;
        else peer.password = password;
        changed = true;
      }
    }
    return changed;
  }

  /** Save field changes and link tags that are not already on the peer. */
  private async savePeerTags(
    peer: AddressBookPeer,
    changed: boolean,
    tags: AddressBookTag[],
  ): Promise<number> {
    return this.addressBookPeerRepository.manager.transaction(
      async (manager) => {
        if (changed) await manager.save(peer);
        if (tags.length === 0) return 0;
        const existingLinks = await manager.find(AddressBookPeerTag, {
          where: { peerGuid: peer.guid },
        });
        const linked = new Set(existingLinks.map((link) => link.tagGuid));
        const missing = tags.filter((item) => !linked.has(item.guid));
        if (missing.length === 0) return 0;
        await manager.insert(
          AddressBookPeerTag,
          missing.map((item) => ({
            peerGuid: peer.guid,
            tagGuid: item.guid,
          })),
        );
        return missing.length;
      },
    );
  }

  /**
   * Keep one console-audit row per device and failure so the admin UI
   * shows the problem without a new row on every heartbeat.
   */
  private async recordPresetFailure(
    deviceId: string,
    action: string,
    reason: string,
    detail?: { addressBookName?: string; missingTags?: string[] },
  ): Promise<void> {
    try {
      const existing = await this.consoleAuditRepository.findOne({
        where: {
          targetType: 'address_book',
          targetGuid: deviceId,
          action,
          result: 'denied',
          reason,
        },
      });
      if (existing) return;
      await this.auditService.record({
        targetType: 'address_book',
        targetGuid: deviceId,
        action,
        result: 'denied',
        reason,
        afterState: {
          deviceId,
          addressBookName: detail?.addressBookName,
          missingTags: detail?.missingTags,
        },
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Unable to record preset address book failure: ${message}`,
      );
    }
  }

  /**
   * Add the device to the preset device group
   * Automatically links the device to the specified device group according to the preset configuration
   *
   * @param sysinfo system info object
   * @private
   */
  private async addToDeviceGroup(sysinfo: Sysinfo): Promise<void> {
    // Find the device group
    const deviceGroup = await this.deviceGroupRepository.findOne({
      where: { name: sysinfo.presetDeviceGroupName },
    });

    if (!deviceGroup) {
      this.logger.warn(
        `Preset device group "${sysinfo.presetDeviceGroupName}" does not exist, skipping device addition`,
      );
      return;
    }

    // Find the device record
    const peer = await this.peerRepository.findOne({
      where: { uuid: sysinfo.uuid },
    });

    if (peer) {
      // Update the device device group
      await this.peerRepository.update(
        { uuid: sysinfo.uuid },
        { deviceGroupGuid: deviceGroup.guid },
      );
      this.logger.log(
        `Device ${sysinfo.uuid} linked to device group ${deviceGroup.name}`,
      );
    } else {
      this.logger.warn(
        `Device ${sysinfo.uuid} does not exist, cannot link to device group`,
      );
    }
  }

  /**
   * Set the preset note
   * Writes the preset note provided by the client to Peer.note
   * Only written when the device has no note yet; existing notes are not overwritten
   *
   * @param uuid Device UUID
   * @param presetNote preset note
   * @private
   */
  private async setPresetNote(uuid: string, presetNote: string): Promise<void> {
    const peer = await this.peerRepository.findOne({
      where: { uuid },
    });

    if (peer) {
      if (!peer.note) {
        await this.peerRepository.update({ uuid }, { note: presetNote });
        this.logger.log(`Device ${uuid} preset note set: ${presetNote}`);
      } else {
        this.logger.debug(
          `Device ${uuid} already has a note, skipping preset note`,
        );
      }
    } else {
      this.logger.warn(`Device ${uuid} does not exist, cannot set preset note`);
    }
  }
}
