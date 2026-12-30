import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  LineDiscountKind,
  LinePreference,
  PaymentMethod,
  ServiceType,
} from '@prisma/client';
import {
  MAX_LINE_QUANTITY,
  MAX_ORDER_PAYMENT_CENTS,
  SHOT_CHANGES,
} from '@coffee-shop/shared';
import { OptionalRequestId } from '../client-requests/request-id.decorator';
import { AtMost, OptionalNotNull } from '../request-fields';

const nullableTrimmedString = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
};

export class OrderLineInputDto {
  @OptionalRequestId()
  requestId?: string;

  @IsUUID()
  productVariantId!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @AtMost(MAX_LINE_QUANTITY)
  quantity = 1;

  @IsOptional()
  @IsEnum(LineDiscountKind)
  discountKind: LineDiscountKind = LineDiscountKind.NONE;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(LinePreference, { each: true })
  preferences: LinePreference[] = [];

  @IsOptional()
  @Transform(nullableTrimmedString)
  @IsString()
  @MaxLength(255)
  preferenceNote?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  freeUpsizeCount = 0;
}

export class CreateOrderDto extends OrderLineInputDto {
  @IsUUID()
  clientGeneratedId!: string;

  @IsString()
  @IsNotEmpty()
  deviceId!: string;

  @IsOptional()
  @Transform(nullableTrimmedString)
  @IsString()
  @MaxLength(255)
  customerName?: string | null;

  @IsOptional()
  @IsEnum(ServiceType)
  serviceType: ServiceType = ServiceType.DINE_IN;
}

export class AddOrderLineDto extends OrderLineInputDto {}

export class OrderLineStepDto {
  @OptionalRequestId()
  requestId?: string;
}

export class UpdateOrderDto {
  @IsOptional()
  @Transform(nullableTrimmedString)
  @IsString()
  @MaxLength(255)
  customerName?: string | null;

  @OptionalNotNull()
  @IsEnum(ServiceType)
  serviceType?: ServiceType;
}

export class UpdateOrderLineDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @AtMost(MAX_LINE_QUANTITY)
  quantity?: number;

  @OptionalNotNull()
  @IsEnum(LineDiscountKind)
  discountKind?: LineDiscountKind;

  @OptionalNotNull()
  @IsArray()
  @ArrayUnique()
  @IsEnum(LinePreference, { each: true })
  preferences?: LinePreference[];

  @IsOptional()
  @Transform(nullableTrimmedString)
  @IsString()
  @MaxLength(255)
  preferenceNote?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  freeUpsizeCount?: number;

  @OptionalNotNull()
  @IsIn(SHOT_CHANGES, { message: 'Choose 1 less, normal, 1 extra or 2 extra shots.' })
  shotChange?: number;
}

export class PaymentDto {
  @IsEnum(PaymentMethod)
  method!: PaymentMethod;

  @IsInt()
  @Min(0)
  @AtMost(MAX_ORDER_PAYMENT_CENTS)
  amountCents!: number;
}

export class CompleteOrderDto {
  @IsOptional()
  @IsUUID()
  completionId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PaymentDto)
  payments!: PaymentDto[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @AtMost(MAX_ORDER_PAYMENT_CENTS)
  cashReceivedCents?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @AtMost(MAX_ORDER_PAYMENT_CENTS)
  cashTipCents = 0;

  @IsOptional()
  @IsInt()
  @Min(0)
  @AtMost(MAX_ORDER_PAYMENT_CENTS)
  changeOwedCents = 0;
}

export class VoidOrderDto {
  @IsUUID()
  clientGeneratedId!: string;

  @IsString()
  @IsNotEmpty()
  deviceId!: string;

  @Transform(nullableTrimmedString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  voidReason!: string;
}
