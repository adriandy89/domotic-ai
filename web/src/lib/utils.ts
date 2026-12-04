import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Teach tailwind-merge the theme utilities (src/index.css) so they are not
// mistaken for colours and dropped: shadow-card/shadow-glow are shadow sizes,
// bg-brand is a background image, text-brand is a gradient text effect.
const twMerge = extendTailwindMerge<"text-brand">({
  extend: {
    classGroups: {
      shadow: [{ shadow: ["card", "glow"] }],
      "bg-image": [{ bg: ["brand"] }],
      "text-brand": ["text-brand"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}
