/** Does a database error say the schema is behind the code: a table or column a migration has yet to add. */

/** 42P01 = undefined_table. */
export function isMissingTable(err: unknown): boolean {
  return (
    (err as { code?: string })?.code === "42P01" ||
    /relation .* does not exist/i.test(String((err as { message?: string })?.message ?? ""))
  );
}

/** 42703 = undefined_column. */
export function isMissingColumn(err: unknown): boolean {
  return (
    (err as { code?: string })?.code === "42703" ||
    /column .* does not exist/i.test(String((err as { message?: string })?.message ?? ""))
  );
}

/** Either of the two, which is what most callers actually want. */
export function isMissingSchema(err: unknown): boolean {
  return isMissingTable(err) || isMissingColumn(err);
}
