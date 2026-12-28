import { statfs } from 'node:fs/promises';
import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppController } from './app.controller';
import { PrismaService } from './prisma/prisma.service';

jest.mock('node:fs/promises', () => ({ statfs: jest.fn() }));

describe('GET /health', () => {
  let app: INestApplication;
  const queryRaw = jest.fn();

  beforeEach(async () => {
    queryRaw.mockReset().mockResolvedValue([{ '?column?': 1 }]);
    jest.mocked(statfs).mockResolvedValue({ bavail: 50, blocks: 100 } as never);
    const moduleRef = await Test.createTestingModule({
      controllers: [AppController],
      providers: [{ provide: PrismaService, useValue: { $queryRaw: queryRaw } }],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    return app.close();
  });

  async function health() {
    const response = await fetch(`${await app.getUrl()}/health`);
    return { code: response.status, body: await response.json() };
  }

  it('is healthy when the database answers and the disk has room', async () => {
    expect(await health()).toEqual({
      code: 200,
      body: { status: 'ok', attention: false },
    });
  });

  it('is unavailable when the database refuses the query', async () => {
    queryRaw.mockRejectedValue(new Error('connection refused at db:5432'));

    const { code, body } = await health();

    expect(code).toBe(503);
    expect(JSON.stringify(body)).not.toContain('db:5432');
  });

  it('is unavailable when the database does not answer', async () => {
    queryRaw.mockReturnValue(new Promise(() => {}));

    expect((await health()).code).toBe(503);
  });

  it('asks the database once for everyone within five seconds', async () => {
    const clock = jest.spyOn(performance, 'now').mockReturnValue(1_000_000);

    await Promise.all([health(), health(), health()]);
    clock.mockReturnValue(1_004_999);
    await health();
    expect(queryRaw).toHaveBeenCalledTimes(1);

    clock.mockReturnValue(1_005_000);
    queryRaw.mockRejectedValue(new Error('gone'));
    expect((await health()).code).toBe(503);
    expect((await health()).code).toBe(503);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it('stays available and logs a disk that is nearly full', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
    jest.mocked(statfs).mockResolvedValue({ bavail: 9, blocks: 100 } as never);

    expect(await health()).toEqual({
      code: 200,
      body: { status: 'ok', attention: true },
    });
    expect(warn).toHaveBeenCalledWith("The server's disk has only 9% free");
  });
});
