const key = (tenantId: string) => `setup-step:${tenantId}`;

/** The step of the setup guide that was open last in this browser, or else the first. */
export function rememberedStep<T extends string>(tenantId: string, steps: T[]): T {
  const last = window.localStorage.getItem(key(tenantId));
  return steps.find((s) => s === last) ?? steps[0];
}

export const rememberStep = (tenantId: string, step: string) => window.localStorage.setItem(key(tenantId), step);
