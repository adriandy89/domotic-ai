import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';

/** Express' default, kept for every route but the ones below. */
export const DEFAULT_BODY_LIMIT = '100kb';
/**
 * Home layouts (PUT /homes/:id/layout) and the design assistant, which
 * carries the draft (POST /homes/:id/layout/assistant): validateLayout caps
 * the document at 256 KB; this leaves room for whitespace and the message
 * without widening any other route.
 */
export const LAYOUT_BODY_LIMIT = '512kb';
const LAYOUT_ROUTE = /^\/api\/v1\/homes\/[^/]+\/layout\/?$/;
const ASSISTANT_ROUTE = /^\/api\/v1\/homes\/[^/]+\/layout\/assistant\/?$/;

/**
 * The API's body parsers, replacing Nest's defaults (create the app with
 * `bodyParser: false`): JSON and urlencoded (extended) at 100 KB, except
 * PUT on the layout route and POST on the assistant's, whose JSON may be up
 * to 512 KB. The first parser to read a
 * body wins; the global one then skips the already-read request.
 */
export function configureBodyParsers(app: NestExpressApplication): void {
  const layoutJson = express.json({ limit: LAYOUT_BODY_LIMIT });
  app.use((req: Request, res: Response, next: NextFunction) => {
    // One method per route: bodies are parsed before auth, so nothing else
    // gets more.
    if (req.method === 'PUT' && LAYOUT_ROUTE.test(req.path))
      return layoutJson(req, res, next);
    if (req.method === 'POST' && ASSISTANT_ROUTE.test(req.path))
      return layoutJson(req, res, next);
    next();
  });
  app.use(express.json({ limit: DEFAULT_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: DEFAULT_BODY_LIMIT }));
}
