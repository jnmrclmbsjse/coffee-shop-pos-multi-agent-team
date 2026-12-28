import { Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
class ScheduleShiftDto {
  @IsUUID('4') staffMemberId!: string;
  @IsInt() @Min(0) @Max(1439) startMinute!: number;
  @IsInt() @Min(1) @Max(1440) endMinute!: number;
}
class ScheduleDayDto {
  @IsString() date!: string;
  @IsOptional() @IsString() @MaxLength(200) eventNote!: string | null;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleShiftDto)
  shifts!: ScheduleShiftDto[];
}
class RemovedShiftDto {
  @IsString() date!: string;
  @IsUUID('4') staffMemberId!: string;
}
export class SaveScheduleWeekDto {
  @IsOptional() @IsString() version?: string | null;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleDayDto)
  days!: ScheduleDayDto[];
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RemovedShiftDto)
  removedShifts?: RemovedShiftDto[];
}
