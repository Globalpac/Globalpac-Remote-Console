import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import React from 'react';
import PreviaModal from './PreviaModal';

// Sem JSX aqui: o transform dos testes tira o import do React.
const ui = (props: {
  open: boolean;
  device: { guid: string; id: string; alias?: string };
  onClose: () => void;
}) => React.createElement(App, null, React.createElement(PreviaModal, props));
const fechar = () => undefined;

jest.mock('@umijs/max', () => ({ request: jest.fn() }));

jest.mock('@/services/rustdesk-console/previa', () => {
  const real = jest.requireActual(
    '@/services/rustdesk-console/previa',
  ) as Record<string, unknown>;
  return {
    ...real,
    pedirPrevia: jest.fn(),
    consultarPrevia: jest.fn(),
    aguardarPrevia: jest.fn(),
  };
});

jest.mock('@/services/rustdesk-console/remoto', () => ({
  remotoErrorMessage: (_error: unknown, fallback: string) => fallback,
}));

type Mocked = {
  mockReset: () => void;
  mockResolvedValue: (value: unknown) => void;
};
const api = jest.requireMock('@/services/rustdesk-console/previa') as {
  pedirPrevia: Mocked;
  aguardarPrevia: Mocked;
};

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  api.pedirPrevia.mockReset();
  api.aguardarPrevia.mockReset();
});

afterEach(() => cleanup());

const device = { guid: 'uuid-1', id: '111222333', alias: 'Recepcao-01' };

test('mostra a imagem e a situação e pede uma vez só', async () => {
  api.pedirPrevia.mockResolvedValue('p-1');
  api.aguardarPrevia.mockResolvedValue({
    status: 'pronta',
    situacao: 'ocioso',
    ocioso_s: 600,
    imagem: 'data:image/jpeg;base64,AA==',
    erro: null,
  });
  const { rerender } = render(
    ui({ open: true, device: { ...device }, onClose: fechar }),
  );
  await waitFor(() =>
    expect(screen.getByAltText('Prévia da tela')).toBeTruthy(),
  );
  expect(screen.getByText('Ocioso há 10 min')).toBeTruthy();
  // Re-render com um objeto novo para a mesma máquina não pede de novo.
  rerender(ui({ open: true, device: { ...device }, onClose: fechar }));
  expect(api.pedirPrevia).toHaveBeenCalledTimes(1);
  expect(api.pedirPrevia).toHaveBeenCalledWith('uuid-1');
});

test('tela bloqueada: só a situação, sem imagem', async () => {
  api.pedirPrevia.mockResolvedValue('p-2');
  api.aguardarPrevia.mockResolvedValue({
    status: 'pronta',
    situacao: 'bloqueado',
    ocioso_s: null,
    imagem: null,
    erro: null,
  });
  render(ui({ open: true, device, onClose: fechar }));
  await waitFor(() => expect(screen.getByText('Tela bloqueada')).toBeTruthy());
  expect(screen.queryByAltText('Prévia da tela')).toBeNull();
});

test('máquina que não responde mostra aviso', async () => {
  api.pedirPrevia.mockResolvedValue('p-3');
  api.aguardarPrevia.mockResolvedValue(null);
  render(ui({ open: true, device, onClose: fechar }));
  await waitFor(() =>
    expect(screen.getByText(/A máquina não respondeu/)).toBeTruthy(),
  );
});
