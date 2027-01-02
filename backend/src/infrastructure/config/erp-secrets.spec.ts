import { erpSecretKeys } from './erp-secrets';

describe('erpSecretKeys (rotación de secretos)', () => {
  const env = (values: Record<string, string | undefined>) => (key: string) => values[key];

  it('devuelve solo la clave activa cuando no hay anteriores', () => {
    expect(erpSecretKeys('ERP_JWT_SECRET', env({ ERP_JWT_SECRET: 'actual' }))).toEqual(['actual']);
  });

  it('incluye las claves anteriores separadas por coma, sin duplicar la activa', () => {
    expect(
      erpSecretKeys(
        'ERP_JWT_SECRET',
        env({ ERP_JWT_SECRET: 'actual', ERP_JWT_SECRET_PREVIOUS: 'vieja1, vieja2 ,actual,' }),
      ),
    ).toEqual(['actual', 'vieja1', 'vieja2']);
  });

  it('falla cerrado si la clave activa no existe o está vacía', () => {
    expect(() => erpSecretKeys('ERP_CSRF_SECRET', env({}))).toThrow(/ERP_CSRF_SECRET/);
    expect(() => erpSecretKeys('ERP_CSRF_SECRET', env({ ERP_CSRF_SECRET: '   ' }))).toThrow(
      /ERP_CSRF_SECRET/,
    );
  });
});
