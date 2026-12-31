export class Product {
  constructor(
    public readonly id: number,
    public readonly sku: string,
    public readonly name: string,
    public readonly description: string | null,
    public readonly priceCents: number,
    public readonly stock: number,
    public readonly minStock: number,
    public readonly archivedAt: Date | null,
    public readonly createdAt: Date,
    public readonly updatedAt: Date,
  ) { }

  /* istanbul ignore next -- getter trivial sin lógica (no se testea) */
  get archived(): boolean {
    return this.archivedAt !== null;
  }
}
