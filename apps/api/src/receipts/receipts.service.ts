import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ExpenseAction } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { sha256Hex } from '../common/security';
import { ExpensesService } from '../expenses/expenses.service';
import { PrismaService } from '../prisma/prisma.service';
import { cleanFileName, sniffReceiptType } from './file-type';
import { StorageService } from './storage.service';

export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const MAX_RECEIPTS_PER_EXPENSE = 10;

@Injectable()
export class ReceiptsService {
  private readonly logger = new Logger(ReceiptsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly expenses: ExpensesService,
    private readonly storage: StorageService,
  ) {}

  async add(actor: AuthUser, expenseId: string, file: Express.Multer.File | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Attach a file in the "file" field');
    const mime = sniffReceiptType(file.buffer);
    if (!mime) throw new BadRequestException('Receipts must be JPG, PNG, HEIC or PDF files');

    const expense = await this.expenses.ownedEditable(actor, expenseId);
    const count = await this.prisma.receipt.count({ where: { expenseId, tenantId: actor.tenantId } });
    if (count >= MAX_RECEIPTS_PER_EXPENSE) {
      throw new BadRequestException(`An expense can have at most ${MAX_RECEIPTS_PER_EXPENSE} receipts`);
    }

    const key = await this.storage.save(actor.tenantId, file.buffer);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const receipt = await tx.receipt.create({
          data: {
            tenantId: actor.tenantId,
            expenseId,
            fileName: cleanFileName(file.originalname, mime),
            mimeType: mime,
            sizeBytes: file.size,
            sha256: sha256Hex(file.buffer),
            storageKey: key,
          },
          select: { id: true, fileName: true, mimeType: true, sizeBytes: true, sha256: true, createdAt: true },
        });
        await this.expenses.log(tx, actor, expenseId, ExpenseAction.RECEIPT_ADDED, expense.status, expense.status, receipt.fileName);
        return receipt;
      });
    } catch (e) {
      await this.storage.remove(key);
      throw e;
    }
  }

  async open(actor: AuthUser, receiptId: string) {
    const receipt = await this.prisma.receipt.findFirst({ where: { id: receiptId, tenantId: actor.tenantId } });
    if (!receipt) throw new NotFoundException('Receipt not found');
    await this.expenses.assertCanView(actor, receipt.expenseId);
    return { receipt, stream: this.storage.open(receipt.storageKey) };
  }

  async remove(actor: AuthUser, receiptId: string) {
    const receipt = await this.prisma.receipt.findFirst({ where: { id: receiptId, tenantId: actor.tenantId } });
    if (!receipt) throw new NotFoundException('Receipt not found');
    const expense = await this.expenses.ownedEditable(actor, receipt.expenseId);
    await this.prisma.$transaction(async (tx) => {
      await tx.receipt.delete({ where: { id: receipt.id } });
      await this.expenses.log(tx, actor, expense.id, ExpenseAction.RECEIPT_REMOVED, expense.status, expense.status, receipt.fileName);
    });
    await this.removeFiles([receipt.storageKey]);
  }

  async removeFiles(keys: string[]) {
    for (const key of keys) {
      try {
        await this.storage.remove(key);
      } catch (e) {
        this.logger.warn(`Could not delete receipt file ${key}: ${String(e)}`);
      }
    }
  }
}
