import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';

/** Express' default, kept for every route but the ones below. */
export const DEFAULT_BODY_LIMIT = '100kb';
/**
 * Home layouts (PUT /homes/:id/layout): validateLayout caps the document at
 * 256 KB; this leaves room for whitespace without widening any other route.
 */
export const LAYOUT_BODY_LIMIT = '512kb';
/**
 * The design assistant (POST /homes/:id/layout/assistant) carries the draft
 * (≤ 256 KB) and may carry a photo of a plan (≤ 1 MB of base64).
 */
export const ASSISTANT_BODY_LIMIT = '2mb';
const LAYOUT_ROUTE = /^\/api\/v1\/homes\/[^/]+\/layout\/?$/;
const ASSISTANT_ROUTE = /^\/api\/v1\/homes\/[^/]+\/layout\/assistant\/?$/;

/**
 * The API's body parsers, replacing Nest's defaults (create the app with
 * `bodyParser: false`): JSON and urlencoded (extended) at 100 KB, except
 * PUT on the layout route (JSON up to 512 KB) and POST on the assistant's
 * (up to 2 MB). The first parser to read a body wins; the global one then
 * skips the already-read request.
 */
export function configureBodyParsers(app: NestExpressApplication): void {
  const layoutJson = express.json({ limit: LAYOUT_BODY_LIMIT });
  const assistantJson = express.json({ limit: ASSISTANT_BODY_LIMIT });
  app.use((req: Request, res: Response, next: NextFunction) => {
    // One method per route: bodies are parsed before auth, so nothing else
    // gets more.
    if (req.method === 'PUT' && LAYOUT_ROUTE.test(req.path))
      return layoutJson(req, res, next);
    if (req.method === 'POST' && ASSISTANT_ROUTE.test(req.path))
      return assistantJson(req, res, next);
    next();
  });
  app.use(express.json({ limit: DEFAULT_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: DEFAULT_BODY_LIMIT }));
}
