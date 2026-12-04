/**
 * Body size limits: the API keeps Express' 100 KB default everywhere except
 * the home layout routes (PUT /homes/:id/layout and POST
 * /homes/:id/layout/assistant, which carries the draft), up to 512 KB —
 * a layout document is capped at 256 KB by validateLayout, and JSON
 * whitespace or a client's pretty-printing must not push it over.
 */
import { Body, Controller, Module, Post, Put } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureBodyParsers } from './body-limits';

@Controller()
class EchoController {
  @Put('homes/:id/layout')
  layout(@Body() body: Record<string, unknown>) {
    return { keys: Object.keys(body ?? {}).length };
  }

  @Post('homes/:id/layout')
  layoutPost(@Body() body: Record<string, unknown>) {
    return { keys: Object.keys(body ?? {}).length };
  }

  @Post('homes/:id/layout/assistant')
  assistant(@Body() body: Record<string, unknown>) {
    return { keys: Object.keys(body ?? {}).length };
  }

  @Put('homes/:id/layout/assistant')
  assistantPut(@Body() body: Record<string, unknown>) {
    return { keys: Object.keys(body ?? {}).length };
  }

  @Put('homes/attributes/:id')
  attributes(@Body() body: Record<string, unknown>) {
    return { keys: Object.keys(body ?? {}).length };
  }

  @Post('form')
  form(@Body() body: Record<string, unknown>) {
    return body;
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

/** A JSON object of roughly `kb` kilobytes. */
const payload = (kb: number) => ({ blob: 'x'.repeat(kb * 1024) });

describe('configureBodyParsers', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [EchoModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureBodyParsers(app);
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts a 300 KB layout', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/homes/h1/layout')
      .send(payload(300))
      .expect(200, { keys: 1 });
  });

  it('refuses a layout over 512 KB (413)', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/homes/h1/layout')
      .send(payload(600))
      .expect(413);
  });

  it('keeps 100 KB on every other route (413)', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/homes/attributes/h1')
      .send(payload(300))
      .expect(413);
  });

  it('widens PUT only: any other method on the layout path keeps 100 KB', async () => {
    // Bodies are parsed before auth: a bigger limit must not be reachable
    // with a method no handler takes (security review, 2026-12-04).
    await request(app.getHttpServer())
      .post('/api/v1/homes/h1/layout')
      .send(payload(300))
      .expect(413);
  });

  it('takes a draft and a photo (up to 2 MB) on POST to the design assistant', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/homes/h1/layout/assistant')
      .send(payload(1500))
      .expect(201, { keys: 1 });
    await request(app.getHttpServer())
      .post('/api/v1/homes/h1/layout/assistant')
      .send(payload(2100))
      .expect(413);
  });

  it('widens the assistant route for POST only', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/homes/h1/layout/assistant')
      .send(payload(300))
      .expect(413);
  });

  it('does not widen look-alike paths', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/homes/h1/layout/extra')
      .send(payload(300))
      .expect(413);
  });

  it('still parses small JSON bodies everywhere', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/homes/attributes/h1')
      .send(payload(50))
      .expect(200, { keys: 1 });
    await request(app.getHttpServer())
      .put('/api/v1/homes/h1/layout')
      .send(payload(50))
      .expect(200, { keys: 1 });
  });

  it('still parses urlencoded forms (extended)', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/form')
      .type('form')
      .send('a[b]=1')
      .expect(201, { a: { b: '1' } });
  });
});
