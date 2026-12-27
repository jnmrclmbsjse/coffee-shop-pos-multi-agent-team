import type { Request, Response } from 'express';
import { refuseCrossSiteChanges } from './cross-site';

function send(method: string, site?: string) {
  const status = jest.fn().mockReturnThis();
  const next = jest.fn();
  refuseCrossSiteChanges(
    {
      method,
      headers: site === undefined ? {} : { 'sec-fetch-site': site },
    } as unknown as Request,
    { status, json: jest.fn() } as unknown as Response,
    next,
  );
  return { status, next };
}

describe('refuseCrossSiteChanges', () => {
  it.each(['POST', 'PATCH', 'PUT', 'DELETE'])(
    'refuses a %s that another site started',
    (method) => {
      const { status, next } = send(method, 'cross-site');
      expect(status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['POST', 'same-origin'],
    ['POST', 'same-site'],
    ['POST', undefined],
    ['GET', 'cross-site'],
  ])('allows %s with %s', (method, site) => {
    const { status, next } = send(method, site);
    expect(next).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalled();
  });
});
