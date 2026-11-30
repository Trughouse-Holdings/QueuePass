import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

/** Spec 042 FR-004 (research R8): a Season's seat map over its events not cancelled. */
@Injectable()
export class SeasonMapService {
  constructor(private readonly prisma: PrismaService) {}
}