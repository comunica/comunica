// The maximum number of values a native V8 Set can hold.
const MAX_NATIVE_SET_SIZE = 2 ** 24;

/**
 * A set that is not bound by the maximum native Set size, as it spreads its values over multiple native sets.
 */
export class UnboundedSet<T> {
  private readonly fullNativeSets: Set<T>[] = [];
  private currentNativeSet = new Set<T>();

  /**
   * Create an empty set.
   * @param maxNativeSetSize The maximum number of values per native set.
   */
  public constructor(private readonly maxNativeSetSize = MAX_NATIVE_SET_SIZE) {}

  /**
   * Check whether this set contains the given value.
   * @param value The value to look up.
   * @return If the value is present.
   */
  public has(value: T): boolean {
    if (this.currentNativeSet.has(value)) {
      return true;
    }
    for (const fullNativeSet of this.fullNativeSets) {
      if (fullNativeSet.has(value)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Add the given value if this set does not contain it yet.
   * @param value The value to add.
   * @return If the value was absent and has been added.
   */
  public add(value: T): boolean {
    if (this.has(value)) {
      return false;
    }
    if (this.currentNativeSet.size >= this.maxNativeSetSize) {
      this.fullNativeSets.push(this.currentNativeSet);
      this.currentNativeSet = new Set();
    }
    this.currentNativeSet.add(value);
    return true;
  }
}
