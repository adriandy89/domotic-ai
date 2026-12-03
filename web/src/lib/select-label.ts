import { Children, isValidElement, type ReactNode } from 'react';

/**
 * Find the label (children) of the select item whose `value` matches, by
 * walking the React element tree. Used by <SelectValue> so the closed trigger
 * shows "Español" instead of the raw value "es".
 */
export function findItemLabel(
  node: ReactNode,
  value: string,
  isItem: (type: unknown) => boolean,
): ReactNode | undefined {
  try {
    return walk(node, value, isItem);
  } catch {
    // Children.forEach throws on non-node children (plain objects, e.g. <Trans>
    // interpolation): fall back to the raw value rather than break the render.
    return undefined;
  }
}

function walk(
  node: ReactNode,
  value: string,
  isItem: (type: unknown) => boolean,
): ReactNode | undefined {
  let found: ReactNode | undefined;
  Children.forEach(node, (child) => {
    if (found !== undefined || !isValidElement(child)) return;
    const props = child.props as { value?: unknown; children?: ReactNode };
    if (isItem(child.type) && props.value === value) {
      found = props.children;
      return;
    }
    if (props.children !== undefined) {
      found = walk(props.children, value, isItem);
    }
  });
  return found;
}
