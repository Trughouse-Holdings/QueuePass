import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SeatEventsService } from '../../seating/seat-events.service';

/** Spec 042 FR-006 to FR-010 (research R2–R6): holding one seat at every event of a Season. */
@Injectable()
export class PassHoldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seatEvents: SeatEventsService,
  ) {}
}
