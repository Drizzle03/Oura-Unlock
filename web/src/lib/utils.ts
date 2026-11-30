import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/** tailwind-merge that knows the Figma type scale (text-title-lg …) is a font size, not a color. */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['title-lg', 'title-md', 'title-sm', 'body-lg', 'body-md', 'body-sm', 'label-md', 'label-sm'] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
