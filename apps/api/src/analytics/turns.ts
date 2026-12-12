import { CallHandler, ExecutionContext, HttpException, HttpStatus, Injectable, NestInterceptor, ServiceUnavailableException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { finalize, from, mergeMap, Observable } from 'rxjs';
import { AuthUser } from '../common/auth-user';

interface Waiter {
  userId: string;
  start: () => void;
}

/**
 * Lets only a few heavy questions run at once, so they never take every database connection and
 * leave none for the rest of the app. When one ends, the turn goes to whoever has the fewest
 * running, so one person asking a lot delays mostly themselves.
 */
export class Turns {
  private readonly running = new Map<string, number>();
  private readonly waiting: Waiter[] = [];
  private active = 0;

  constructor(private readonly limits: { atOnce: number; waitingEach: number; waitingAll: number; waitMs: number }) {}

  /** Resolves with the function that gives the turn back. `left` fires when the person stops waiting. */
  take(userId: string, left?: AbortSignal): Promise<() => void> {
    if (this.active < this.limits.atOnce && !left?.aborted) return Promise.resolve(this.begin(userId));
    if (this.waiting.filter((w) => w.userId === userId).length >= this.limits.waitingEach) {
      return Promise.reject(new HttpException('You have asked for too many reports at once. Wait for them to finish.', HttpStatus.TOO_MANY_REQUESTS));
    }
    if (this.waiting.length >= this.limits.waitingAll) return Promise.reject(busy());
    return new Promise((resolve, reject) => {
      const leave = () => {
        clearTimeout(timer);
        left?.removeEventListener('abort', giveUp);
        const at = this.waiting.indexOf(waiter);
        if (at >= 0) this.waiting.splice(at, 1);
      };
      const giveUp = () => {
        leave();
        reject(busy());
      };
      const waiter: Waiter = {
        userId,
        start: () => {
          leave();
          resolve(this.begin(userId));
        },
      };
      const timer = setTimeout(giveUp, this.limits.waitMs);
      this.waiting.push(waiter);
      if (left?.aborted) giveUp();
      else left?.addEventListener('abort', giveUp);
    });
  }

  private begin(userId: string): () => void {
    this.active++;
    this.running.set(userId, (this.running.get(userId) ?? 0) + 1);
    let given = false;
    return () => {
      if (given) return;
      given = true;
      this.active--;
      const left = this.running.get(userId)! - 1;
      if (left > 0) this.running.set(userId, left);
      else this.running.delete(userId);
      this.next();
    };
  }

  private next() {
    const load = (w: Waiter) => this.running.get(w.userId) ?? 0;
    // The earliest of those with the fewest running.
    const first = this.waiting.reduce<Waiter | undefined>((best, w) => (best && load(best) <= load(w) ? best : w), undefined);
    first?.start();
  }
}

const busy = () => new ServiceUnavailableException('Many reports are being made right now. Try again in a moment.');

/** The turns shared by analytics requests and emailed reports. Two at once leaves connections free even on one processor. */
@Injectable()
export class ReportTurns extends Turns {
  constructor() {
    super({ atOnce: 2, waitingEach: 8, waitingAll: 100, waitMs: 25_000 });
  }
}

/** Makes every analytics request wait for its turn. */
@Injectable()
export class TurnsInterceptor implements NestInterceptor {
  constructor(private readonly turns: ReportTurns) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = ctx.switchToHttp();
    const { user } = http.getRequest<Request & { user: AuthUser }>();
    const left = new AbortController();
    http.getResponse<Response>().once('close', () => left.abort());
    return from(this.turns.take(user.id, left.signal)).pipe(mergeMap((giveBack) => next.handle().pipe(finalize(giveBack))));
  }
}
