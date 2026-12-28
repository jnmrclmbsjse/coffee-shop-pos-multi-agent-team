import { statfs } from 'node:fs/promises';
import {
  Controller,
  Get,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from './prisma/prisma.service';

const DATABASE_TIMEOUT_MS = 3_000;
const LOW_DISK_FRACTION = 0.1;
const KEEP_ANSWER_MS = 5_000;

export interface Health {
  status: 'ok';
  /** True when the owner should read the log on the server. */
  attention: boolean;
}

@Controller()
export class AppController {
  private readonly logger = new Logger(AppController.name);
  private answer?: Promise<Health>;
  private askedAt = 0;
  private diskWasLow = false;

  constructor(private readonly prisma: PrismaService) {}

  /** Everyone who asks within five seconds shares one answer and one query. */
  @Get('health')
  health(): Promise<Health> {
    // Not Date.now(): that clock can be set back.
    const now = performance.now();
    if (!this.answer || now - this.askedAt >= KEEP_ANSWER_MS) {
      this.askedAt = now;
      this.answer = this.check();
    }
    return this.answer;
  }

  private async check(): Promise<Health> {
    await this.requireDatabase();
    return { status: 'ok', attention: await this.diskIsLow() };
  }

  private async requireDatabase(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('The database did not answer in time')),
            DATABASE_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error) {
      this.logger.error(`Health check failed: ${String(error)}`);
      throw new ServiceUnavailableException('The database is not available');
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * In a container this is the server's own disk, which also holds the
   * database. Low space is not a failure: a restart or a stopped deploy would
   * not free any. The details go to the log only.
   */
  private async diskIsLow(): Promise<boolean> {
    const { bavail, blocks } = await statfs('/');
    const low = bavail / blocks < LOW_DISK_FRACTION;
    if (low && !this.diskWasLow) {
      const free = Math.round((bavail / blocks) * 100);
      this.logger.warn(`The server's disk has only ${free}% free`);
    }
    this.diskWasLow = low;
    return low;
  }
}
