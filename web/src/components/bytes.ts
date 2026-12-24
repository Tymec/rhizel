/** "312 KB", "48 MB", "1.5 GB", of 1024. */
export function sizeText(bytes: number): string {
  const units = [
    ["TB", 1024 ** 4],
    ["GB", 1024 ** 3],
    ["MB", 1024 ** 2],
  ] as const;
  const found = units.find(([, size]) => bytes >= size);
  if (!found) return bytes === 0 ? "0 MB" : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const [unit, size] = found;
  const n = bytes / size;
  return `${unit === "MB" ? Math.round(n) : Number(n.toFixed(1))} ${unit}`;
}
