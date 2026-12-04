import { useEffect, useState } from 'react';
import { scenePalette, type ScenePalette } from '../../lib/home3d/colors';

function readPalette(): ScenePalette {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  return scenePalette(
    (token) => style.getPropertyValue(token),
    root.getAttribute('data-theme') === 'dark',
  );
}

/** The scene's colours, re-read when the theme or its style changes. */
export function useThemePalette(): ScenePalette {
  const [palette, setPalette] = useState(readPalette);
  useEffect(() => {
    const observer = new MutationObserver(() => setPalette(readPalette()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-style'],
    });
    return () => observer.disconnect();
  }, []);
  return palette;
}
