import {
  ASSISTANT_PROPOSAL_TTL_MS,
  AssistantForbiddenError,
  ProposalInvalidError,
  createAssistantProposal,
  validateCreateProductArgs,
  validatePayOrderArgs,
  verifyAssistantProposal,
} from './assistant-proposals';

describe('assistant-proposals (F5-02)', () => {
  beforeEach(() => {
    process.env.ASSISTANT_CONFIRM_SECRET = 'proposal-test-secret';
  });

  it('firma y verifica usuario, acción, argumentos y caducidad de 5 min', () => {
    const now = 2_000_000;
    const proposal = createAssistantProposal({
      action: 'crear_producto',
      args: { sku: 'A-1', name: 'A', priceCents: 100, stock: 2, minStock: 0, description: null },
      userId: 4,
      now,
    });
    expect(proposal.expiresAt).toBe(new Date(now + ASSISTANT_PROPOSAL_TTL_MS).toISOString());

    const payload = verifyAssistantProposal(proposal.token, { userId: 4, now: now + 1 });
    expect(payload).toMatchObject({
      v: 1,
      uid: 4,
      action: 'crear_producto',
      args: proposal.arguments,
      exp: now + ASSISTANT_PROPOSAL_TTL_MS,
    });
  });

  it('rechaza firma alterada, argumentos manipulados, caducada, mal formada y otro usuario', () => {
    const now = 5_000_000;
    const proposal = createAssistantProposal({
      action: 'pagar_pedido',
      args: { orderId: 3 },
      userId: 7,
      now,
    });
    const [body, sig] = proposal.token.split('.');

    // Firma alterada.
    expect(() =>
      verifyAssistantProposal(`${body}.${sig.slice(0, -2)}xx`, { userId: 7, now }),
    ).toThrow(ProposalInvalidError);

    // Argumentos manipulados (misma firma, otro body).
    const fakePayload = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), args: { orderId: 99 } }),
    ).toString('base64url');
    expect(() => verifyAssistantProposal(`${fakePayload}.${sig}`, { userId: 7, now })).toThrow(
      ProposalInvalidError,
    );

    // Caducada (exp <= now).
    expect(() =>
      verifyAssistantProposal(proposal.token, { userId: 7, now: now + ASSISTANT_PROPOSAL_TTL_MS }),
    ).toThrow(/caducado/i);

    // Mal formada / vacía.
    expect(() => verifyAssistantProposal('', { userId: 7, now })).toThrow(ProposalInvalidError);
    expect(() => verifyAssistantProposal('abc', { userId: 7, now })).toThrow(ProposalInvalidError);

    // Otro usuario.
    expect(() => verifyAssistantProposal(proposal.token, { userId: 8, now })).toThrow(
      AssistantForbiddenError,
    );
  });

  it('valida argumentos de crear_producto con las reglas del DTO', () => {
    expect(validateCreateProductArgs({})).toMatchObject({ ok: false });
    expect(validateCreateProductArgs({ sku: 'bad sku', name: '', priceCents: -1, stock: 1.5 })).toMatchObject({
      ok: false,
    });
    expect(
      validateCreateProductArgs({
        sku: 'ok-1',
        name: '  Nombre  ',
        priceCents: '250',
        stock: 3,
        extra: true,
      }),
    ).toEqual({
      ok: false,
      errors: { extra: 'Campo no permitido: extra' },
    });
    expect(
      validateCreateProductArgs({ sku: ' ok_1.x ', name: ' Nombre ', priceCents: 250, stock: 3 }),
    ).toEqual({
      ok: true,
      value: {
        sku: 'OK_1.X',
        name: 'Nombre',
        description: null,
        priceCents: 250,
        stock: 3,
        minStock: 0,
      },
    });
    expect(validatePayOrderArgs({ orderId: 0 })).toMatchObject({ ok: false });
    expect(validatePayOrderArgs({ orderId: 12 })).toEqual({ ok: true, value: { orderId: 12 } });
  });
});
