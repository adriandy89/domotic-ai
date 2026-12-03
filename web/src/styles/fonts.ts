/**
 * Self-hosted fonts for the theme styles (privacy, and offline in the PWA).
 * The browser only downloads a font file when the active style uses that
 * family and the text needs that unicode range. Only Inter (default style) is
 * precached by the service worker; the rest are cached at runtime
 * (see workbox in vite.config.ts).
 */
import '@fontsource-variable/inter';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/manrope';
import '@fontsource-variable/nunito-sans';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/700.css';
