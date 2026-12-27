import type { NextFunction, Request, Response } from 'express';

const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses a change that another website started in a signed-in browser. The
 * browser sets these headers itself and a page cannot alter them. Older
 * browsers leave them out and still have the SameSite cookie.
 *
 * "same-site" covers every subdomain of our domain and, in development, the web
 * app on its own port, so there the origin must be one of ours.
 */
export function refuseCrossSiteChanges(allowedOrigins: string[]) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const site = request.headers['sec-fetch-site'];
    const isForeign =
      site === 'cross-site' ||
      (site === 'same-site' &&
        !allowedOrigins.includes(request.headers.origin ?? ''));

    if (!READ_ONLY_METHODS.has(request.method) && isForeign) {
      response.status(403).json({
        statusCode: 403,
        message: 'This request must come from the UCM Coffee Studio app.',
        error: 'Forbidden',
      });
      return;
    }
    next();
  };
}
