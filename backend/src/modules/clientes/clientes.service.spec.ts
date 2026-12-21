import { randomUUID } from 'node:crypto';

jest.mock('uuid', () => ({ v4: () => randomUUID() }));
import { ClientesService } from './clientes.service';

function repo(initial: any[] = []) {
  const rows = [...initial];
  const match = (row: any, where: any) =>
    Object.entries(where).every(([k, v]) =>
      v && typeof v === 'object' && '_type' in (v as any)
        ? row[k] === null || row[k] === undefined
        : row[k] === v,
    );
  return {
    rows,
    findOne: jest.fn(
      ({ where }: any) => rows.find((r) => match(r, where)) ?? null,
    ),
    create: jest.fn((x: any) => ({ ...x })),
    save: jest.fn((x: any) => {
      if (!rows.includes(x)) rows.push(x);
      return x;
    }),
    delete: jest.fn((where: any) => {
      for (let i = rows.length - 1; i >= 0; i--)
        if (match(rows[i], where)) rows.splice(i, 1);
    }),
  };
}

jest.mock('../address-book/address-book-name', () => ({
  findAddressBooksByName: jest.fn((repo: any, name: string) =>
    repo.rows.filter((ab: any) => ab.name.toLowerCase() === name.toLowerCase()),
  ),
}));

function setup(books: any[] = [], peers: any[] = []) {
  const ab = repo(books);
  const abPeer = repo(peers);
  const rule = repo([]);
  const device = repo([{ uuid: 'u1', id: '111' }]);
  const user = repo([{ guid: 'admin', isAdmin: true }]);
  const audit = { record: jest.fn(() => ({})) };
  const service = new ClientesService(
    ab as never,
    abPeer as never,
    rule as never,
    device as never,
    user as never,
    audit as never,
  );
  return { service, ab, abPeer, rule, audit };
}

const conecta = {
  guid: 'ab-conecta',
  name: 'Globalpac Conecta',
  isPersonal: false,
};

describe('Acesso contínuo: agenda Clientes (#55)', () => {
  it('cria a agenda Clientes com leitura para qualquer usuário logado e adiciona a máquina', async () => {
    const s = setup([conecta]);
    await s.service.aplicarHeartbeat('u1', '111', 'on', 'fixa1234');
    expect(s.ab.rows.map((b) => b.name)).toEqual([
      'Globalpac Conecta',
      'Clientes',
    ]);
    const clientes = s.ab.rows[1];
    expect(s.rule.rows).toEqual([
      expect.objectContaining({
        addressBookGuid: clientes.guid,
        rule: 1,
        targetUserId: null,
        targetGroupId: null,
      }),
    ]);
    expect(s.abPeer.rows).toEqual([
      expect.objectContaining({
        addressBookGuid: clientes.guid,
        deviceId: 'u1',
        password: 'fixa1234',
      }),
    ]);
    expect(s.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'clientes_ativado', targetGuid: 'u1' }),
    );
    // A senha nunca vai para a auditoria.
    expect(JSON.stringify(s.audit.record.mock.calls)).not.toContain('fixa1234');
  });

  it('repetir "on" não duplica nem audita de novo; senha nova atualiza e audita', async () => {
    const s = setup([]);
    await s.service.aplicarHeartbeat('u1', '111', 'on', 'fixa1234');
    await s.service.aplicarHeartbeat('u1', '111', 'on', 'fixa1234');
    expect(s.abPeer.rows).toHaveLength(1);
    expect(s.audit.record).toHaveBeenCalledTimes(1);
    await s.service.aplicarHeartbeat('u1', '111', 'on', 'outra5678');
    expect(s.abPeer.rows[0].password).toBe('outra5678');
    expect(s.audit.record).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'clientes_senha_alterada' }),
    );
  });

  it('"off" tira só da agenda Clientes e audita uma vez', async () => {
    const s = setup([]);
    await s.service.aplicarHeartbeat('u1', '111', 'on', 'fixa1234');
    s.abPeer.rows.push({
      guid: 'p-conecta',
      addressBookGuid: 'ab-conecta',
      deviceId: 'u1',
    });
    await s.service.aplicarHeartbeat('u1', '111', 'off');
    await s.service.aplicarHeartbeat('u1', '111', 'off');
    expect(s.abPeer.rows.map((p) => p.guid)).toEqual(['p-conecta']);
    expect(
      s.audit.record.mock.calls.filter(
        (c: any) => c[0].action === 'clientes_revogado',
      ),
    ).toHaveLength(1);
  });

  it('ignora máquina desconhecida, ID diferente, "on" sem senha e estado ausente', async () => {
    const s = setup([]);
    await s.service.aplicarHeartbeat('outra', '111', 'on', 'fixa1234');
    await s.service.aplicarHeartbeat('u1', '999', 'on', 'fixa1234');
    await s.service.aplicarHeartbeat('u1', '111', 'on');
    await s.service.aplicarHeartbeat('u1', '111', undefined);
    expect(s.abPeer.rows).toHaveLength(0);
    expect(s.ab.rows).toHaveLength(0);
    expect(s.audit.record).not.toHaveBeenCalled();
  });
});
