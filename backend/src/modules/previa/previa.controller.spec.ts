import { HttpException } from '@nestjs/common';
import { HeartbeatService } from '../heartbeat/heartbeat.service';
import { ForbiddenException } from '@nestjs/common';
import { PreviaNegadaError } from './previa-acesso.service';
import {
  PREVIA_AUDIT_AUTO_DESLIGAR,
  PREVIA_AUDIT_AUTO_LIGAR,
  PreviaAutoService,
} from './previa-auto.service';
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

function setup(
  opts: {
    negar?: PreviaNegadaError;
    auditFalha?: boolean;
    semAcesso?: string[];
  } = {},
) {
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
    exigirAcessoMaquina: jest.fn((_user: string, uuid: string) =>
      opts.semAcesso?.includes(uuid)
        ? Promise.reject(new ForbiddenException('fora do escopo'))
        : Promise.resolve({ uuid, id: `id-${uuid}` }),
    ),
  };
  const audit = {
    record: jest.fn((_evento: { action: string; afterState?: unknown }) =>
      opts.auditFalha ? Promise.reject(new Error('db')) : Promise.resolve({}),
    ),
    recordDenied: jest.fn().mockResolvedValue(undefined),
  };
  const auto = new PreviaAutoService(audit as never);
  const controller = new PreviaController(
    acesso as never,
    store,
    audit as never,
    auto,
  );
  return { controller, store, audit, acesso, auto };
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
      afterState: { id: '111222333', pedido, modo: 'clique' },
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
      afterState: {
        id: '111222333',
        modo: 'clique',
        situacao: 'ocioso',
        imagem: 'sim',
      },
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

  describe('modo automático (miniatura no cartão)', () => {
    function eventos(ctx: ReturnType<typeof setup>) {
      return ctx.audit.record.mock.calls.map(([e]) => e.action);
    }

    /** Responde, como o Conecta, ao pedido da máquina. */
    function conectaResponde(
      ctx: ReturnType<typeof setup>,
      uuid: string,
      situacao: 'logado' | 'bloqueado' = 'logado',
    ) {
      const hb = ctx.store.paraHeartbeat(uuid)!;
      ctx.controller.resposta({
        id: `id-${uuid}`,
        uuid,
        nonce: hb.nonce,
        situacao,
        ...(situacao === 'logado' ? { jpeg: JPEG_B64 } : {}),
      });
    }

    it('grava um evento ao ligar e outro ao desligar, com a contagem, e nenhum por captura', async () => {
      const ctx = setup();
      const { sessao, nova } = await ctx.controller.autoLigar(TI);
      expect(nova).toBe(true);
      expect(ctx.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserGuid: 'u-ti',
          action: PREVIA_AUDIT_AUTO_LIGAR,
          result: 'allowed',
        }),
      );

      // Três voltas de 15 s com duas máquinas: 6 capturas.
      for (let volta = 0; volta < 3; volta++) {
        const lote = await ctx.controller.autoLote(
          { sessao, maquinas: ['m-1', 'm-2'] },
          TI,
        );
        expect(lote.pedidos).toHaveLength(2);
        conectaResponde(ctx, 'm-1');
        conectaResponde(ctx, 'm-2', 'bloqueado');
        const { resultados } = await ctx.controller.autoResultados(
          { sessao, pedidos: lote.pedidos.map((p) => p.pedido) },
          TI,
        );
        expect(resultados).toHaveLength(2);
      }

      const fim = await ctx.controller.autoDesligar({ sessao }, TI);
      expect(fim).toMatchObject({
        ok: true,
        capturas: 6,
        com_imagem: 3,
        lotes: 3,
      });
      expect(eventos(ctx)).toEqual([
        PREVIA_AUDIT_AUTO_LIGAR,
        PREVIA_AUDIT_AUTO_DESLIGAR,
      ]);
      const desligar = ctx.audit.record.mock.calls[1][0];
      expect(desligar).toMatchObject({
        actorUserGuid: 'u-ti',
        afterState: { sessao, motivo: 'usuario', capturas: 6, com_imagem: 3 },
      });
      // A imagem nunca vai para a auditoria.
      const tudo = JSON.stringify(ctx.audit.record.mock.calls);
      expect(tudo).not.toContain(JPEG_B64);
      expect(ctx.auto.abertas()).toBe(0);
      ctx.store.onModuleDestroy();
    });

    it('ligar de novo devolve a mesma sessão, sem evento novo', async () => {
      const ctx = setup();
      const a = await ctx.controller.autoLigar(TI);
      const b = await ctx.controller.autoLigar(TI);
      expect(b).toMatchObject({ sessao: a.sessao, nova: false });
      expect(ctx.audit.record).toHaveBeenCalledTimes(1);
      await ctx.controller.autoDesligar({ sessao: a.sessao }, TI);
      await expect(
        ctx.controller.autoDesligar({ sessao: a.sessao }, TI),
      ).resolves.toEqual({ ok: true, ja_encerrada: true });
      expect(ctx.audit.record).toHaveBeenCalledTimes(2);
    });

    it('sem auditoria do ligar não existe sessão', async () => {
      const ctx = setup({ auditFalha: true });
      await expect(ctx.controller.autoLigar(TI)).rejects.toMatchObject({
        status: 503,
      });
      expect(ctx.auto.abertas()).toBe(0);
    });

    it('confere a conta da TI e o devices.view de cada máquina em todo pedido', async () => {
      const ctx = setup({ semAcesso: ['m-2'] });
      const { sessao } = await ctx.controller.autoLigar(TI);
      const lote = await ctx.controller.autoLote(
        { sessao, maquinas: ['m-1', 'm-2'] },
        TI,
      );
      expect(lote.pedidos.map((p) => p.maquina)).toEqual(['m-1']);
      expect(lote.negadas).toEqual(['m-2']);
      await ctx.controller.autoLote({ sessao, maquinas: ['m-1'] }, TI);
      expect(ctx.acesso.exigirTi).toHaveBeenCalledTimes(3);
      expect(ctx.acesso.exigirAcessoMaquina).toHaveBeenCalledTimes(3);
      ctx.store.onModuleDestroy();
    });

    it('perdeu o grupo ou o 2FA: o lote é negado e fica na auditoria', async () => {
      const ctx = setup({ negar: new PreviaNegadaError('tfa') });
      await expect(ctx.controller.autoLigar(TI)).rejects.toBeInstanceOf(
        PreviaNegadaError,
      );
      await expect(
        ctx.controller.autoLote({ sessao: SESSAO_X, maquinas: ['m-1'] }, TI),
      ).rejects.toBeInstanceOf(PreviaNegadaError);
      expect(ctx.audit.recordDenied).toHaveBeenCalledTimes(2);
      expect(ctx.audit.record).not.toHaveBeenCalled();
      expect(ctx.store.tamanho()).toBe(0);
    });

    it('sessão de outra pessoa ou inexistente não vale', async () => {
      const ctx = setup();
      const { sessao } = await ctx.controller.autoLigar(TI);
      await expect(
        ctx.controller.autoLote(
          { sessao, maquinas: ['m-1'] },
          { user: { id: 'u-outro' } },
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        ctx.controller.autoLote({ sessao: SESSAO_X, maquinas: ['m-1'] }, TI),
      ).rejects.toMatchObject({ status: 409 });
      // Desligar a sessão alheia não faz nada.
      await expect(
        ctx.controller.autoDesligar({ sessao }, { user: { id: 'u-outro' } }),
      ).resolves.toEqual({ ok: true, ja_encerrada: true });
      expect(ctx.auto.abertas()).toBe(1);
    });

    it('o resultado do automático sai uma vez só e só para a sessão que pediu', async () => {
      const ctx = setup();
      const { sessao } = await ctx.controller.autoLigar(TI);
      const { pedidos } = await ctx.controller.autoLote(
        { sessao, maquinas: ['m-1'] },
        TI,
      );
      const pedido = pedidos[0].pedido;
      conectaResponde(ctx, 'm-1');
      // O GET do modo clique não busca pedido do automático.
      await expect(ctx.controller.consultar(pedido, TI)).rejects.toMatchObject({
        status: 409,
      });
      const um = await ctx.controller.autoResultados(
        { sessao, pedidos: [pedido] },
        TI,
      );
      expect(um.resultados[0]).toMatchObject({
        status: 'pronta',
        situacao: 'logado',
        imagem: `data:image/jpeg;base64,${JPEG_B64}`,
      });
      const dois = await ctx.controller.autoResultados(
        { sessao, pedidos: [pedido] },
        TI,
      );
      expect(dois.resultados[0]).toMatchObject({ status: 'expirada' });
      ctx.store.onModuleDestroy();
    });

    it('o clique audita mesmo com o automático ligado, e a visualização também', async () => {
      const ctx = setup();
      const { sessao } = await ctx.controller.autoLigar(TI);
      await ctx.controller.autoLote({ sessao, maquinas: ['m-1'] }, TI);
      // A TI clica "Prévia" na mesma máquina: o pedido vira do clique.
      const { pedido } = await ctx.controller.pedir('m-1', TI, {
        modo: 'clique',
      });
      expect(eventos(ctx)).toContain(PREVIA_AUDIT_PEDIR);
      conectaResponde(ctx, 'm-1');
      await expect(
        ctx.controller.autoResultados({ sessao, pedidos: [pedido] }, TI),
      ).resolves.toMatchObject({ resultados: [{ status: 'invalida' }] });
      await expect(ctx.controller.consultar(pedido, TI)).resolves.toMatchObject(
        {
          status: 'pronta',
        },
      );
      expect(eventos(ctx)).toContain(PREVIA_AUDIT_VER);
      ctx.store.onModuleDestroy();
    });

    it('modo auto no pedido avulso exige a sessão e não audita por pedido', async () => {
      const ctx = setup();
      await expect(
        ctx.controller.pedir('m-1', TI, { modo: 'auto' }),
      ).rejects.toMatchObject({ status: 409 });
      const { sessao } = await ctx.controller.autoLigar(TI);
      await expect(
        ctx.controller.pedir('m-1', TI, { modo: 'auto', sessao }),
      ).resolves.toMatchObject({ ok: true, modo: 'auto' });
      expect(eventos(ctx)).toEqual([PREVIA_AUDIT_AUTO_LIGAR]);
      ctx.store.onModuleDestroy();
    });

    it('outra pessoa pedindo a mesma máquina recebe "ocupada" no lote', async () => {
      const ctx = setup();
      const a = await ctx.controller.autoLigar(TI);
      const outra = { user: { id: 'u-ti-2' }, id: 'req-2' };
      const b = await ctx.controller.autoLigar(outra);
      await ctx.controller.autoLote(
        { sessao: a.sessao, maquinas: ['m-1'] },
        TI,
      );
      const lote = await ctx.controller.autoLote(
        { sessao: b.sessao, maquinas: ['m-1'] },
        outra,
      );
      expect(lote.ocupadas).toEqual(['m-1']);
      ctx.store.onModuleDestroy();
    });
  });
});

const SESSAO_X = '11111111-1111-4111-8111-111111111111';
