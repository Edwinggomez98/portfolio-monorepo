import { CentsPipe } from './currency-cents.pipe';

describe('CentsPipe', () => {
  const pipe = new CentsPipe();

  it('devuelve un guion cuando el valor es null o undefined', () => {
    expect(pipe.transform(null)).toBe('—');
    expect(pipe.transform(undefined)).toBe('—');
  });

  it('formatea centavos enteros como moneda con dos decimales', () => {
    expect(pipe.transform(123456)).toBe('$1,234.56');
    expect(pipe.transform(5)).toBe('$0.05');
    expect(pipe.transform(0)).toBe('$0.00');
    expect(pipe.transform(-100)).toBe('-$1.00');
  });

  it('acepta otra moneda como segundo argumento', () => {
    expect(pipe.transform(123456, 'EUR')).toBe('€1,234.56');
  });

  it('si Intl no reconoce la moneda, cae al formato simple con el código', () => {
    expect(pipe.transform(1234, 'INVALID')).toBe('12.34 INVALID');
  });
});
