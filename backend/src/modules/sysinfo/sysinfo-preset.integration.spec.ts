import 'reflect-metadata';

jest.mock('uuid', () => {
  const cryptoModule =
    jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return { v4: cryptoModule.randomUUID };
});

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { DATABASE_ENTITIES } from '../../database/entities';
import { Peer } from '../../common/entities';
import {
  AddressBook,
  AddressBookPeer,
  AddressBookPeerTag,
} from '../address-book/entities';
import { SysinfoModule } from './sysinfo.module';
import { AddressBookModule } from '../address-book/address-book.module';
import { AuditModule } from '../audit/audit.module';

const OWNER = randomUUID();
const SHARED_PASSWORD = 'fixture-preset-password';
const NEXT_PASSWORD = 'fixture-preset-password-next';
const PERSONAL_PASSWORD = 'fixture-personal-password';

describe('RustDesk 1.5.3 preset address book', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let peers: Repository<Peer>;
  let bookPeers: Repository<AddressBookPeer>;
  let sharedBookGuid: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'sqlite',
          database: ':memory:',
          dropSchema: true,
          synchronize: true,
          entities: DATABASE_ENTITIES,
        }),
        SysinfoModule,
        AddressBookModule,
        AuditModule,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.use(
      (req: { user?: { id: string } }, _res: unknown, next: () => void) => {
        req.user = { id: OWNER };
        next();
      },
    );
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
    dataSource = moduleRef.get(DataSource);
    peers = dataSource.getRepository(Peer);
    bookPeers = dataSource.getRepository(AddressBookPeer);

    const created = await request(app.getHttpServer())
      .post('/api/ab/custom/add')
      .send({ name: 'Field Kit' })
      .expect(200);
    sharedBookGuid = created.body.guid as string;
    await request(app.getHttpServer())
      .post(`/api/ab/tag/add/${sharedBookGuid}`)
      .send({ name: 'warehouse' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/ab/tag/add/${sharedBookGuid}`)
      .send({ name: 'spare' })
      .expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  async function registerPeer(id: string): Promise<string> {
    const uuid = randomUUID();
    await peers.save(
      peers.create({
        uuid,
        id,
        ver: 1,
        modifiedAt: 1,
        lastHeartbeat: new Date(),
      }),
    );
    return uuid;
  }

  function sendSysinfo(
    uuid: string,
    preset: Record<string, string>,
  ): request.Test {
    return request(app.getHttpServer())
      .post('/api/sysinfo')
      .send({
        uuid,
        hostname: 'lab-host',
        username: 'device-account',
        os: 'linux',
        ...preset,
      });
  }

  async function peerRow(uuid: string): Promise<AddressBookPeer> {
    const row = await bookPeers.findOne({
      where: { deviceId: uuid, addressBookGuid: sharedBookGuid },
    });
    expect(row).toBeTruthy();
    return row!;
  }

  async function tagNames(peerGuid: string): Promise<string[]> {
    const links = await dataSource.getRepository(AddressBookPeerTag).find({
      where: { peerGuid },
      relations: ['tag'],
    });
    return links.map((link) => link.tag.name).sort();
  }

  it('updates alias, note, password and missing tags when sysinfo is sent again', async () => {
    const uuid = await registerPeer('910001');
    const first = await sendSysinfo(uuid, {
      'preset-address-book-name': 'Field Kit',
      'preset-address-book-tag': 'warehouse, warehouse',
      'preset-address-book-alias': 'bench-alias',
      'preset-address-book-note': 'bench note',
      'preset-address-book-password': SHARED_PASSWORD,
    }).expect(201);
    expect(first.text).toBe('SYSINFO_UPDATED');

    let row = await peerRow(uuid);
    expect(row.alias).toBe('bench-alias');
    expect(row.note).toBe('bench note');
    expect(row.password).toBe(SHARED_PASSWORD);
    expect(await tagNames(row.guid)).toEqual(['warehouse']);

    const second = await sendSysinfo(uuid, {
      'preset-address-book-name': 'field kit ',
      'preset-address-book-tag': 'warehouse,spare',
      'preset-address-book-alias': 'bench-alias-next',
      'preset-address-book-note': 'bench note next',
      'preset-address-book-password': NEXT_PASSWORD,
    }).expect(201);
    expect(second.text).toBe('SYSINFO_UPDATED');

    row = await peerRow(uuid);
    expect(row.alias).toBe('bench-alias-next');
    expect(row.note).toBe('bench note next');
    expect(row.password).toBe(NEXT_PASSWORD);
    expect(await tagNames(row.guid)).toEqual(['spare', 'warehouse']);

    await sendSysinfo(uuid, {
      'preset-address-book-name': 'FIELD KIT',
      'preset-address-book-tag': 'spare,warehouse',
      'preset-address-book-alias': 'bench-alias-next',
      'preset-address-book-note': 'bench note next',
      'preset-address-book-password': NEXT_PASSWORD,
    }).expect(201);
    expect(await bookPeers.count({ where: { deviceId: uuid } })).toBe(1);
    expect(await tagNames(row.guid)).toEqual(['spare', 'warehouse']);
  });

  it('normalizes the book name and records a missing book or tag where the admin can see it', async () => {
    const spaced = await registerPeer('910002');
    const spacedResponse = await sendSysinfo(spaced, {
      'preset-address-book-name': '  FiElD kIt  ',
      'preset-address-book-alias': 'case-alias',
    }).expect(201);
    expect(spacedResponse.text).toBe('SYSINFO_UPDATED');
    expect((await peerRow(spaced)).alias).toBe('case-alias');

    await request(app.getHttpServer())
      .post('/api/ab/custom/add')
      .send({ name: 'field kit ' })
      .expect(409);
    await request(app.getHttpServer())
      .post('/api/ab/custom/add')
      .send({ name: 'FIELD KIT' })
      .expect(409);
    const spare = await request(app.getHttpServer())
      .post('/api/ab/custom/add')
      .send({ name: 'Spare Kit' })
      .expect(200);
    await request(app.getHttpServer())
      .put('/api/ab/custom/update/profile')
      .send({ guid: spare.body.guid, name: '  Field Kit  ' })
      .expect(409);

    const missingBook = await registerPeer('910003');
    const missingBookResponse = await sendSysinfo(missingBook, {
      'preset-address-book-name': 'Missing Kit',
      'preset-address-book-password': SHARED_PASSWORD,
    }).expect(201);
    expect(missingBookResponse.text).toBe('SYSINFO_UPDATED');
    await sendSysinfo(missingBook, {
      'preset-address-book-name': 'Missing Kit',
    }).expect(201);
    expect(await bookPeers.count({ where: { deviceId: missingBook } })).toBe(0);

    const missingTag = await registerPeer('910004');
    const missingTagResponse = await sendSysinfo(missingTag, {
      'preset-address-book-name': 'Field Kit',
      'preset-address-book-tag': 'warehouse,missing-tag',
      'preset-address-book-password': SHARED_PASSWORD,
    }).expect(201);
    expect(missingTagResponse.text).toBe('SYSINFO_UPDATED');
    await sendSysinfo(missingTag, {
      'preset-address-book-name': 'Field Kit',
      'preset-address-book-tag': 'warehouse,missing-tag',
    }).expect(201);
    const partial = await peerRow(missingTag);
    expect(await tagNames(partial.guid)).toEqual(['warehouse']);

    const audits = await request(app.getHttpServer())
      .get('/api/audits/console')
      .query({ target_type: 'address_book', result: 'denied', pageSize: 50 })
      .expect(200);
    const rows = audits.body.data as Array<{
      action: string;
      result: string;
      reason: string;
      target_guid: string;
    }>;
    const forDevice = (id: string, action: string) =>
      rows.filter((row) => row.target_guid === id && row.action === action);
    expect(forDevice(missingBook, 'preset_address_book_missing')).toEqual([
      expect.objectContaining({
        result: 'denied',
        reason: 'Preset address book "Missing Kit" does not exist',
      }),
    ]);
    expect(forDevice(missingTag, 'preset_address_book_tag_missing')).toEqual([
      expect.objectContaining({
        result: 'denied',
        reason:
          'Preset tag does not exist in address book "Field Kit": missing-tag',
      }),
    ]);
    const serialized = JSON.stringify(audits.body);
    expect(serialized).not.toContain(SHARED_PASSWORD);
    expect(serialized).not.toContain(NEXT_PASSWORD);
    expect(serialized).not.toContain(PERSONAL_PASSWORD);
  });

  it('omits the preset password from peer reads and still gives the RustDesk client the field it connects with', async () => {
    const uuid = await registerPeer('910005');
    await sendSysinfo(uuid, {
      'preset-address-book-name': 'Field Kit',
      'preset-address-book-alias': 'listed-alias',
      'preset-address-book-password': SHARED_PASSWORD,
    }).expect(201);

    const query = { ab: sharedBookGuid, current: 1, pageSize: 20 };
    const listing = await request(app.getHttpServer())
      .get('/api/ab/peers')
      .query(query)
      .expect(200);
    const clientSync = await request(app.getHttpServer())
      .post('/api/ab/peers')
      .query(query)
      .set('Content-Type', 'application/json')
      .expect(200);

    const listed = (listing.body.data as Array<Record<string, unknown>>).find(
      (row) => row.alias === 'listed-alias',
    );
    const synced = (
      clientSync.body.data as Array<Record<string, unknown>>
    ).find((row) => row.alias === 'listed-alias');
    expect(listed).toMatchObject({
      hasPassword: true,
      alias: 'listed-alias',
    });
    expect(listed).not.toHaveProperty('password');
    expect(listed).not.toHaveProperty('hash');
    expect(JSON.stringify(listing.body)).not.toContain(SHARED_PASSWORD);
    expect(JSON.stringify(listing.body)).not.toContain(NEXT_PASSWORD);
    expect(synced).toMatchObject({
      password: SHARED_PASSWORD,
      hasPassword: true,
    });
    expect(synced).not.toHaveProperty('hash');

    const personalGuid = randomUUID();
    await dataSource.getRepository(AddressBook).save({
      guid: personalGuid,
      owner: OWNER,
      name: 'Personal Kit',
      isPersonal: true,
      isShared: false,
    });
    const personalDevice = await registerPeer('910006');
    await sendSysinfo(personalDevice, {
      'preset-address-book-name': 'Personal Kit',
      'preset-address-book-password': PERSONAL_PASSWORD,
    }).expect(201);
    const stored = await bookPeers.findOne({
      where: { deviceId: personalDevice },
    });
    expect(stored?.hash).toBe(PERSONAL_PASSWORD);
    expect(stored?.password ?? null).toBeNull();

    const personalListing = await request(app.getHttpServer())
      .get('/api/ab/peers')
      .query({ ab: personalGuid, current: 1, pageSize: 20 })
      .expect(200);
    const personalSync = await request(app.getHttpServer())
      .post('/api/ab/peers')
      .query({ ab: personalGuid, current: 1, pageSize: 20 })
      .set('Content-Type', 'application/json')
      .expect(200);
    expect(JSON.stringify(personalListing.body)).not.toContain(
      PERSONAL_PASSWORD,
    );
    expect(personalListing.body.data[0]).not.toHaveProperty('password');
    expect(personalListing.body.data[0]).not.toHaveProperty('hash');
    expect(personalSync.body.data[0]).toMatchObject({
      hash: PERSONAL_PASSWORD,
      hasPassword: true,
    });
    expect(personalSync.body.data[0]).not.toHaveProperty('password');
  });
});
