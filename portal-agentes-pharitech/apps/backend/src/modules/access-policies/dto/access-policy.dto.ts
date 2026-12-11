import { IsDateString, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export class CreateAccessPolicyDto {
  @IsUUID('4')
  agentId!: string;

  @IsIn(['ALLOW', 'DENY'])
  effect!: 'ALLOW' | 'DENY';

  @IsIn(['COMPANY', 'USER'])
  subjectType!: 'COMPANY' | 'USER';

  @ValidateIf((o) => o.subjectType === 'COMPANY') @IsUUID('4')
  companyId?: string;

  @ValidateIf((o) => o.subjectType === 'USER') @IsUUID('4')
  userId?: string;

  @IsOptional() @IsDateString()
  validUntil?: string;

  @IsString() @IsNotEmpty() @MaxLength(300)
  reason!: string;
}
