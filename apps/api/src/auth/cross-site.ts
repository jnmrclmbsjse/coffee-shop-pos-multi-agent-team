import type { NextFunction, Request, Response } from 'express';

const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses a change that another website started in a signed-in browser. The
 * browser sets this header itself and a page cannot alter it. Older browsers
 * leave it out and still have the SameSite cookie.
 */
export function refuseCrossSiteChanges(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  if (
    !READ_ONLY_METHODS.has(request.method) &&
    request.headers['sec-fetch-site'] === 'cross-site'
  ) {
    response.status(403).json({
      statusCode: 403,
      message: 'This request must come from the UCM Coffee Studio app.',
      error: 'Forbidden',
    });
    return;
  }
  next();
}
