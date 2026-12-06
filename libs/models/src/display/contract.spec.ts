import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  displayCommandRequestSchema,
  displayCommandResponseSchema,
  displaySnapshotSchema,
  displayStreamEventSchema,
  edgeDisplayCommandUploadSchema,
} from './contract';

const fixture = (name: string): any =>
  JSON.parse(
    readFileSync(
      join(__dirname, '../../../display-contract/fixtures', name),
      'utf8',
    ),
  );

describe('display contract v1', () => {
  it('parses the snapshot fixture', () => {
    const snapshot = fixture('snapshot.v1.json');
    expect(displaySnapshotSchema.parse(snapshot)).toEqual(snapshot);
  });

  it('parses every stream event fixture', () => {
    for (const event of fixture('stream-events.v1.json'))
      expect(displayStreamEventSchema.parse(event)).toEqual(event);
  });

  it('parses the command fixtures', () => {
    const { request, responses, edgeUpload } = fixture('command.v1.json');
    expect(displayCommandRequestSchema.parse(request)).toEqual(request);
    for (const r of responses)
      expect(displayCommandResponseSchema.parse(r)).toEqual(r);
    expect(edgeDisplayCommandUploadSchema.parse(edgeUpload)).toEqual(
      edgeUpload,
    );
  });

  it('tolerates fields it does not know', () => {
    const snapshot = fixture('snapshot.v1.json');
    const parsed = displaySnapshotSchema.safeParse({
      ...snapshot,
      hub: { host: '192.168.1.47' },
      home: { ...snapshot.home, futureField: 1 },
    });
    expect(parsed.success).toBe(true);
  });

  it('refuses a wrong type', () => {
    const snapshot = fixture('snapshot.v1.json');
    expect(
      displaySnapshotSchema.safeParse({
        ...snapshot,
        devices: [{ ...snapshot.devices[0], online: 'yes' }],
      }).success,
    ).toBe(false);
    expect(
      displaySnapshotSchema.safeParse({ ...snapshot, contract: 2 }).success,
    ).toBe(false);
  });

  it("carries a light's colour swatches, as #rrggbb only", () => {
    const snapshot = displaySnapshotSchema.parse(fixture('snapshot.v1.json'));
    const light = snapshot.devices.find((d) =>
      d.controls.some((c) => c.type === 'color'),
    );
    expect(light).toBeDefined();
    const withPresets = (presets: unknown) => ({
      ...snapshot,
      devices: [
        {
          ...light,
          controls: [{ property: 'color', type: 'color', presets }],
        },
      ],
    });
    expect(
      displaySnapshotSchema.safeParse(withPresets(['#FF0018', '#ffffff']))
        .success,
    ).toBe(true);
    for (const bad of [[], ['red'], ['#FFF'], Array(13).fill('#FFFFFF')])
      expect(displaySnapshotSchema.safeParse(withPresets(bad)).success).toBe(
        false,
      );
  });

  it('refuses a command that is empty, too big or without a uuid', () => {
    const ok = {
      requestId: '0d5f3f8e-2c7b-4f0e-9a51-7c3e2b1d4a60',
      deviceId: '6f1d3c2a-0b7e-4c1a-9d55-2b8f0e6a1c01',
      command: { state: 'ON' },
    };
    expect(displayCommandRequestSchema.safeParse(ok).success).toBe(true);
    expect(
      displayCommandRequestSchema.safeParse({ ...ok, command: {} }).success,
    ).toBe(false);
    const big = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [`k${i}`, 1]),
    );
    expect(
      displayCommandRequestSchema.safeParse({ ...ok, command: big }).success,
    ).toBe(false);
    expect(
      displayCommandRequestSchema.safeParse({ ...ok, requestId: 'x' }).success,
    ).toBe(false);
  });

  it('refuses an edge upload over the batch limit', () => {
    const { edgeUpload } = fixture('command.v1.json');
    const items = Array.from({ length: 101 }, () => edgeUpload.items[0]);
    expect(edgeDisplayCommandUploadSchema.safeParse({ items }).success).toBe(
      false,
    );
  });
});
