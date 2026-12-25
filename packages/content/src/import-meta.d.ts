// Vite (and Vitest) replace import.meta.glob at build time.
interface ImportMeta {
  glob<T = unknown>(pattern: string, options: { eager: true; import: "default"; query?: string }): Record<string, T>;
}
