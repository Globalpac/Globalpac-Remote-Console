import { NotFoundException } from '@nestjs/common';
import { UserStatus } from '../user/entities/user.entity';
import {
  PreviaAcessoService,
  PreviaNegadaError,
} from './previa-acesso.service';

jest.mock('uuid', () => {
  const cryptoModule =
    jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return { v4: cryptoModule.randomUUID };
});

type UserRow = {
  guid: string;
  status: UserStatus;
  userGroupGuid: string | null;
  tfaSecret?: string | null;
};

const grupos = {
  'g-ti': { guid: 'g-ti', normalizedName: 'ti' },
  'g-fin': { guid: 'g-fin', normalizedName: 'financeiro' },
  'g-sup': { guid: 'g-sup', normalizedName: 'suporte n1' },
} as const;

function criar(user: UserRow | null, rbac = { assertDeviceAccess: jest.fn() }) {
  const qb = {
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(user),
  };
  const users = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
  const userGroups = {
    findOne: jest.fn(({ where }: { where: { guid: keyof typeof grupos } }) =>
      Promise.resolve(grupos[where.guid] ?? null),
    ),
  };
  const service = new PreviaAcessoService(
    users as never,
    userGroups as never,
    rbac as never,
  );
  return { service, qb, rbac };
}

const ti: UserRow = {
  guid: 'u-ti',
  status: UserStatus.ACTIVE,
  userGroupGuid: 'g-ti',
  tfaSecret: 'configurado',
};

describe('PreviaAcessoService', () => {
  const original = process.env.PREVIA_GRUPO_TI;
  afterEach(() => {
    if (original === undefined) delete process.env.PREVIA_GRUPO_TI;
    else process.env.PREVIA_GRUPO_TI = original;
  });

  it('libera quem está no grupo TI com 2FA', async () => {
    const { service, qb } = criar(ti);
    await expect(service.exigirTi('u-ti')).resolves.toBeUndefined();
    expect(qb.addSelect).toHaveBeenCalledWith('user.tfaSecret');
    await expect(service.podeVer('u-ti')).resolves.toBe(true);
  });

  it.each([
    ['outro grupo', { ...ti, userGroupGuid: 'g-fin' }, 'grupo'],
    ['sem grupo', { ...ti, userGroupGuid: null }, 'grupo'],
    ['grupo apagado', { ...ti, userGroupGuid: 'g-nao-existe' }, 'grupo'],
    ['sem 2FA', { ...ti, tfaSecret: null }, 'tfa'],
    ['conta desativada', { ...ti, status: UserStatus.DISABLED }, 'usuario'],
  ])('nega %s', async (_nome, user, motivo) => {
    const { service } = criar(user);
    await expect(service.exigirTi('u')).rejects.toMatchObject({ motivo });
    await expect(service.podeVer('u')).resolves.toBe(false);
  });

  it('nega conta que não existe', async () => {
    const { service } = criar(null);
    await expect(service.exigirTi('u')).rejects.toBeInstanceOf(
      PreviaNegadaError,
    );
  });

  it('PREVIA_GRUPO_TI troca o nome do grupo', async () => {
    process.env.PREVIA_GRUPO_TI = 'Suporte N1';
    const { service } = criar({ ...ti, userGroupGuid: 'g-sup' });
    await expect(service.exigirTi('u')).resolves.toBeUndefined();
    const outro = criar(ti);
    await expect(outro.service.exigirTi('u')).rejects.toMatchObject({
      motivo: 'grupo',
    });
  });

  it('exige devices.view na máquina (escopo por grupo de dispositivos)', async () => {
    const rbac = {
      assertDeviceAccess: jest
        .fn()
        .mockResolvedValue({ peer: { uuid: 'm', id: '111' } }),
    };
    const { service } = criar(ti, rbac);
    await expect(service.exigirMaquina('u-ti', 'm')).resolves.toEqual({
      uuid: 'm',
      id: '111',
    });
    expect(rbac.assertDeviceAccess).toHaveBeenCalledWith(
      'u-ti',
      'devices.view',
      'm',
    );
  });

  it('não consulta a máquina se não for da TI', async () => {
    const rbac = { assertDeviceAccess: jest.fn() };
    const { service } = criar({ ...ti, userGroupGuid: 'g-fin' }, rbac);
    await expect(service.exigirMaquina('u', 'm')).rejects.toBeInstanceOf(
      PreviaNegadaError,
    );
    expect(rbac.assertDeviceAccess).not.toHaveBeenCalled();
  });

  it('repassa máquina não encontrada', async () => {
    const rbac = {
      assertDeviceAccess: jest.fn().mockRejectedValue(new NotFoundException()),
    };
    const { service } = criar(ti, rbac);
    await expect(service.exigirMaquina('u-ti', 'x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
