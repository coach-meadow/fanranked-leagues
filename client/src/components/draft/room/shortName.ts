/** Last name with the first initial ("J. Wood"), what fits a cell. */
export function shortName(name: string): string {
  const parts = name.split(" ");
  if (parts.length === 1) return name;
  return `${parts[0][0]}. ${parts.slice(1).join(" ")}`;
}
