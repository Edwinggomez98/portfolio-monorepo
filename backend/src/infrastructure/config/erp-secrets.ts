/**
 * Claves de firma del ERP con rotación (ERP.md §6 y §11).
 *
 * - `<NAME>`: clave activa. Firma tokens nuevos y CSRF nuevos. Obligatoria.
 * - `<NAME>_PREVIOUS`: claves anteriores separadas por coma. Solo se usan para
 *   VERIFICAR, así que los tokens emitidos antes de la rotación siguen valiendo
 *   hasta que caducan (15 min de access; la sesión caduca a los 7 días).
 *
 * Procedimiento de rotación: copiar la clave actual a `<NAME>_PREVIOUS`, poner
 * la nueva en `<NAME>`, desplegar, y retirar la anterior de `_PREVIOUS` cuando
 * hayan pasado las ventanas anteriores. Sin `_PREVIOUS`, la rotación cierra
 * todas las sesiones activas (comportamiento esperado ante una fuga de secreto).
 *
 * Falla cerrado: si la clave activa no existe o está vacía se lanza un error, en
 * lugar de caer a un valor por defecto público.
 */
export type ErpSecretName = 'ERP_JWT_SECRET' | 'ERP_CSRF_SECRET';

export type SecretReader = (key: string) => string | undefined;

/** Devuelve [activa, ...anteriores] para firmar (activa) y verificar (todas). */
export function erpSecretKeys(name: ErpSecretName, read: SecretReader = (k) => process.env[k]): string[] {
  const current = (read(name) ?? '').trim();
  if (!current) {
    throw new Error(`${name} no está configurado`);
  }
  const previous = (read(`${name}_PREVIOUS`) ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter((key) => key.length > 0 && key !== current);
  return [current, ...new Set(previous)];
}
