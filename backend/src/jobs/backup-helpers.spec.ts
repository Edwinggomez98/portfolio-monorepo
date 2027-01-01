import {
  assertDestinationAllowed,
  buildDirectDatabaseUrl,
  countsFingerprint,
  describeDestinationMismatch,
  diffCounts,
  isPoolerUrl,
  isSslRequested,
  maskDatabaseUrl,
  parseDestination,
  sanitizeErrorMessage,
  splitUrlPassword,
} from './backup-helpers';

describe('backup-helpers (F2-06)', () => {
  describe('isPoolerUrl', () => {
    it('detecta el pooler de Neon y el puerto de PgBouncer', () => {
      expect(
        isPoolerUrl('postgresql://u:p@ep-cool-1-pooler.eu-central-1.aws.neon.tech/neondb'),
      ).toBe(true);
      expect(isPoolerUrl('postgresql://u:p@db.internal:6432/demo')).toBe(true);
      expect(
        isPoolerUrl('postgresql://u:p@ep-cool-1.eu-central-1.aws.neon.tech/neondb'),
      ).toBe(false);
      expect(isPoolerUrl('no-es-url')).toBe(false);
    });
  });

  describe('buildDirectDatabaseUrl', () => {
    it('usa DATABASE_URL_DIRECT si existe', () => {
      expect(
        buildDirectDatabaseUrl('postgresql://u:p@pooler/db', {
          directUrl: 'postgresql://u:p@direct/db',
        }),
      ).toBe('postgresql://u:p@direct/db');
    });

    it('reemplaza el host del pooler por DB_DIRECT_HOST conservando credenciales y puerto', () => {
      const out = buildDirectDatabaseUrl(
        'postgresql://u:p@ep-cool-1-pooler.eu-central-1.aws.neon.tech:5432/neondb?sslmode=require',
        { directHost: 'ep-cool-1.eu-central-1.aws.neon.tech' },
      );
      expect(out).toContain('ep-cool-1.eu-central-1.aws.neon.tech:5432');
      expect(out).not.toContain('-pooler');
      expect(out).toContain('sslmode=require');
    });

    it('deja la URL intacta si no es pooler o no hay host directo', () => {
      const url = 'postgresql://u:p@localhost:5432/portfolio';
      expect(buildDirectDatabaseUrl(url, { directHost: 'ignored' })).toBe(url);
      expect(
        buildDirectDatabaseUrl('postgresql://u:p@x-pooler.host/db', {}),
      ).toBe('postgresql://u:p@x-pooler.host/db');
    });
  });

  describe('parseDestination / describeDestinationMismatch', () => {
    it('extrae host, puerto y base', () => {
      expect(parseDestination('postgresql://u:p@DB.Example.com:6543/demo?sslmode=require')).toEqual({
        host: 'db.example.com',
        port: '6543',
        database: 'demo',
      });
      expect(parseDestination('postgres://u:p@host/db')).toEqual({
        host: 'host',
        port: '5432',
        database: 'db',
      });
    });

    it('lanza con URLs inválidas', () => {
      expect(() => parseDestination('no-es-url')).toThrow(/inválida/);
    });

    it('describe la parte que no coincide sin mostrar credenciales', () => {
      const a = parseDestination('postgresql://u:p@a:5432/demo');
      const b = parseDestination('postgresql://u:p@b:5432/other');
      const msg = describeDestinationMismatch(a, b);
      expect(msg).toContain('host');
      expect(msg).toContain('base de datos');
      expect(msg).not.toContain('u:p');
      expect(describeDestinationMismatch(a, a)).toBeNull();
    });
  });

  describe('assertDestinationAllowed', () => {
    const env = {
      ERP_RESET_DB_HOST: 'EP-Cool.eu-central-1.aws.neon.tech',
      ERP_RESET_DB_PORT: '5432',
      ERP_RESET_DB_NAME: 'neondb',
    };

    it('acepta la BD autorizada y la devuelve normalizada', () => {
      const dest = assertDestinationAllowed(
        'postgresql://u:secret@ep-cool.eu-central-1.aws.neon.tech:5432/neondb?sslmode=require',
        env,
      );
      expect(dest).toEqual({
        host: 'ep-cool.eu-central-1.aws.neon.tech',
        port: '5432',
        database: 'neondb',
      });
    });

    it('rechaza si la BD real no es la autorizada (p. ej. staging o prod)', () => {
      expect(() =>
        assertDestinationAllowed('postgresql://u:p@ep-staging.eu-central-1.aws.neon.tech/neondb', env),
      ).toThrow(/destino de la BD/);
      expect(() =>
        assertDestinationAllowed('postgresql://u:secret@ep-cool.eu-central-1.aws.neon.tech:5432/prod', env),
      ).toThrow(/base de datos/);
    });

    it('rechaza si faltan variables de destino autorizado y nunca filtra secretos', () => {
      let message = '';
      try {
        assertDestinationAllowed('postgresql://u:secret@host/db', {});
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toMatch(/ERP_RESET_DB_HOST/);
      expect(message).not.toContain('secret');
    });
  });

  describe('diffCounts / countsFingerprint', () => {
    it('lista las diferencias y produce una huella estable', () => {
      const a = { erp_orders: 1, erp_products: 5 };
      const b = { erp_orders: 2, erp_products: 5 };
      expect(diffCounts(a, a)).toEqual([]);
      expect(diffCounts(a, b)).toEqual(['erp_orders: origen=1, restaurada=2']);
      expect(countsFingerprint(b)).toBe('erp_orders:2|erp_products:5');
      expect(diffCounts(a, {})).toContain('erp_products: origen=5, restaurada=-1');
    });
  });

  describe('isSslRequested', () => {
    it('detecta sslmode/ssl en la URL o PGSSLMODE', () => {
      expect(isSslRequested('postgresql://u:p@h/db?sslmode=require', {})).toBe(true);
      expect(isSslRequested('postgresql://u:p@h/db?ssl=true', {})).toBe(true);
      expect(isSslRequested('postgresql://u:p@h/db', {})).toBe(false);
      expect(isSslRequested('postgresql://u:p@h/db', { PGSSLMODE: 'require' })).toBe(true);
      expect(isSslRequested('no-es-url')).toBe(false);
    });
  });

  describe('splitUrlPassword / maskDatabaseUrl', () => {
    it('saca la contraseña de argv y la devuelve para PGPASSWORD', () => {
      const { url, password } = splitUrlPassword('postgresql://demo:p%40ss@host/db?sslmode=require');
      expect(password).toBe('p@ss');
      expect(url).not.toContain('p%40ss');
      expect(url).toContain('demo:***@host');
      expect(url).toContain('sslmode=require');
    });

    it('deja la URL igual si no lleva contraseña', () => {
      const url = 'postgresql://demo@host/db';
      expect(splitUrlPassword(url)).toEqual({ url });
      expect(maskDatabaseUrl('no-es-url')).toBe('no-es-url');
    });
  });

  describe('sanitizeErrorMessage', () => {
    it('oculta URLs de conexión, contraseñas y parámetros sensibles', () => {
      const out = sanitizeErrorMessage(
        'fallo postgresql://demo:S3Cr3t@ep-x.neon.tech/neondb?sslmode=require password=abc123 PGPASSWORD=zzz',
      );
      expect(out).not.toContain('S3Cr3t');
      expect(out).not.toContain('abc123');
      expect(out).not.toContain('zzz');
      expect(out).toContain('postgres://***');
    });
  });
});
