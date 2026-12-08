import { AddressBookPeerService } from './address-book-peer.service';

jest.mock('uuid', () => {
  const cryptoModule =
    jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return { v4: cryptoModule.randomUUID };
});

const AGORA = new Date('2026-12-08T12:00:00Z').getTime();

function setup() {
  const queryBuilder = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([
      [
        {
          deviceId: 'uuid-on',
          alias: 'a',
          note: '',
          tagLinks: [],
          password: 'x',
        },
        { deviceId: 'uuid-off', alias: 'b', note: '', tagLinks: [] },
        { deviceId: 'uuid-nunca', alias: 'c', note: '', tagLinks: [] },
      ],
      3,
    ]),
  };
  const service = new AddressBookPeerService(
    {
      findOne: jest.fn().mockResolvedValue({ guid: 'ab-1', isPersonal: false }),
    } as never,
    { createQueryBuilder: jest.fn(() => queryBuilder) } as never,
    {} as never,
    { find: jest.fn().mockResolvedValue([]) } as never,
    {
      find: jest.fn().mockResolvedValue([
        { uuid: 'uuid-on', id: '111', lastHeartbeat: new Date(AGORA - 20_000) },
        {
          uuid: 'uuid-off',
          id: '222',
          lastHeartbeat: new Date(AGORA - 90_000),
        },
        { uuid: 'uuid-nunca', id: '333', lastHeartbeat: null },
      ]),
    } as never,
  );
  return service;
}

describe('AddressBookPeerService.getPeers', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: AGORA });
  });
  afterEach(() => jest.useRealTimers());

  const checkAccess = jest.fn().mockResolvedValue({});

  it('informa online pelo heartbeat do último minuto', async () => {
    const { data } = await setup().getPeers({ ab: 'ab-1' }, 'u-1', checkAccess);
    expect(data.map((p) => [p.id, p.online])).toEqual([
      ['111', true],
      ['222', false],
      ['333', false],
    ]);
  });

  it('só manda o device_uuid quando pedido (conta da TI com 2FA)', async () => {
    const sem = await setup().getPeers({ ab: 'ab-1' }, 'u-1', checkAccess);
    expect(sem.data.every((p) => !('device_uuid' in p))).toBe(true);
    const com = await setup().getPeers(
      { ab: 'ab-1' },
      'u-1',
      checkAccess,
      false,
      true,
    );
    expect(com.data.map((p) => p.device_uuid)).toEqual([
      'uuid-on',
      'uuid-off',
      'uuid-nunca',
    ]);
  });

  it('a listagem continua sem a senha de conexão', async () => {
    const { data } = await setup().getPeers(
      { ab: 'ab-1' },
      'u-1',
      checkAccess,
      false,
      true,
    );
    expect(JSON.stringify(data)).not.toContain('"password"');
  });
});
