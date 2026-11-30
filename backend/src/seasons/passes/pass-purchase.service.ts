import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SeatEventsService } from '../../seating/seat-events.service';

/** Spec 042 FR-011 to FR-017 (research R2, R6, R10, R12): buying a pass, and the caller's passes. */
@Injectable()
export class PassPurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seatEvents: SeatEventsService,
  ) {}
}
