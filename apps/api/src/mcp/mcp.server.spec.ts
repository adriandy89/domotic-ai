/**
 * The MCP surface: the shared home tools, and only those (never the 3D
 * design assistant's layout tools).
 */
const MCPServer = jest.fn();
jest.mock('@mastra/mcp', () => ({ MCPServer }));
jest.mock('@mastra/core/tools', () => ({
  createTool: (t: { id: string }) => t,
}));
jest.mock('@mastra/core/request-context', () => ({
  RequestContext: jest.fn(),
}));
jest.mock(
  '@app/ai-tools',
  () =>
    new Proxy(
      {},
      {
        get: (_t, key) =>
          key === '__esModule'
            ? true
            : typeof key === 'string' && key.endsWith('Tool')
              ? { id: key, description: key, execute: jest.fn() }
              : undefined,
      },
    ),
);

import { buildMcpServer } from './mcp.server';

describe('buildMcpServer', () => {
  it('serves the rooms of the 3D layout with the home tools', () => {
    buildMcpServer({ db: {} as never, nats: {} as never });
    const [{ tools }] = MCPServer.mock.calls[0] as [
      { tools: Record<string, unknown> },
    ];
    expect(Object.keys(tools)).toContain('roomsTool');
    expect(Object.keys(tools)).toContain('bulkSendDeviceCommandTool');
    expect(Object.keys(tools).some((k) => k.startsWith('layout'))).toBe(false);
  });
});
