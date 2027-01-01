import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  assertInvariant,
  err,
  isErr,
  isOk,
  ok,
  type Err,
  type Ok,
  type Result,
  type ResultError,
} from '../index';

type SampleCode = 'SAMPLE_MISSING' | 'SAMPLE_CONFLICT';

describe('Result helpers', () => {
  it('constructs ok results with data', () => {
    const result = ok({ id: 42 });

    expect(result).toEqual({ ok: true, data: { id: 42 } });
    expectTypeOf(result).toEqualTypeOf<Ok<{ id: number }>>();
  });

  it('constructs err results without details when omitted', () => {
    const result = err('SAMPLE_MISSING' as const);

    expect(result).toEqual({ ok: false, error: { code: 'SAMPLE_MISSING' } });
    expect('details' in result.error).toBe(false);
    expectTypeOf(result).toEqualTypeOf<Err<'SAMPLE_MISSING'>>();
    expectTypeOf(result.error).toEqualTypeOf<ResultError<'SAMPLE_MISSING'>>();
  });

  it('constructs err results with details when provided', () => {
    const result = err('SAMPLE_CONFLICT' as const, { field: 'sku', duplicateId: 7 });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'SAMPLE_CONFLICT',
        details: { field: 'sku', duplicateId: 7 },
      },
    });
  });

  it('narrows Result values with isOk and isErr', () => {
    const success: Result<string, SampleCode> = ok('ready');
    const failure: Result<string, SampleCode> = err('SAMPLE_MISSING', { id: 'abc' });

    expect(isOk(success)).toBe(true);
    expect(isErr(success)).toBe(false);
    expect(isOk(failure)).toBe(false);
    expect(isErr(failure)).toBe(true);

    if (isOk(success)) {
      expectTypeOf(success).toEqualTypeOf<Ok<string>>();
      expect(success.data).toBe('ready');
    } else {
      throw new Error('Expected success branch');
    }

    if (isErr(failure)) {
      expectTypeOf(failure).toEqualTypeOf<Err<SampleCode>>();
      expect(failure.error).toEqual({ code: 'SAMPLE_MISSING', details: { id: 'abc' } });
    } else {
      throw new Error('Expected failure branch');
    }
  });
});

describe('assertInvariant', () => {
  it('passes when the condition is truthy', () => {
    expect(() => {
      assertInvariant(true, 'must be true');
      assertInvariant(1, 'must be truthy');
      assertInvariant('value', 'must be non-empty');
    }).not.toThrow();
  });

  it('throws an Error with the supplied message when the condition is falsy', () => {
    expect(() => {
      assertInvariant(false, 'broken invariant');
    }).toThrow(new Error('broken invariant'));

    expect(() => {
      assertInvariant(null, 'value must be present');
    }).toThrow(new Error('value must be present'));
  });
});
