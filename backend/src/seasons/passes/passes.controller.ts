import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import type { VenueMap, VenueMapSection } from '@queuepass/shared';
import { CurrentPrincipal, type Principal } from '../../auth/principal';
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

  /** `getSeasonVenueMap`: any signed-in caller (research R8). */
  @Get('venue-map')
  map(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() caller: Principal,
  ): Promise<VenueMap> {
    return this.maps.map(id, caller);
  }

  /** `getSeasonVenueMapSection`: any signed-in caller (research R8). */
  @Get('venue-map/sections/:sectionId')
  section(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @CurrentPrincipal() caller: Principal,
  ): Promise<VenueMapSection> {
    return this.maps.section(id, sectionId, caller);
  }
}
