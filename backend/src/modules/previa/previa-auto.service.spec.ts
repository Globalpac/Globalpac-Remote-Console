import { PreviaAutoService } from './previa-auto.service';
import { PREVIA_AUTO_OCIOSO_MS } from './previa.constants';

jest.mock('uuid', () => {
  const cryptoModule =
    jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return { v4: cryptoModule.randomUUID };
});

function setup(falha = false) {
  let agora = 1_000_000;
  const audit = {
    record: jest.fn((_e: { action: string; afterState?: unknown }) =>
      falha ? Promise.reject(new Error('db')) : Promise.resolve({}),
    ),
  };
  const auto = new PreviaAutoService(audit as never, () => agora);
  return {
    auto,
    audit,
    avancar: (ms: number) => {
      agora += ms;
    },
    falhar: (v: boolean) => {
      falha = v;
    },
  };
}

describe('PreviaAutoService', () => {
  it('sessão parada é encerrada e a contagem vai para a auditoria', async () => {
    const { auto, audit, avancar } = setup();
    const { sessao } = await auto.ligar('u-1');
    auto.contarCaptura(sessao, true);
    auto.contarCaptura(sessao, false);
    avancar(PREVIA_AUTO_OCIOSO_MS - 1);
    await auto.varrer();
    expect(auto.abertas()).toBe(1);
    avancar(2);
    await auto.varrer();
    expect(auto.abertas()).toBe(0);
    const fim = audit.record.mock.calls[1][0];
    expect(fim).toMatchObject({
      action: 'previa.auto.desligar',
      actorUserGuid: 'u-1',
      afterState: { motivo: 'expirou', capturas: 2, com_imagem: 1 },
    });
    await auto.onModuleDestroy();
  });

  it('usar a sessão renova o prazo', async () => {
    const { auto, avancar } = setup();
    const { sessao } = await auto.ligar('u-1');
    avancar(PREVIA_AUTO_OCIOSO_MS - 1000);
    auto.validar(sessao, 'u-1');
    avancar(PREVIA_AUTO_OCIOSO_MS - 1000);
    await auto.varrer();
    expect(auto.abertas()).toBe(1);
    await auto.onModuleDestroy();
  });

  it('se a auditoria do fim falhar, a sessão fica e tenta de novo', async () => {
    const { auto, audit, avancar, falhar } = setup();
    await auto.ligar('u-1');
    avancar(PREVIA_AUTO_OCIOSO_MS + 1);
    falhar(true);
    await auto.varrer();
    expect(auto.abertas()).toBe(1);
    falhar(false);
    await auto.varrer();
    expect(auto.abertas()).toBe(0);
    expect(audit.record).toHaveBeenCalledTimes(3);
    await auto.onModuleDestroy();
  });

  it('desligar que falha na auditoria mantém a sessão', async () => {
    const { auto, falhar } = setup();
    const { sessao } = await auto.ligar('u-1');
    falhar(true);
    await expect(auto.desligar(sessao, 'u-1')).rejects.toMatchObject({
      status: 503,
    });
    expect(auto.abertas()).toBe(1);
    falhar(false);
    await expect(auto.desligar(sessao, 'u-1')).resolves.toMatchObject({
      capturas: 0,
    });
    await auto.onModuleDestroy();
  });

  it('ao encerrar o Console, as sessões abertas ficam na auditoria', async () => {
    const { auto, audit } = setup();
    await auto.ligar('u-1');
    await auto.ligar('u-2');
    await auto.onModuleDestroy();
    const motivos = audit.record.mock.calls
      .map(([e]) => e)
      .filter((e) => e.action === 'previa.auto.desligar')
      .map((e) => (e.afterState as { motivo: string }).motivo);
    expect(motivos).toEqual(['console_encerrou', 'console_encerrou']);
    expect(auto.abertas()).toBe(0);
  });
});
