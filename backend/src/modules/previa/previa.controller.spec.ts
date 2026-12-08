import { HttpException } from '@nestjs/common';
import { HeartbeatService } from '../heartbeat/heartbeat.service';
import { PreviaNegadaError } from './previa-acesso.service';
import { PreviaStoreService } from './previa-store.service';
import {
  PREVIA_AUDIT_PEDIR,
  PREVIA_AUDIT_VER,
  PreviaController,
} from './previa.controller';

jest.mock('uuid', () => {
  const cryptoModule =
    jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return { v4: cryptoModule.randomUUID };
});

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6, 0xff, 0xd9]);
const JPEG_B64 = JPEG.toString('base64');
const TI = { user: { id: 'u-ti' }, id: 'req-1' };

function setup(opts: { negar?: PreviaNegadaError; auditFalha?: boolean } = {}) {
  const store = new PreviaStoreService();
  const acesso = {
    exigirTi: jest.fn(() =>
      opts.negar ? Promise.reject(opts.negar) : Promise.resolve(),
    ),
    exigirMaquina: jest.fn(() =>
      opts.negar
        ? Promise.reject(opts.negar)
        : Promise.resolve({ uuid: 'maq-1', id: '111222333' }),
    ),
    podeVer: jest.fn().mockResolvedValue(!opts.negar),
  };
  const audit = {
    record: jest.fn((_evento: { action: string; afterState?: unknown }) =>
      opts.auditFalha ? Promise.reject(new Error('db')) : Promise.resolve({}),
    ),
    recordDenied: jest.fn().mockResolvedValue(undefined),
  };
  const controller = new PreviaController(
    acesso as never,
    store,
    audit as never,
  );
  return { controller, store, audit, acesso };
}

/** Pede, o "heartbeat" entrega o nonce e o Conecta responde. */
async function fluxo(ctx: ReturnType<typeof setup>, jpeg = JPEG_B64) {
  const { pedido } = await ctx.controller.pedir('maq-1', TI);
  const hb = ctx.store.paraHeartbeat('maq-1')!;
  ctx.controller.resposta({
    id: '111222333',
    uuid: 'maq-1',
    nonce: hb.nonce,
    situacao: 'ocioso',
    ocioso_s: 420,
    jpeg,
  });
  return pedido;
}

describe('PreviaController', () => {
  it('registra quem pediu, quando e qual máquina', async () => {
    const ctx = setup();
    const { pedido } = await ctx.controller.pedir('maq-1', TI);
    expect(ctx.audit.record).toHaveBeenCalledWith({
      actorUserGuid: 'u-ti',
      targetType: 'device',
      targetGuid: 'maq-1',
      action: PREVIA_AUDIT_PEDIR,
      result: 'allowed',
      afterState: { id: '111222333', pedido },
      requestId: 'req-1',
    });
    ctx.store.onModuleDestroy();
  });

  it('quem não é da TI é negado e a tentativa fica na auditoria', async () => {
    const ctx = setup({ negar: new PreviaNegadaError('grupo') });
    await expect(ctx.controller.pedir('maq-1', TI)).rejects.toBeInstanceOf(
      PreviaNegadaError,
    );
    expect(ctx.audit.recordDenied).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserGuid: 'u-ti',
        targetGuid: 'maq-1',
        action: PREVIA_AUDIT_PEDIR,
        reason: 'grupo',
      }),
    );
    expect(ctx.audit.record).not.toHaveBeenCalled();
    expect(ctx.store.tamanho()).toBe(0);
    await expect(ctx.controller.consultar('x', TI)).rejects.toBeInstanceOf(
      PreviaNegadaError,
    );
  });

  it('sem auditoria não tem prévia', async () => {
    const ctx = setup({ auditFalha: true });
    await expect(ctx.controller.pedir('maq-1', TI)).rejects.toMatchObject({
      status: 503,
    });
    expect(ctx.store.tamanho()).toBe(0);
    expect(ctx.store.paraHeartbeat('maq-1')).toBeNull();
  });

  it('entrega a imagem uma vez e não grava a imagem em lugar nenhum', async () => {
    const ctx = setup();
    const pedido = await fluxo(ctx);
    const pronta = await ctx.controller.consultar(pedido, TI);
    expect(pronta).toMatchObject({
      status: 'pronta',
      situacao: 'ocioso',
      ocioso_s: 420,
      imagem: `data:image/jpeg;base64,${JPEG_B64}`,
    });
    // Segunda leitura: já saiu da memória.
    await expect(ctx.controller.consultar(pedido, TI)).resolves.toMatchObject({
      status: 'expirada',
    });
    expect(ctx.store.tamanho()).toBe(0);

    // A auditoria registra o acesso, nunca os bytes.
    const ver = ctx.audit.record.mock.calls.find(
      ([e]) => e.action === PREVIA_AUDIT_VER,
    )?.[0];
    expect(ver).toMatchObject({
      actorUserGuid: 'u-ti',
      targetGuid: 'maq-1',
      afterState: { id: '111222333', situacao: 'ocioso', imagem: 'sim' },
    });
    const tudoGravado = JSON.stringify(ctx.audit.record.mock.calls);
    expect(tudoGravado).not.toContain(JPEG_B64);
    expect(tudoGravado).not.toContain('data:image');
  });

  it('a prévia de uma pessoa não aparece para outra', async () => {
    const ctx = setup();
    const pedido = await fluxo(ctx);
    await expect(
      ctx.controller.consultar(pedido, { user: { id: 'u-outro' } }),
    ).resolves.toMatchObject({ status: 'expirada' });
    ctx.store.onModuleDestroy();
  });

  it('situação sem imagem (tela bloqueada)', async () => {
    const ctx = setup();
    const { pedido } = await ctx.controller.pedir('maq-1', TI);
    const hb = ctx.store.paraHeartbeat('maq-1')!;
    ctx.controller.resposta({
      id: '111222333',
      uuid: 'maq-1',
      nonce: hb.nonce,
      situacao: 'bloqueado',
    });
    await expect(ctx.controller.consultar(pedido, TI)).resolves.toMatchObject({
      status: 'pronta',
      situacao: 'bloqueado',
      imagem: null,
    });
  });

  it('recusa resposta sem pedido aberto ou com arquivo que não é JPEG', async () => {
    const ctx = setup();
    expect(() =>
      ctx.controller.resposta({
        id: '1',
        uuid: 'maq-1',
        nonce: 'a'.repeat(64),
        situacao: 'logado',
      }),
    ).toThrow(HttpException);
    await ctx.controller.pedir('maq-1', TI);
    const hb = ctx.store.paraHeartbeat('maq-1')!;
    expect(() =>
      ctx.controller.resposta({
        id: '1',
        uuid: 'maq-1',
        nonce: hb.nonce,
        situacao: 'logado',
        jpeg: Buffer.from('<svg/>').toString('base64'),
      }),
    ).toThrow(HttpException);
    ctx.store.onModuleDestroy();
  });

  it('o heartbeat leva o pedido para a máquina uma vez só', async () => {
    const ctx = setup();
    await ctx.controller.pedir('maq-1', TI);
    const peer = { uuid: 'maq-1', id: '111222333' };
    const heartbeat = new HeartbeatService(
      { findOne: jest.fn().mockResolvedValue(peer) } as never,
      {} as never,
      {} as never,
      {
        removeDisconnected: jest.fn(),
        getPendingDisconnects: jest.fn().mockReturnValue([]),
      } as never,
      { findStrategyForPeer: jest.fn().mockResolvedValue(null) } as never,
      { bufferPeerUpdate: jest.fn() } as never,
      ctx.store,
    );
    const body = { id: '111222333', uuid: 'maq-1', ver: 1, modified_at: 0 };
    const primeira = await heartbeat.handleHeartbeat(body);
    expect(primeira).toHaveProperty('globalpac_preview.largura', 320);
    expect(primeira).toHaveProperty('globalpac_preview.nonce');
    const segunda = await heartbeat.handleHeartbeat(body);
    expect(segunda).not.toHaveProperty('globalpac_preview');
    ctx.store.onModuleDestroy();
  });
});
