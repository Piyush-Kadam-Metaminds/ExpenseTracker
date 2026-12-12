import { Logger } from '@nestjs/common';

const FIRST_RUN_MS = 30_000;

/** Runs `work` every so many minutes inside the API process, never twice at once. 0 minutes turns it off. */
export class Job {
  private readonly logger = new Logger(Job.name);
  private timer?: NodeJS.Timeout;
  private firstRun?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly name: string,
    private readonly work: () => Promise<void>,
  ) {}

  start(minutes: number) {
    if (minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    // Soon after starting too, so frequent restarts cannot keep it from ever running.
    this.firstRun = setTimeout(() => void this.tick(), FIRST_RUN_MS);
    this.firstRun.unref();
  }

  stop() {
    clearInterval(this.timer);
    clearTimeout(this.firstRun);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.work();
    } catch (e) {
      this.logger.error(`${this.name} failed: ${String(e)}`);
    } finally {
      this.running = false;
    }
  }
}
