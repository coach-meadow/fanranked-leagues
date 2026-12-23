import { BIO_SEP } from "@shared/baseball/playerBio";

/**
 * A player header's facts ("OF | Age: 24.2 | Bats/Throws: R/R | 6'0" / 205"), each kept whole: on a narrow screen the
 * line wraps only between facts, never inside one.
 */
export function FactLine({ facts }: { facts: string[] }) {
  return (
    <>
      {facts.map((f, i) => (
        <span key={i}>
          <span className="whitespace-nowrap">{f}{i < facts.length - 1 ? BIO_SEP.trimEnd() : ""}</span>
          {i < facts.length - 1 ? " " : ""}
        </span>
      ))}
    </>
  );
}
