/**
 * Create a blank node label that is unique for each combination of the given label and counter.
 * @param label The original blank node label.
 * @param counter A counter value, such as the index of the current solution.
 * @return The localized blank node label.
 */
export function localizeBlankNodeLabel(label: string, counter: number): string {
  // The counter cannot contain `_`, so the last `_` always separates it from the label.
  return `${label}_${counter}`;
}
