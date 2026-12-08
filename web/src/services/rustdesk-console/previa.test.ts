import { beforeEach, expect, jest, test } from '@jest/globals';
import { request } from '@umijs/max';
import {
  aguardarPrevia,
  getPreviaPermissao,
  pedirPrevia,
  previaSituacaoTexto,
} from './previa';

jest.mock('@umijs/max', () => ({ request: jest.fn() }));

const requestMock = jest.mocked(request);

beforeEach(() => {
  requestMock.mockReset();
});

test('pede a prévia pela rota do Console', async () => {
  requestMock.mockResolvedValueOnce({ pedido: 'p-1' });
  await expect(pedirPrevia('uuid/1')).resolves.toBe('p-1');
  expect(requestMock).toHaveBeenCalledWith('/api/remoto/previa/uuid%2F1', {
    method: 'POST',
    skipErrorHandler: true,
  });
});

test('sem permissão (ou erro) esconde o botão', async () => {
  requestMock.mockResolvedValueOnce({ permitido: true });
  await expect(getPreviaPermissao()).resolves.toBe(true);
  requestMock.mockRejectedValueOnce(new Error('403'));
  await expect(getPreviaPermissao()).resolves.toBe(false);
});

test('espera até a prévia ficar pronta', async () => {
  const respostas = [
    { status: 'aguardando' },
    { status: 'aguardando' },
    {
      status: 'pronta',
      situacao: 'logado',
      ocioso_s: 0,
      imagem: 'data:image/jpeg;base64,AA==',
      erro: null,
    },
  ];
  const consultar = jest.fn(async () => respostas.shift() as never);
  const esperar = jest.fn(async () => undefined);
  const pronta = await aguardarPrevia('p', { consultar, esperar });
  expect(pronta?.situacao).toBe('logado');
  expect(consultar).toHaveBeenCalledTimes(3);
  expect(esperar).toHaveBeenCalledTimes(2);
});

test('para quando expira, no prazo ou quando a janela fecha', async () => {
  const esperar = async () => undefined;
  await expect(
    aguardarPrevia('p', {
      consultar: async () => ({ status: 'expirada' }) as never,
      esperar,
    }),
  ).resolves.toBeNull();
  const consultar = jest.fn(async () => ({ status: 'aguardando' }) as never);
  await expect(
    aguardarPrevia('p', { consultar, esperar, intervaloMs: 1000, prazoMs: 3000 }),
  ).resolves.toBeNull();
  expect(consultar).toHaveBeenCalledTimes(3);
  await expect(
    aguardarPrevia('p', { consultar, esperar, cancelado: () => true }),
  ).resolves.toBeNull();
});

test('situação em português', () => {
  expect(previaSituacaoTexto('logado', 0)).toBe('Em uso');
  expect(previaSituacaoTexto('ocioso', 420)).toBe('Ocioso há 7 min');
  expect(previaSituacaoTexto('bloqueado', null)).toBe('Tela bloqueada');
  expect(previaSituacaoTexto('sem_usuario', null)).toBe('Ninguém logado');
});
