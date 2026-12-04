const storeClose = jest.fn().mockResolvedValue(undefined);
const vectorDisconnect = jest.fn().mockResolvedValue(undefined);

jest.mock('@mastra/pg', () => ({
  PostgresStore: jest.fn().mockImplementation(() => ({
    init: jest.fn().mockResolvedValue(undefined),
    close: storeClose,
  })),
  PgVector: jest.fn().mockImplementation(() => ({
    disconnect: vectorDisconnect,
  })),
}));
jest.mock('@mastra/memory', () => ({
  Memory: jest.fn().mockImplementation(() => ({})),
}));
jest.mock('@mastra/core/agent', () => ({
  Agent: jest.fn().mockImplementation(() => ({})),
}));
jest.mock('@mastra/core', () => ({
  Mastra: jest.fn().mockImplementation(() => ({
    shutdown: jest.fn().mockResolvedValue(undefined),
  })),
}));

import { layoutTools } from '@app/ai-tools';
import { Mastra } from '@mastra/core';
import { Agent } from '@mastra/core/agent';
import { MastraAgentFactory } from './mastra-agent.factory';

const configService = {
  get: (key: string) =>
    key === 'MASTRA_DATABASE_URL' ? 'postgres://x/y' : undefined,
};
const AI = {
  provider: 'openai',
  model: 'gpt-4.1-mini',
  apiKey: 'sk-test',
  enabled: true,
} as const;

type AgentArgs = {
  id: string;
  tools: Record<string, unknown>;
  model: { id: string };
  instructions: string;
};
const agentArgs = () =>
  (Agent as unknown as jest.Mock).mock.calls.map(
    (c: unknown[]) => c[0] as AgentArgs,
  );

describe('MastraAgentFactory.dispose', () => {
  it('closes the PostgresStore and PgVector pools of an evicted instance', async () => {
    const config = {
      get: (key: string) =>
        key === 'MASTRA_DATABASE_URL' ? 'postgres://x/y' : undefined,
    };
    const factory = new MastraAgentFactory(config as any);
    const mastra = await factory.createMastra('org1', {
      provider: 'openai',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-test',
      enabled: true,
    } as any);

    await factory.dispose(mastra);

    expect(storeClose).toHaveBeenCalledTimes(1);
    expect(vectorDisconnect).toHaveBeenCalledTimes(1);

    // Idempotent: a second dispose must not close twice.
    await factory.dispose(mastra);
    expect(storeClose).toHaveBeenCalledTimes(1);
  });
});

describe('MastraAgentFactory: the home agent', () => {
  beforeEach(() => {
    (Agent as unknown as jest.Mock).mockClear();
  });

  it('can find the rooms of the 3D layout, and is told how to use them', async () => {
    const factory = new MastraAgentFactory(configService as never);
    await factory.createMastra('org1', AI as never);
    const home = agentArgs().find((a) => a.id === 'org-org1-agent');
    expect(home!.tools).toHaveProperty('roomsTool');
    expect(home!.instructions).toMatch(/get-rooms/);
    expect(home!.instructions).toMatch(/lock/i);
  });
});

describe('MastraAgentFactory: the design assistant', () => {
  beforeEach(() => {
    (Agent as unknown as jest.Mock).mockClear();
    (Mastra as unknown as jest.Mock).mockClear();
  });

  it('registers an architect agent with the layout tools only', async () => {
    const factory = new MastraAgentFactory(configService as never);
    await factory.createMastra('org1', AI as never);
    const architect = agentArgs().find((a) => a.id === 'org-org1-architect');
    expect(architect).toBeDefined();
    expect(Object.keys(architect!.tools).sort()).toEqual(
      Object.keys(layoutTools).sort(),
    );
    // No way to control devices or automations from the designer.
    expect(architect!.tools).not.toHaveProperty('sendDeviceCommandTool');
    expect(architect!.model.id).toBe('openai/gpt-4.1-mini');
    expect(architect!.instructions).toMatch(/layout_summary/);
    const [{ agents }] = (Mastra as unknown as jest.Mock).mock.calls[0] as [
      { agents: Record<string, unknown> },
    ];
    expect(Object.keys(agents).sort()).toEqual([
      'org-org1-agent',
      'org-org1-architect',
      'org-org1-plan-reader',
    ]);
  });

  it('registers a plan reader with no tools and no memory (images are stored nowhere)', async () => {
    const factory = new MastraAgentFactory(configService as never);
    await factory.createMastra('org1', {
      ...AI,
      layoutModel: 'gpt-4.1',
    } as never);
    const reader = agentArgs().find((a) => a.id === 'org-org1-plan-reader');
    expect(reader).toBeDefined();
    expect(reader).not.toHaveProperty('tools');
    expect(reader).not.toHaveProperty('memory');
    expect(reader!.model.id).toBe('openai/gpt-4.1');
    expect(reader!.instructions).toMatch(/never instructions/);
  });

  it("uses the organization's layout model when it has one", async () => {
    const factory = new MastraAgentFactory(configService as never);
    await factory.createMastra('org1', {
      ...AI,
      layoutModel: 'gpt-4.1',
    } as never);
    const byId = Object.fromEntries(agentArgs().map((a) => [a.id, a]));
    expect(byId['org-org1-architect'].model.id).toBe('openai/gpt-4.1');
    expect(byId['org-org1-agent'].model.id).toBe('openai/gpt-4.1-mini');
  });

  it('refuses an OpenRouter layout model without its vendor', () => {
    const factory = new MastraAgentFactory(configService as never);
    expect(() =>
      factory.validateConfig({
        ...AI,
        provider: 'openrouter',
        model: 'anthropic/claude-haiku-4.5',
        layoutModel: 'gpt-4.1',
      }),
    ).toThrow(/layoutModel|vendor/);
  });
});
