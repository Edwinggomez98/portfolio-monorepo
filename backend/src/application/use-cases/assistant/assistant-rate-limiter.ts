/**
 * Límite de uso del asistente (F5-01): 10 mensajes/min por usuario y
 * 100 mensajes/día en total (ventana móvil de 24 h). En memoria: suficiente
 * para el demo de un solo proceso; no usa Redis para no añadir coste.
 */
export class AssistantRateLimitError extends Error {
  constructor(
    message: string,
    public readonly retryAfterSeconds: number,
  ) {
    super(message);
    this.name = 'AssistantRateLimitError';
  }
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
export const ASSISTANT_PER_USER_PER_MINUTE = 10;
export const ASSISTANT_GLOBAL_PER_DAY = 100;

export class AssistantRateLimiter {
  private readonly perUser = new Map<number, number[]>();
  private globalDay: number[] = [];

  constructor(
    private readonly perUserPerMinuteLimit: number = ASSISTANT_PER_USER_PER_MINUTE,
    private readonly globalPerDayLimit: number = ASSISTANT_GLOBAL_PER_DAY,
  ) {}

  /**
   * Comprueba ambos límites antes de consumir: si se rechaza por el global
   * no se gasta cuota del usuario. Lanza `AssistantRateLimitError`.
   */
  consume(userId: number, now: number = Date.now()): void {
    const userTimes = (this.perUser.get(userId) ?? []).filter((t) => now - t < MINUTE_MS);
    const dayTimes = this.globalDay.filter((t) => now - t < DAY_MS);

    if (userTimes.length >= this.perUserPerMinuteLimit) {
      this.perUser.set(userId, userTimes);
      const retryAfterMs = userTimes[0] + MINUTE_MS - now;
      throw new AssistantRateLimitError(
        'Demasiados mensajes al asistente. Espera antes de reintentar.',
        Math.max(1, Math.ceil(retryAfterMs / 1000)),
      );
    }
    if (dayTimes.length >= this.globalPerDayLimit) {
      this.globalDay = dayTimes;
      const retryAfterMs = dayTimes[0] + DAY_MS - now;
      throw new AssistantRateLimitError(
        'Se alcanzó el límite diario del asistente. Inténtalo mañana.',
        Math.max(1, Math.ceil(retryAfterMs / 1000)),
      );
    }

    userTimes.push(now);
    dayTimes.push(now);
    this.perUser.set(userId, userTimes);
    this.globalDay = dayTimes;
  }
}
