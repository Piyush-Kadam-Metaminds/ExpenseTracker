import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Roles } from '../common/decorators';
import { FILERS } from '../common/roles';
import { MAX_RECEIPT_BYTES, ReceiptsService } from './receipts.service';

@Controller()
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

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
