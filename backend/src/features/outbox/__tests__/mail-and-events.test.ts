import React from 'react';
import { describe, expect, it } from 'vitest';
import {
  LoggingEmailProvider,
  createDefaultEmailProvider,
  createOrderConfirmedHandler,
  shouldUseLoggingMailAdapter,
} from '../index';

describe('LoggingEmailProvider', () => {
  it('logs ONLY eventId, kind, and orderId with zero PII fields', async () => {
    const lines: string[] = [];
    const provider = new LoggingEmailProvider((line) => lines.push(line));

    await provider.send({
      to: 'customer@example.com',
      subject: 'Order Confirmation FE-SECRET for Ahmed Hassan 01012345678',
      react: React.createElement(
        'div',
        null,
        'Code 123456 https://staging.findeg.com/partner/invitations/secret-token',
      ),
      idempotencyKey: 'order.accepted:42',
      meta: {
        eventId: 'order.accepted:42',
        kind: 'order.accepted',
        orderId: 42,
      },
    });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines.at(0) ?? '{}') as Record<string, unknown>;
    expect(parsed).toEqual({
      eventId: 'order.accepted:42',
      kind: 'order.accepted',
      orderId: 42,
    });
    expect(Object.keys(parsed).sort()).toEqual(['eventId', 'kind', 'orderId']);
    expect(lines.at(0)).not.toMatch(/example\.com|Ahmed|01012345678|123456|secret-token/);
  });

  it('omits orderId when absent (e.g., partner-invitation)', async () => {
    const lines: string[] = [];
    const provider = new LoggingEmailProvider((line) => lines.push(line));

    await provider.send({
      to: 'partner@example.com',
      subject: 'Invitation',
      react: React.createElement('div', null, 'https://staging.findeg.com/partner/invitations/tok'),
      idempotencyKey: 'partner-invitation:7:abc',
      meta: {
        eventId: 'partner-invitation:7:abc',
        kind: 'partner-invitation',
      },
    });

    const parsed = JSON.parse(lines.at(0) ?? '{}') as Record<string, unknown>;
    expect(parsed).toEqual({
      eventId: 'partner-invitation:7:abc',
      kind: 'partner-invitation',
    });
    expect(Object.keys(parsed).sort()).toEqual(['eventId', 'kind']);
    expect(lines.at(0)).not.toMatch(/partner@example\.com|invitations|tok/);
  });

  it('falls back to non-PII eventId and kind when meta is omitted', async () => {
    const lines: string[] = [];
    const provider = new LoggingEmailProvider((line) => lines.push(line));

    await provider.send({
      to: 'secret@example.com',
      subject: 'Sensitive',
      react: React.createElement('div', null, 'secret'),
      idempotencyKey: 'fallback:1',
    });

    expect(JSON.parse(lines.at(0) ?? '{}')).toEqual({
      eventId: 'fallback:1',
      kind: 'email',
    });
    expect(lines.at(0)).not.toMatch(/secret|example\.com|Sensitive/);
  });
});

describe('shouldUseLoggingMailAdapter', () => {
  it('activates when APP_ENV is staging or MAIL_ADAPTER is log', () => {
    expect(shouldUseLoggingMailAdapter(undefined, 'staging')).toBe(true);
    expect(shouldUseLoggingMailAdapter('resend', 'staging')).toBe(true);
    expect(shouldUseLoggingMailAdapter('log', 'production')).toBe(true);
    expect(shouldUseLoggingMailAdapter('log', 'local')).toBe(true);
    expect(shouldUseLoggingMailAdapter('resend', 'production')).toBe(false);
    expect(shouldUseLoggingMailAdapter(undefined, undefined)).toBe(false);
  });

  it('selects LoggingEmailProvider when staging or log mode is active', () => {
    const prevAppEnv = process.env.APP_ENV;
    const prevMailAdapter = process.env.MAIL_ADAPTER;
    try {
      process.env.APP_ENV = 'staging';
      delete process.env.MAIL_ADAPTER;
      expect(createDefaultEmailProvider()).toBeInstanceOf(LoggingEmailProvider);

      process.env.APP_ENV = 'local';
      process.env.MAIL_ADAPTER = 'log';
      expect(createDefaultEmailProvider()).toBeInstanceOf(LoggingEmailProvider);

      process.env.APP_ENV = 'production';
      process.env.MAIL_ADAPTER = 'resend';
      expect(createDefaultEmailProvider()).not.toBeInstanceOf(LoggingEmailProvider);
    } finally {
      if (prevAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevAppEnv;
      if (prevMailAdapter === undefined) delete process.env.MAIL_ADAPTER;
      else process.env.MAIL_ADAPTER = prevMailAdapter;
    }
  });
});

describe('createOrderConfirmedHandler', () => {
  it('logs ONLY eventId, kind order.confirmed, and orderId with zero PII', async () => {
    const lines: string[] = [];
    const handler = createOrderConfirmedHandler((line) => lines.push(line));

    const outcome = await handler(
      { orderId: 99, customerEmail: 'must-not-log@example.com', phone: '01000000000' },
      { rowId: 'order.confirmed:99', attempt: 1 },
    );

    expect(outcome).toBe('delivered');
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines.at(0) ?? '{}') as Record<string, unknown>;
    expect(parsed).toEqual({
      eventId: 'order.confirmed:99',
      kind: 'order.confirmed',
      orderId: 99,
    });
    expect(Object.keys(parsed).sort()).toEqual(['eventId', 'kind', 'orderId']);
    expect(lines.at(0)).not.toMatch(/must-not-log|01000000000/);
  });

  it('rejects invalid orderId payloads', async () => {
    const handler = createOrderConfirmedHandler(() => {});

    await expect(
      handler({ orderId: 0 }, { rowId: 'order.confirmed:0', attempt: 1 }),
    ).rejects.toThrow(/orderId/);
    await expect(
      handler({ orderId: 'bad' }, { rowId: 'order.confirmed:bad', attempt: 1 }),
    ).rejects.toThrow(/orderId/);
  });
});
