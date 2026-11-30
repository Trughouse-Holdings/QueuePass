import { Type } from 'class-transformer';
import { IsDefined, ValidateNested } from 'class-validator';
import { SeatChoiceDto } from '../../../orders/dto/create-order.dto';

/**
 * Spec 042 FR-006. Mirrors `PassHoldInput` in contracts/openapi.yaml: the one seat to hold at every
 * event of the Season. No other field (the global pipe forbids unknown ones).
 */
export class PassHoldInputDto {
  @IsDefined({ message: 'seat is required' })
  @ValidateNested()
  @Type(() => SeatChoiceDto)
  seat!: SeatChoiceDto;
}
