import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { LlmUnavailableError } from '../../ports/output/llm-client.port';

/** Caducidad de una propuesta firmada (F5-02): 5 minutos. */
export const ASSISTANT_PROPOSAL_TTL_MS = 5 * 60_000;

export const ASSISTANT_ACTIONS = ['crear_producto', 'pagar_pedido'] as const;
export type AssistantAction = (typeof ASSISTANT_ACTIONS)[number];

export interface AssistantProposalPayload {
  v: 1;
  uid: number;
  action: AssistantAction;
  args: Record<string, unknown>;
  iat: number;
  exp: number;
  nonce: string;
}

/** Propuesta pública que devuelve `/assistant/chat` para la tarjeta Confirmar/Cancelar. */
export interface AssistantProposal {
  token: string;
  action: AssistantAction;
  arguments: Record<string, unknown>;
  expiresAt: string;
}

export class ProposalInvalidError extends Error {
  constructor(
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ProposalInvalidError';
  }
}

export class AssistantForbiddenError extends Error {
  constructor(message = 'Solo un admin puede confirmar acciones del asistente') {
    super(message);
    this.name = 'AssistantForbiddenError';
  }
}

function proposalSecret(): string {
  const secret =
    process.env.ASSISTANT_CONFIRM_SECRET ||
    process.env.ERP_CSRF_SECRET ||
    process.env.ERP_JWT_SECRET;
  if (!secret) {
    throw new LlmUnavailableError('Falta secreto para firmar propuestas del asistente');
  }
  return secret;
}

function signBody(body: string): string {
  return createHmac('sha256', proposalSecret()).update(body).digest('base64url');
}

/** Firma una propuesta HMAC-SHA256 con usuario, acción, argumentos, caducidad y nonce. */
export function createAssistantProposal(input: {
  action: AssistantAction;
  args: Record<string, unknown>;
  userId: number;
  now?: number;
  nonce?: string;
}): AssistantProposal {
  const now = input.now ?? Date.now();
  const payload: AssistantProposalPayload = {
    v: 1,
    uid: input.userId,
    action: input.action,
    args: input.args,
    iat: now,
    exp: now + ASSISTANT_PROPOSAL_TTL_MS,
    nonce: input.nonce ?? randomUUID(),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const token = `${body}.${signBody(body)}`;
  return {
    token,
    action: payload.action,
    arguments: payload.args,
    expiresAt: new Date(payload.exp).toISOString(),
  };
}

/**
 * Verifica firma, formato, acción, caducidad y que la propuesta pertenezca al
 * usuario autenticado. Lanza `ProposalInvalidError` o `AssistantForbiddenError`.
 */
export function verifyAssistantProposal(
  token: string,
  options: { userId: number; now?: number },
): AssistantProposalPayload {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new ProposalInvalidError('Propuesta mal formada');
  }
  const [body, signature] = parts;
  const expected = signBody(body);
  const providedBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    throw new ProposalInvalidError('Firma de propuesta inválida');
  }

  let payload: AssistantProposalPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new ProposalInvalidError('Propuesta mal formada');
  }
  if (!payload || typeof payload !== 'object' || payload.v !== 1) {
    throw new ProposalInvalidError('Versión de propuesta no soportada');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= (options.now ?? Date.now())) {
    throw new ProposalInvalidError('La propuesta ha caducado');
  }
  if (!ASSISTANT_ACTIONS.includes(payload.action)) {
    throw new ProposalInvalidError('Acción no permitida');
  }
  if (!payload.args || typeof payload.args !== 'object' || Array.isArray(payload.args)) {
    throw new ProposalInvalidError('Argumentos de propuesta inválidos');
  }
  if (typeof payload.nonce !== 'string' || payload.nonce.length === 0) {
    throw new ProposalInvalidError('Propuesta sin identificador');
  }
  if (payload.uid !== options.userId) {
    throw new AssistantForbiddenError('La propuesta pertenece a otro usuario');
  }
  return payload;
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors?: Record<string, string>;
}

export interface ValidatedCreateProductArgs {
  sku: string;
  name: string;
  description: string | null;
  priceCents: number;
  stock: number;
  minStock: number;
}

const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._-]*$/;

function toNonNegativeInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return null;
}

/** Mismas reglas que `CreateProductDto` (F5-02, sin duplicar escrituras). */
export function validateCreateProductArgs(raw: unknown): ValidationResult<ValidatedCreateProductArgs> {
  const args =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const errors: Record<string, string> = {};

  const allowed = ['sku', 'name', 'description', 'priceCents', 'stock', 'minStock'];
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) errors[key] = `Campo no permitido: ${key}`;
  }

  const sku = typeof args.sku === 'string' ? args.sku.trim().toUpperCase() : '';
  if (!sku) errors.sku = 'sku is required';
  else if (sku.length > 40) errors.sku = 'sku max 40 characters';
  else if (!SKU_PATTERN.test(sku)) {
    errors.sku = 'SKU solo admite letras, números, punto, guion y guion bajo';
  }

  const name = typeof args.name === 'string' ? args.name.trim() : '';
  if (!name) errors.name = 'name is required';
  else if (name.length > 200) errors.name = 'name max 200 characters';

  let description: string | null = null;
  if (args.description !== undefined && args.description !== null) {
    if (typeof args.description !== 'string') errors.description = 'description must be a string';
    else if (args.description.length > 2000) errors.description = 'description max 2000 characters';
    else description = args.description;
  }

  const priceCents = toNonNegativeInt(args.priceCents);
  if (priceCents === null) errors.priceCents = 'priceCents must be an integer >= 0';
  const stock = toNonNegativeInt(args.stock);
  if (stock === null) errors.stock = 'stock must be an integer >= 0';

  let minStock = 0;
  if (args.minStock !== undefined && args.minStock !== null) {
    const parsed = toNonNegativeInt(args.minStock);
    if (parsed === null) errors.minStock = 'minStock must be an integer >= 0';
    else minStock = parsed;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      sku,
      name,
      description: description === null ? null : description.trim() || null,
      priceCents: priceCents as number,
      stock: stock as number,
      minStock,
    },
  };
}

export interface ValidatedPayOrderArgs {
  orderId: number;
}

/** Valida los argumentos de `pagar_pedido` (orderId entero positivo). */
export function validatePayOrderArgs(raw: unknown): ValidationResult<ValidatedPayOrderArgs> {
  const args =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const errors: Record<string, string> = {};
  for (const key of Object.keys(args)) {
    if (key !== 'orderId') errors[key] = `Campo no permitido: ${key}`;
  }
  const orderId = toNonNegativeInt(args.orderId);
  if (orderId === null || orderId < 1) errors.orderId = 'orderId must be an integer >= 1';
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { orderId: orderId as number } };
}
