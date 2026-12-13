/**
 * The template names of placement fields. An element of a class with
 * placement None has none of them.
 */
export const PLACEMENT_TEMPLATE_FIELDS = [
  'X', 'Y', 'Z', 'RZ', 'Length', 'Width', 'Height', 'BaseElevationMm',
  'position3D', 'size3D', 'rotationZ', 'widthMm', 'heightMm', 'depthMm',
];

/**
 * Finds templates that read placement fields of elements whose class has
 * placement None. Such a read gives an empty value, which is easy to miss in
 * the generated file, so the generator reports it as a warning.
 */
export class PlacementReadTracker {
  private reads?: Map<string, Set<string>>;

  /**
   * Adds hidden placement fields to the template context of an unplaced
   * element. They read as undefined and record the read while `track` runs.
   * They are not enumerable, so spreads and JSON output leave them out.
   */
  watch(context: object, className: string): void {
    PLACEMENT_TEMPLATE_FIELDS.forEach(field => {
      if (Object.prototype.hasOwnProperty.call(context, field)) return;
      Object.defineProperty(context, field, {
        configurable: true,
        enumerable: false,
        get: () => {
          if (this.reads) {
            if (!this.reads.has(className)) this.reads.set(className, new Set());
            this.reads.get(className)!.add(field);
          }
          return undefined;
        },
      });
    });
  }

  /** Runs one template and gives one warning for each unplaced class whose placement fields it read. */
  track<T>(templateName: string, render: () => T): { value: T; warnings: string[] } {
    const reads = new Map<string, Set<string>>();
    this.reads = reads;
    try {
      const value = render();
      const warnings = Array.from(reads.entries())
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([className, fields]) => {
          const names = PLACEMENT_TEMPLATE_FIELDS.filter(field => fields.has(field)).join(', ');
          return `Template ${templateName} reads ${names} of ${className} elements. ${className} has placement None, so these values are empty.`;
        });
      return { value, warnings };
    } finally {
      this.reads = undefined;
    }
  }
}
