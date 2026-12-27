import type { Request, Response } from 'express';
import { refuseCrossSiteChanges } from './cross-site';

const APP = 'https://till.example.com';

function send(method: string, site?: string, origin?: string) {
  const status = jest.fn().mockReturnThis();
  const next = jest.fn();
  refuseCrossSiteChanges([APP])(
    {
      method,
      headers: { 'sec-fetch-site': site, origin },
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

  it.each(['https://blog.example.com', 'null', undefined])(
    'refuses a change from %s on the same domain',
    (origin) => {
      const { status, next } = send('POST', 'same-site', origin);
      expect(status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['POST', 'same-origin', undefined],
    ['POST', 'same-site', APP],
    ['POST', undefined, undefined],
    ['GET', 'cross-site', undefined],
    ['GET', 'same-site', 'https://blog.example.com'],
  ])('allows %s with %s from %s', (method, site, origin) => {
    const { status, next } = send(method, site, origin);
    expect(next).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalled();
  });
});
