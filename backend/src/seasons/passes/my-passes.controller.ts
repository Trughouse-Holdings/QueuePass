import { Controller } from '@nestjs/common';
import { PassPurchaseService } from './pass-purchase.service';

/**
 * Spec 042 FR-017: `listMyPasses`. The customer is the token's subject; nothing in a request can
 * name another.
 */
@Controller('me/passes')
export class MyPassesController {
  constructor(private readonly purchases: PassPurchaseService) {}
}
