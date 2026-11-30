import { Controller, Get } from '@nestjs/common';
import { CurrentPrincipal, type Principal } from '../../auth/principal';
import { Roles } from '../../auth/roles.decorator';
import { PassPurchaseService, type SeasonPassResponse } from './pass-purchase.service';

/**
 * Spec 042 FR-017: `listMyPasses`. The customer is the token's subject; nothing in a request can
 * name another. Never an attempt (FR-016).
 */
@Controller('me/passes')
export class MyPassesController {
  constructor(private readonly purchases: PassPurchaseService) {}

  @Get()
  @Roles('customer')
  mine(@CurrentPrincipal() principal: Principal): Promise<SeasonPassResponse[]> {
    return this.purchases.mine(principal);
  }
}
