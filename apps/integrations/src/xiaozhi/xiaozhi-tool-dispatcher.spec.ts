/**
 * XiaozhiToolDispatcher — the connection keeps its owner as of connect time;
 * each tool call re-checks that the owner may still act and uses their
 * current role.
 */
const execute = jest.fn().mockResolvedValue({ success: true });

// Every tool the dispatcher loads, as a stub sharing one `execute`.
jest.mock(
  '@app/ai-tools',
  () =>
    new Proxy(
      {},
      {
        get: (_t, key) =>
          typeof key === 'string'
            ? { id: key, description: key, execute }
            : undefined,
      },
    ),
);
jest.mock('@mastra/core/request-context', () => ({
  RequestContext: jest.fn().mockImplementation(() => {
    const store = new Map<string, unknown>();
    return {
      set: (k: string, v: unknown) => store.set(k, v),
      get: (k: string) => store.get(k),
    };
  }),
}));

import { XiaozhiToolDispatcher } from './xiaozhi-tool-dispatcher';

const owner = {
  id: 'u1',
  role: 'MANAGER',
  organization_id: 'org1',
  timeZone: 'UTC',
} as any;

const call = {
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name: 'sendDeviceCommandTool', arguments: {} },
} as any;

function makeDispatcher(current: unknown) {
  const db = { user: { findUnique: jest.fn().mockResolvedValue(current) } };
  return new XiaozhiToolDispatcher(db as any, {} as any);
}

describe('XiaozhiToolDispatcher tools', () => {
  it('offers the rooms of the 3D layout with the home tools', () => {
    const dispatcher = makeDispatcher(null) as unknown as {
      tools: Map<string, unknown>;
    };
    expect([...dispatcher.tools.keys()]).toContain('roomsTool');
  });
});

describe('XiaozhiToolDispatcher owner check', () => {
  beforeEach(() => execute.mockClear());

  it('runs the tool with the owner current role', async () => {
    const dispatcher = makeDispatcher({
      is_active: true,
      role: 'USER',
      organization_id: 'org1',
      organization: { is_active: true },
    });
    const res = await dispatcher.handleToolsCall(call, owner);
    expect(res).not.toHaveProperty('error');
    const ctx = execute.mock.calls[0][1].requestContext;
    expect(ctx.get('userRole')).toBe('USER');
  });

  it.each([
    ['deleted', null],
    [
      'disabled',
      {
        is_active: false,
        role: 'MANAGER',
        organization_id: 'org1',
        organization: { is_active: true },
      },
    ],
    [
      'in an inactive organization',
      {
        is_active: true,
        role: 'MANAGER',
        organization_id: 'org1',
        organization: { is_active: false },
      },
    ],
  ])('refuses when the owner was %s', async (_, current) => {
    const dispatcher = makeDispatcher(current);
    const res = await dispatcher.handleToolsCall(call, owner);
    expect(res).toHaveProperty('error');
    expect(execute).not.toHaveBeenCalled();
  });

  it('answers with an error when the owner check fails', async () => {
    const db = {
      user: { findUnique: jest.fn().mockRejectedValue(new Error('db down')) },
    };
    const dispatcher = new XiaozhiToolDispatcher(db as any, {} as any);
    const res = await dispatcher.handleToolsCall(call, owner);
    expect(res).toHaveProperty('error');
    expect(execute).not.toHaveBeenCalled();
  });
});
