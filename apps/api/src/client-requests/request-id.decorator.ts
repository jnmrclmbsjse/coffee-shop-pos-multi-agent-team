import { applyDecorators } from '@nestjs/common';
import { IsOptional, IsUUID } from 'class-validator';

/** Optional, so a page that was open before a release can still save. */
export function OptionalRequestId(): PropertyDecorator {
  return applyDecorators(IsOptional(), IsUUID());
}
