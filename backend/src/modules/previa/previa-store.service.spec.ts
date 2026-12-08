import {
  PREVIA_MAX_PEDIDOS,
  PREVIA_PEDIDO_TTL_MS,
  PREVIA_RESULTADO_TTL_MS,
} from './previa.constants';
import { PreviaOcupadaError, PreviaStoreService } from './previa-store.service';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

describe('PreviaStoreService', () => {
  let now: number;
  let store: PreviaStoreService;

  beforeEach(() => {
    now = 1_000_000;
    store = new PreviaStoreService(() => now);
  });

  afterEach(() => store.onModuleDestroy());

  const pedirEResponder = () => {
    const pedido = store.criar({
      userGuid: 'ti-1',
      uuid: 'maq-1',
      deviceId: '111',
    });
    const hb = store.paraHeartbeat('maq-1');
    expect(hb).not.toBeNull();
    const jpeg = Buffer.from(JPEG);
    expect(
      store.responder('maq-1', hb!.nonce, {
        situacao: 'logado',
        ociosoSegundos: 3,
        jpeg,
        erro: null,
      }),
    ).toBe(true);
    return { pedido, jpeg };
  };

  it('entrega o pedido ao heartbeat uma vez só, com 320 px', () => {
    store.criar({ userGuid: 'ti-1', uuid: 'maq-1', deviceId: '111' });
    expect(store.paraHeartbeat('outra')).toBeNull();
    const hb = store.paraHeartbeat('maq-1');
    expect(hb?.largura).toBe(320);
    expect(hb?.nonce).toMatch(/^[0-9a-f]{64}$/);
    expect(store.paraHeartbeat('maq-1')).toBeNull();
  });

  it('a imagem sai da memória na primeira leitura e o original é zerado', () => {
    const { pedido, jpeg } = pedirEResponder();
    const lida = store.consultar(pedido, 'ti-1');
    expect(lida.status).toBe('pronta');
    if (lida.status === 'pronta') {
      expect(lida.resultado.jpeg?.equals(JPEG)).toBe(true);
    }
    expect(jpeg.every((b) => b === 0)).toBe(true);
    expect(store.consultar(pedido, 'ti-1')).toEqual({ status: 'expirada' });
    expect(store.tamanho()).toBe(0);
  });

  it('só quem pediu vê a prévia', () => {
    const { pedido } = pedirEResponder();
    expect(store.consultar(pedido, 'outra-pessoa')).toEqual({
      status: 'expirada',
    });
    expect(store.consultar(pedido, 'ti-1').status).toBe('pronta');
  });

  it('recusa nonce errado, nonce inválido e resposta antes do heartbeat', () => {
    store.criar({ userGuid: 'ti-1', uuid: 'maq-1', deviceId: '111' });
    const r = {
      situacao: 'logado' as const,
      ociosoSegundos: 0,
      jpeg: null,
      erro: null,
    };
    expect(store.responder('maq-1', 'a'.repeat(64), r)).toBe(false);
    const hb = store.paraHeartbeat('maq-1')!;
    expect(store.responder('maq-1', 'xyz', r)).toBe(false);
    expect(store.responder('maq-2', hb.nonce, r)).toBe(false);
    expect(store.responder('maq-1', hb.nonce, r)).toBe(true);
    expect(store.responder('maq-1', hb.nonce, r)).toBe(false);
  });

  it('pedido sem resposta expira e some da memória', () => {
    const pedido = store.criar({
      userGuid: 'ti-1',
      uuid: 'maq-1',
      deviceId: '111',
    });
    now += PREVIA_PEDIDO_TTL_MS + 1;
    expect(store.consultar(pedido, 'ti-1')).toEqual({ status: 'expirada' });
    expect(store.tamanho()).toBe(0);
  });

  it('imagem pronta e não lida é apagada depois do TTL', () => {
    const { pedido, jpeg } = pedirEResponder();
    now += PREVIA_RESULTADO_TTL_MS + 1;
    expect(store.tamanho()).toBe(0);
    expect(jpeg.every((b) => b === 0)).toBe(true);
    expect(store.consultar(pedido, 'ti-1')).toEqual({ status: 'expirada' });
  });

  it('uma prévia por máquina; o mesmo pedido volta para a mesma pessoa', () => {
    const a = store.criar({ userGuid: 'ti-1', uuid: 'maq-1', deviceId: '111' });
    expect(
      store.criar({ userGuid: 'ti-1', uuid: 'maq-1', deviceId: '111' }),
    ).toBe(a);
    expect(() =>
      store.criar({ userGuid: 'ti-2', uuid: 'maq-1', deviceId: '111' }),
    ).toThrow(PreviaOcupadaError);
  });

  it('limita os pedidos abertos', () => {
    for (let i = 0; i < PREVIA_MAX_PEDIDOS; i += 1) {
      store.criar({ userGuid: 'ti-1', uuid: `maq-${i}`, deviceId: `${i}` });
    }
    expect(() =>
      store.criar({ userGuid: 'ti-1', uuid: 'maq-x', deviceId: 'x' }),
    ).toThrow(PreviaOcupadaError);
  });

  it('descartar apaga o pedido', () => {
    const pedido = store.criar({
      userGuid: 'ti-1',
      uuid: 'maq-1',
      deviceId: '111',
    });
    store.descartar(pedido);
    expect(store.tamanho()).toBe(0);
    expect(store.paraHeartbeat('maq-1')).toBeNull();
  });
});
