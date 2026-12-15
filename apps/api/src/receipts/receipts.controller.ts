import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { FILERS } from '../common/roles';
import { ReceiptReaderService } from './receipt-reader.service';
import { MAX_RECEIPT_BYTES, ReceiptsService } from './receipts.service';

@Controller()
export class ReceiptsController {
  constructor(
    private readonly receipts: ReceiptsService,
    private readonly reader: ReceiptReaderService,
  ) {}

  /** Whether the claim form can offer to read a receipt. */
  @Get('receipts/reading')
  reading() {
    return { enabled: this.reader.enabled };
  }

  /** How many receipts the company had read in a month (YYYY-MM, this one when left out). */
  @Get('receipts/reading/use')
  @Roles(Role.ADMIN)
  readingUse(@CurrentUser() actor: AuthUser, @Query('month') month?: string) {
    return this.reader.use(actor.tenantId, typeof month === 'string' ? month : undefined);
  }

  /** Reads a receipt to fill in a claim. Nothing is kept. */
  @Post('receipts/read')
  @Roles(...FILERS)
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_RECEIPT_BYTES, files: 1, fields: 5 } }),
  )
  read(@CurrentUser() actor: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.reader.read(actor, file);
  }

  @Post('expenses/:id/receipts')
  @Roles(...FILERS)
  @UseInterceptors(
    FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_RECEIPT_BYTES, files: 1, fields: 5 } }),
  )
  upload(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) expenseId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.receipts.add(actor, expenseId, file);
  }

  @Get('receipts/:id/file')
  async download(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { receipt, stream } = await this.receipts.open(actor, id);
    res.set({
      'Content-Type': receipt.mimeType,
      'Content-Length': String(receipt.sizeBytes),
      'Content-Disposition': `inline; filename="receipt"; filename*=UTF-8''${encodeURIComponent(receipt.fileName)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'Cache-Control': 'private, no-store',
    });
    return new StreamableFile(stream);
  }

  @Delete('receipts/:id')
  @Roles(...FILERS)
  @HttpCode(204)
  async remove(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.receipts.remove(actor, id);
  }
}
