import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { refuseCrossSiteChanges } from './auth/cross-site';

export function configureApp(app: NestExpressApplication): void {
  // Requests pass CloudFront and then nginx, and each adds the address it saw.
  // Skipping both leaves the visitor's own address, which sign-in limits use.
  app.set('trust proxy', 2);
  app.use(helmet());
  app.use(refuseCrossSiteChanges);

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  const allowedOrigins = (process.env.WEB_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });
}
