import { IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';

/**
 * Spec 042 FR-011, FR-013. Mirrors `SeasonPassInput` in contracts/openapi.yaml. `holderName` has
 * `OrderInput.holderName`'s bounds (contract 2.2.1): only a request-size bound here, so a missing,
 * empty or long name reaches the service and is refused `400 HOLDER_NAME_INVALID`, never a generic
 * `VALIDATION_FAILED` (spec 017 FR-002). No other field (the global pipe forbids unknown ones).
 */
export class SeasonPassInputDto {
  @IsOptional()
  @IsString({ message: 'holderName must be a string' })
  @MaxLength(400, { message: 'holderName must be at most 400 characters as sent' })
  holderName?: string;

  /** General admission only: the priced ticket type name to buy (research R10). */
  @IsOptional()
  @IsString({ message: 'tierName must be a string' })
  @Length(1, 100, { message: 'tierName must be 1 to 100 characters' })
  tierName?: string;

  /** Spec 006 FR-005: one random id per confirmation; repeating it returns the same pass. */
  @IsOptional()
  @IsUUID('all', { message: 'requestId must be a UUID' })
  requestId?: string;
}
