import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import type { VenueMap, VenueMapSection } from '@queuepass/shared';
import type { Response } from 'express';
import { AttemptLimit } from '../../attempt-limits/attempt-limit.decorator';
import { CurrentPrincipal, type Principal } from '../../auth/principal';
import { Roles } from '../../auth/roles.decorator';
import { PassHoldInputDto } from './dto/pass-hold-input.dto';
import { SeasonPassInputDto } from './dto/season-pass-input.dto';
import type { PassHoldResponse } from './pass-hold-state';
import { PassHoldsService } from './pass-holds.service';
import { PassPurchaseService, type SeasonPassResponse } from './pass-purchase.service';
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

  /** `getMyPassHold`: the caller's live pass hold, so its countdown survives a reload (FR-010). */
  @Get('pass-hold')
  @Roles('customer')
  mine(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<PassHoldResponse> {
    return this.holds.mine(principal, id);
  }

  /**
   * `holdSeasonSeat`: `201` for a new pass hold, `200` for the seat already held (a retry). One
   * hold attempt however many events (R5), limited before anything else.
   */
  @Post('pass-hold')
  @Roles('customer')
  @AttemptLimit('HOLD')
  @HttpCode(HttpStatus.CREATED)
  async hold(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PassHoldInputDto,
    @CurrentPrincipal() principal: Principal,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PassHoldResponse> {
    const { status, passHold } = await this.holds.hold(principal, id, dto);
    res.status(status);
    return passHold;
  }

  /** `releaseSeasonSeat`: never an attempt (FR-016); `204` also when nothing was held. */
  @Post('pass-hold/release')
  @Roles('customer')
  @HttpCode(HttpStatus.NO_CONTENT)
  release(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<void> {
    return this.holds.release(principal, id);
  }

  /**
   * `buySeasonPass`: `201` for a new pass, `200` for a repeat of a confirmed `requestId`. One buy
   * attempt however many events (R5), limited before anything else.
   */
  @Post('passes')
  @Roles('customer')
  @AttemptLimit('BUY')
  @HttpCode(HttpStatus.CREATED)
  async buy(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SeasonPassInputDto,
    @CurrentPrincipal() principal: Principal,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SeasonPassResponse> {
    const { status, pass } = await this.purchases.buy(principal, id, dto);
    res.status(status);
    return pass;
  }
}
