import { Controller } from '@nestjs/common';
import { PassHoldsService } from './pass-holds.service';
import { PassPurchaseService } from './pass-purchase.service';
import { SeasonMapService } from './season-map.service';

/**
 * Spec 042 (research R1): the Season operations feature 041 declared `x-planned: '042'`, under
 * `seasons/:id`. Each handler becomes a route in the commit that serves it and removes its marker.
 */
@Controller('seasons/:id')
export class PassesController {
  constructor(
    private readonly maps: SeasonMapService,
    private readonly holds: PassHoldsService,
    private readonly purchases: PassPurchaseService,
  ) {}
}