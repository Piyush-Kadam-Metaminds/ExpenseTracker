import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ExpenseAction, ExpenseStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { serializable } from '../common/serializable';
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

    await this.expenses.ownedEditable(actor, expenseId);
    const key = await this.storage.save(actor.tenantId, file.buffer);
    try {
      return await serializable(this.prisma, async (tx) => {
        const expense = await this.lockedCheck(tx, actor, expenseId);
        const count = await tx.receipt.count({ where: { expenseId, tenantId: actor.tenantId } });
        if (count >= MAX_RECEIPTS_PER_EXPENSE) {
          throw new BadRequestException(`An expense can have at most ${MAX_RECEIPTS_PER_EXPENSE} receipts`);
        }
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
        if (expense.missingReceiptReason !== null) await tx.expense.update({ where: { id: expenseId }, data: { missingReceiptReason: null } });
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
    await this.expenses.ownedEditable(actor, receipt.expenseId);
    await serializable(this.prisma, async (tx) => {
      const expense = await this.lockedCheck(tx, actor, receipt.expenseId);
      await tx.receipt.delete({ where: { id: receipt.id } });
      await this.expenses.log(tx, actor, expense.id, ExpenseAction.RECEIPT_REMOVED, expense.status, expense.status, receipt.fileName);
    });
    await this.removeFiles([receipt.storageKey]);
  }

  /** Re-reads the expense inside the transaction: it must still be the caller's and editable. */
  private async lockedCheck(tx: Prisma.TransactionClient, actor: AuthUser, expenseId: string) {
    const expense = await tx.expense.findFirst({ where: { id: expenseId, tenantId: actor.tenantId, userId: actor.id } });
    if (!expense) throw new NotFoundException('Expense not found');
    if (expense.status !== ExpenseStatus.DRAFT && expense.status !== ExpenseStatus.SENT_BACK) {
      throw new ConflictException('This expense is locked because it has been submitted');
    }
    return expense;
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
