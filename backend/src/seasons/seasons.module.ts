import { Module } from '@nestjs/common';
import { SeatingModule } from '../seating/seating.module';
import { MyPassesController } from './passes/my-passes.controller';
import { PassHoldsService } from './passes/pass-holds.service';
import { PassPurchaseService } from './passes/pass-purchase.service';
import { PassesController } from './passes/passes.controller';
import { SeasonMapService } from './passes/season-map.service';
import { SeasonsController } from './seasons.controller';
import { SeasonsService } from './seasons.service';

/**
 * Spec 041: the Season resource (research R3). Cancelling publishes freed seats (R10). Spec 042
 * (research R1): the customer side, in `passes/`: the Season map, the pass hold and the purchase.
 */
@Module({
  imports: [SeatingModule],
  controllers: [SeasonsController, PassesController, MyPassesController],
  providers: [SeasonsService, SeasonMapService, PassHoldsService, PassPurchaseService],
  exports: [SeasonsService],
})
export class SeasonsModule {}
